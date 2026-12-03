/*
===========================================================================

sparseAssetPackGroupRefresh.mjs - replace changed pack members from loose files

Preserve untouched packs and hydrate packed siblings only while rebuilding.
Match client identities case-insensitively, but read supplied filesystem paths
with their original spelling so Linux and Windows publish the same bytes.

===========================================================================
*/
import { readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

import { buildAssetPacks, packedJsonMember, packedJsonSource, validateAssetPackIndex } from "./assetPacks.mjs";
import { expandAliases, indexAliasFields } from "./assetPackAliases.mjs";
import { decodeStoredMember, readPackPrefix, storedMemberBytes } from "./shared/packFormat.mjs";
import { assertInsideRoot, containedPublicFile, normalizePublicAssetPath } from "./shared/assetPaths.mjs";
import { mapWithConcurrency } from "./shared/asyncUtils.mjs";
import { openFileHashCache } from "./shared/fileHashCache.mjs";
import { sha256Hex } from "./shared/hash.mjs";
import { openJsonMemberGzip } from "./shared/jsonMemberGzip.mjs";
import { compareText } from "./shared/textOrder.mjs";
import { publishBytesAtomically } from "./shared/atomicPublish.mjs";

const HASH_CONCURRENCY = 8;

/*
================
patchAssetPackGroupFromLooseFiles

Packed logical files need not exist loose, so absence cannot mean deletion:
reconstruct the affected packs' missing members from their packed bytes.
================
*/
export async function patchAssetPackGroupFromLooseFiles( options ) {
	const publicRoot = path.resolve( options.publicRoot );
	const outputRoot = path.resolve( options.outputRoot );
	assertInsideRoot( publicRoot, outputRoot, "sparse pack output root" );

	const previous = options.previousIndex;
	const groupName = String( options.groupName );
	const previousGroup = previous.groups?.find( ( group ) => group.name === groupName );
	if ( !previousGroup ) {
		throw new Error( `Cannot sparsely patch absent asset-pack group ${groupName}.` );
	}
	const previousAssets = previous.assets
		.filter( ( asset ) => asset.group === groupName )
		.map( ( asset ) => structuredClone( asset ) );
	const previousByPath = new Map( previousAssets.map( ( asset ) => [ asset.path.toLowerCase(), asset ] ) );
	// Members are also keyed by their loose source: a JSON that crosses
	// the derivation floor changes member identity (raw .json member <->
	// derived .json.gz member), and the refresh must replace that member,
	// not append a second one beside the stale first.
	const previousBySource = new Map(
		previousAssets.map( ( asset ) => [ packedJsonSource( asset.path ).toLowerCase(), asset ] )
	);
	const previousFor = ( row ) =>
		previousByPath.get( row.memberPath.toLowerCase() ) ?? previousBySource.get( row.publicPath.toLowerCase() );
	// The group's aliases (assetPackAliases.mjs): paths served by one of its
	// members. Each alias's bytes are its member's.
	const previousAliases = (previous.aliases ?? [])
		.filter( ( alias ) => alias.group === groupName )
		.map( ( alias ) => structuredClone( alias ) );
	const aliasByPath = new Map( previousAliases.map( ( alias ) => [ alias.path.toLowerCase(), alias ] ) );
	const hashCache = await openFileHashCache( options.hashCachePath );
	const jsonMemberGzip = openJsonMemberGzip( { cacheRoot: options.jsonMemberCacheRoot } );
	const loosePaths = uniquePublicPaths( options.looseFiles ?? [] );
	// A loose row names its source file; its identity is the member it
	// packs as (assetPacks.packedJsonMember), so a raw .json compares by
	// its derived member's hash, never the raw file's.
	const looseRows = await mapWithConcurrency( loosePaths, HASH_CONCURRENCY, async ( publicPath ) => {
		const absolutePath = containedPublicFile( publicRoot, publicPath );
		const fileStat = await stat( absolutePath );
		if ( !fileStat.isFile() ) {
			throw new Error( `Sparse pack input is not a file: ${publicPath}` );
		}
		const memberPath = packedJsonMember( publicPath, fileStat.size, absolutePath );
		if ( !memberPath ) {
			return {
				publicPath,
				memberPath: publicPath,
				sha256: await hashCache.hashFile( absolutePath, fileStat )
			};
		}
		const rawSha256 = await hashCache.hashFile( absolutePath, fileStat );
		const known = await jsonMemberGzip.lookup( rawSha256 );
		if ( known ) return { publicPath, memberPath, sha256: known.sha256 };
		const derived = await jsonMemberGzip.derive( await readFile( absolutePath ), rawSha256 );
		return { publicPath, memberPath, sha256: sha256Hex( derived ) };
	} );
	await hashCache.save();
	const incomingPaths = new Map( looseRows.map( row => [ row.memberPath.toLowerCase(), row.memberPath ] ) );
	// A loose file at an alias path: the same bytes as its member change
	// nothing; other bytes end the alias, and the path becomes a member.
	const endedAliases = new Set();
	const servedRows = looseRows.filter( ( row ) => {
		const alias = aliasByPath.get( row.memberPath.toLowerCase() );
		if ( !alias ) return true;
		if ( previousByPath.get( alias.of.toLowerCase() )?.sha256 === row.sha256 ) return false;
		endedAliases.add( alias.path.toLowerCase() );
		return true;
	} );

	const changedExisting = servedRows.filter( ( row ) => {
		const previousAsset = previousFor( row );
		return previousAsset && previousAsset.sha256 !== row.sha256;
	} );
	const newPaths = servedRows
		.filter( ( row ) => !previousFor( row ) )
		.map( ( row ) => row.publicPath );
	const affectedPackPaths = new Set(
		changedExisting.map( ( row ) => previousFor( row ).packPath )
	);

	if ( affectedPackPaths.size === 0 && newPaths.length === 0 ) {
		return {
			groups: [ structuredClone( previousGroup ) ],
			assets: previousAssets,
			aliases: previousAliases,
			builtPackCount: 0,
			reusedPackCount: previousGroup.packs.length,
			changedAssetCount: 0,
			hydratedAssetCount: 0
		};
	}

	const nextPacks = previousGroup.packs.map( ( pack ) => [ structuredClone( pack ) ] );
	const nextAssetsByPath = new Map( previousAssets.map( ( asset ) => [ asset.path.toLowerCase(), asset ] ) );
	// A rebuilt pack carries its members' aliases as members of its own, so
	// a changed member cannot leave an alias naming its new bytes; the
	// rebuild collapses them again. Aliases of untouched packs stay.
	const { rows: rebuiltRows, keptAliases } = expandAliases(
		previousAssets,
		previousAliases.filter( ( alias ) => !endedAliases.has( alias.path.toLowerCase() ) ),
		affectedPackPaths
	);
	const nextAliases = [ ...keptAliases ];
	let builtPackCount = 0;
	let reusedPackCount = previousGroup.packs.length - affectedPackPaths.size;
	let hydratedAssetCount = 0;

	for ( let packIndex = 0; packIndex < previousGroup.packs.length; packIndex += 1 ) {
		const previousPack = previousGroup.packs[packIndex];
		if ( !affectedPackPaths.has( previousPack.path ) ) {
			continue;
		}
		const members = rebuiltRows
			.filter( ( asset ) => asset.packPath === previousPack.path )
			// Incoming spelling names the actual loose file on Linux. Replacing
			// the folded identity below prevents the old spelling surviving too.
			.map( asset => ({ ...asset, path: incomingPaths.get( asset.path.toLowerCase() ) ?? asset.path }) )
			.sort( ( left, right ) => left.offset - right.offset );
		const slotRoot = path.join( outputRoot, "slots", `slot-${previousPack.sha256}` );
		const rebuilt = await rebuildExistingPackSlot( {
			publicRoot,
			outputRoot: slotRoot,
			previousPack,
			members,
			targetBytes: previousGroup.targetBytes,
			hashCachePath: options.hashCachePath,
			jsonMemberCacheRoot: options.jsonMemberCacheRoot
		} );
		nextPacks[packIndex] = rebuilt.groups[0].packs;
		// The rebuild decides anew which of these rows are members and which
		// aliases: drop every row it was handed, then take its answer.
		for ( const member of members ) nextAssetsByPath.delete( member.path.toLowerCase() );
		for ( const asset of rebuilt.assets ) {
			nextAssetsByPath.set( asset.path.toLowerCase(), asset );
		}
		nextAliases.push( ...rebuilt.aliases );
		builtPackCount += rebuilt.builtPackCount;
		reusedPackCount += rebuilt.reusedPackCount;
		hydratedAssetCount += rebuilt.hydratedAssetCount;
	}

	if ( newPaths.length > 0 ) {
		// A sparse append retains previous packs in the enclosing manifest.
		// buildAssetPacks archives outputs absent from its own local manifest;
		// reusing slots/new would archive packs still owned by that enclosing
		// manifest on the next append. Give each delta its own immutable namespace.
		const deltaHash = sha256Hex( Buffer.from( JSON.stringify(
			servedRows
				.filter( ( row ) => !previousFor( row ) )
				.sort( ( a, b ) => compareText( a.publicPath, b.publicPath ) )
		) ) );
		const newRoot = path.join( outputRoot, "slots", `new-${deltaHash}` );
		const appended = await buildAssetPacks( {
			publicRoot,
			outputRoot: newRoot,
			hashCachePath: options.hashCachePath,
			jsonMemberCacheRoot: options.jsonMemberCacheRoot,
			targetBytes: previousGroup.targetBytes,
			groups: [
				{
					name: groupName,
					load: previousGroup.load,
					targetBytes: previousGroup.targetBytes,
					files: newPaths
				}
			]
		} );
		nextPacks.push( appended.groups[0].packs );
		for ( const asset of appended.assets ) {
			nextAssetsByPath.set( asset.path.toLowerCase(), asset );
		}
		nextAliases.push( ...appended.aliases );
		builtPackCount += appended.builtPackCount;
		reusedPackCount += appended.reusedPackCount;
	}

	const nextAssets = [ ...nextAssetsByPath.values() ].sort( ( left, right ) => compareText( left.path, right.path ) );
	nextAliases.sort( ( left, right ) => compareText( left.path, right.path ) );
	const nextGroup = {
		...structuredClone( previousGroup ),
		packs: nextPacks.flat(),
		assetCount: nextAssets.length,
		totalBytes: nextAssets.reduce( ( sum, asset ) => sum + asset.length, 0 )
	};
	validateAssetPackIndex( {
		format: "sro-asset-pack-index",
		generatedAt: previous.generatedAt,
		targetPackBytes: previous.targetPackBytes,
		groups: [ nextGroup ],
		assets: nextAssets,
		...indexAliasFields( nextAliases )
	} );

	return {
		groups: [ nextGroup ],
		assets: nextAssets,
		aliases: nextAliases,
		builtPackCount,
		reusedPackCount,
		changedAssetCount: changedExisting.length + newPaths.length,
		hydratedAssetCount
	};
}

/*
================
rebuildExistingPackSlot
================
*/
async function rebuildExistingPackSlot( options ) {
	const identity = await readPackIdentity( options.publicRoot, options.previousPack );
	const dataStart = packDataStart( identity, options.previousPack.path );
	const hydratedPaths = [];
	try {
		// Each member rebuilds from its loose source when one exists: the
		// raw .json a derived member is derived from (packedJsonSource),
		// else the member's own loose file (a gzip-primary .json.gz, or a
		// member kept packed-only). Only a member with neither is hydrated
		// from the pack's own bytes, as before.
		const memberSources = [];
		for ( const member of options.members ) {
			const sourcePath = packedJsonSource( member.path );
			const sourceStats = await stat( containedPublicFile( options.publicRoot, sourcePath ) )
				.catch( () => undefined );
			if ( sourceStats?.isFile() ) {
				memberSources.push( sourcePath );
				continue;
			}
			if ( sourcePath !== member.path ) {
				const memberStats = await stat( containedPublicFile( options.publicRoot, member.path ) )
					.catch( () => undefined );
				if ( memberStats?.isFile() ) {
					memberSources.push( member.path );
					continue;
				}
			}
			const targetPath = containedPublicFile( options.publicRoot, member.path );
			const bytes = decodeStoredMember(
				storedMemberBytes( identity, dataStart, member, options.previousPack.path ),
				member
			);
			await publishBytesAtomically( targetPath, bytes, { skipIfUnchanged: false, claim: false } );
			hydratedPaths.push( targetPath );
			memberSources.push( member.path );
		}

		const rebuilt = await buildAssetPacks( {
			publicRoot: options.publicRoot,
			outputRoot: options.outputRoot,
			hashCachePath: options.hashCachePath,
			jsonMemberCacheRoot: options.jsonMemberCacheRoot,
			targetBytes: options.targetBytes,
			groups: [
				{
					name: options.members[0].group,
					load: "manual",
					targetBytes: options.targetBytes,
					files: memberSources
				}
			]
		} );
		// Members and aliases together serve every row handed in: the
		// rebuild collapses expanded aliases again (assetPackAliases.mjs).
		if ( rebuilt.packCount < 1 || rebuilt.assetCount + rebuilt.aliasCount !== options.members.length ) {
			throw new Error(
				`Sparse slot rebuild emitted ${rebuilt.packCount} packs/${rebuilt.assetCount} assets/${rebuilt.aliasCount} aliases; expected nonempty packs/${options.members.length} rows.`
			);
		}
		return { ...rebuilt, hydratedAssetCount: hydratedPaths.length };
	} finally {
		await Promise.all( hydratedPaths.map( ( filePath ) => rm( filePath, { force: true } ) ) );
	}
}

/*
================
readPackIdentity
================
*/
async function readPackIdentity( publicRoot, pack ) {
	const bytes = await readFile( containedPublicFile( publicRoot, pack.path ) );
	if ( bytes.length !== pack.bytes || sha256Hex( bytes ) !== pack.sha256 ) {
		throw new Error( `Pack identity mismatch while hydrating ${pack.path}.` );
	}
	return bytes;
}

/*
================
packDataStart
================
*/
function packDataStart( buffer, packPath ) {
	const dataStart = readPackPrefix( buffer, packPath );
	if ( dataStart > buffer.length ) {
		throw new Error( `Invalid header length in ${packPath}.` );
	}
	return dataStart;
}

/*
================
uniquePublicPaths
================
*/
function uniquePublicPaths( values ) {
	const byLower = new Map();
	for ( const value of values ) {
		const normalized = normalizePublicAssetPath( value );
		byLower.set( normalized.toLowerCase(), normalized );
	}
	return [ ...byLower.values() ].sort( ( left, right ) => compareText( left, right ) );
}
