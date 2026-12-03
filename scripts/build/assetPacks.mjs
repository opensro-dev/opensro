/*
===========================================================================

assetPacks.mjs - build the asset packs and publish their index

Groups the public assets into packs of about the target size, reuses any
pack whose members are unchanged, and publishes
the pack index (assets/packs/manifest.json) atomically. The same builder
writes the incremental slot packs, each with its own local index.

After the main index is published, every file under the packs root that it
no longer uses is soft-archived through the shared pack garbage rule
(assetPackGarbage.mjs), so superseded slots and transport files do not pile
up between full builds.

===========================================================================
*/

import { assertInsideRoot, containedPublicFile } from "./shared/assetPaths.mjs";
import { buildJobs } from "./shared/buildParallelism.mjs";
import { CLIENT_PUBLIC_ROOT } from "../lib/generatedRoot.mjs";
import { ASSET_SCHEMA } from "./assetSchema.mjs";
import { prepareAssetDelivery } from "./assetDelivery.mjs";
import { validatePackedFontAtlases } from "./assetPackPublication.mjs";
import { validateAssetPackIndex } from "./assetPackIndexValidation.mjs";
export { validateAssetPackIndex };
import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { writeStateFile } from "./shared/stateFile.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	normalizePublicAssetPath as normalizePublicPath,
	toPublicPath as toPublicAssetPath
} from "./shared/assetPaths.mjs";
import { publishBytesAtomically } from "./shared/atomicPublish.mjs";
import { createLimiter, mapWithConcurrency, settleAll } from "./shared/asyncUtils.mjs";
import { openFileHashCache } from "./shared/fileHashCache.mjs";
import { openMemberCompression } from "./shared/memberCompression.mjs";
import { openJsonMemberGzip } from "./shared/jsonMemberGzip.mjs";
import { isGzipPrimaryJson } from "./world/constants.mjs";
import {
	ASSET_PACK_HEADER_FORMAT,
	ASSET_PACK_MAGIC,
	ASSET_PACK_INDEX_VERSIONS,
	ASSET_PACK_PLAIN_INDEX_VERSION,
	ASSET_PACK_VERSION,
	assertPackIndexFits
} from "./shared/packFormat.mjs";
import { listFiles } from "../lib/fsUtils.mjs";
import { sha256Hex } from "./shared/hash.mjs";
import { archiveGeneratedArtifact } from "./artifacts/generatedArtifactArchive.mjs";
import { livePackFiles } from "./assetPackLiveSet.mjs";
import { collectPackGarbage } from "./assetPackGarbage.mjs";
import { readJsonOrUndefined } from "./shared/jsonOut.mjs";
import { baselinePacksOf, planPackLayout, packSlotOf } from "./assetPackLayout.mjs";
import { currentClaims, isClaimed } from "./shared/publicationLedger.mjs";
import { collapseRepeats, indexAliasFields, indexedPaths } from "./assetPackAliases.mjs";
import { compareText } from "./shared/textOrder.mjs";
import { setting } from "../lib/buildSettings.mjs";

// The live pack index a release lays its packs out against (build-settings.json).
const PACK_BASELINE_ENV = "SRO_ASSET_PACK_BASELINE";
const scriptDir = path.dirname( fileURLToPath( import.meta.url ) );
const rebuildRoot = path.resolve( scriptDir, "..", ".." );
const publicRoot = CLIENT_PUBLIC_ROOT;
const packsRoot = path.join( publicRoot, "assets", "packs" );

export const DEFAULT_ASSET_PACK_TARGET_BYTES = 50 * 1024 * 1024;
// The smallest raw .json the pack carries as a derived .json.gz member:
// the form rule the retired sidecar pass wrote by (its 1 KiB floor), kept
// so member forms - and therefore pack bytes - do not move.
export const PACKED_JSON_MIN_BYTES = 1024;
// VAT JSON packs as its raw self at any size: its dedicated sweeps
// (assetPackGroups' VAT groups) feed it in authored form, and the
// retired sidecar copies beside it were never members. Both VAT roots
// the sweeps serve (the char/vat exclusion is also the JSON pass's own,
// in jsonAssetCompression.mjs).
const PACKED_JSON_RAW_EXCLUDES = [
	/[/\\]char[/\\]vat[/\\].*\.vat\.json$/i,
	/[/\\]npc[/\\]vat[/\\].*\.vat\.json$/i
];
// The pack layout (packFormat.mjs); re-exported for existing importers.
export { ASSET_PACK_MAGIC, ASSET_PACK_VERSION };

const FILE_HASH_CONCURRENCY = 8;
/** stat() sweeps are cheap syscalls; high fan-out matters on Windows where each is slow. */
const FILE_STAT_CONCURRENCY = 64;

/**
 * @typedef {{ path: string, bytes: number, sha256: string, assetCount: number }} AssetPackEntry
 * @typedef {{ length: number, encoding: string }} AssetPackStoredForm
 * @typedef {{ path: string, packPath: string, offset: number, length: number, mime: string, sha256: string, group: string, stored?: AssetPackStoredForm }} AssetPackAssetRow
 * @typedef {{ name: string, load: string, targetBytes: number, assetCount: number, totalBytes: number, packs: AssetPackEntry[] }} AssetPackGroupIndex
 * @typedef {{ path: string, of: string, group: string }} AssetPackAliasRow
 */

/*
================
listPublicAssetFiles
================
*/
export async function listPublicAssetFiles( options = {} ) {
	const root = path.resolve( options.publicRoot ?? publicRoot );
	// The subtree the listing is admitted under: /assets for the default
	// index, the caller's own root (e.g. /hd) for a separate index.
	const admission = options.root ?? "/assets";
	const roots = options.roots ?? [ "/assets" ];
	const extensions = new Set( (options.extensions ?? []).map( ( extension ) => normalizeExtension( extension ) ) );
	const exclude = new Set(
		(options.exclude ?? []).map( ( publicPath ) => normalizePublicPath( publicPath, admission ).toLowerCase() )
	);
	const files = [];

	for ( const rootPublicPath of roots ) {
		const absoluteRoot = containedPublicFile( root, rootPublicPath, admission );
		const rootStat = await stat( absoluteRoot );
		if ( rootStat.isFile() ) {
			const publicPath = normalizePublicPath( rootPublicPath, admission );
			if ( matchesPublicAsset( publicPath, extensions, exclude ) ) {
				files.push( publicPath );
			}
			continue;
		}

		for ( const absolutePath of await listFiles( absoluteRoot ) ) {
			const publicPath = toPublicAssetPath( absolutePath, root );
			if ( matchesPublicAsset( publicPath, extensions, exclude ) ) {
				files.push( publicPath );
			}
		}
	}

	return uniquePublicPaths( files, admission ).sort( ( left, right ) => compareText( left, right ) );
}

/*
================
buildAssetPacks
================
*/
export async function buildAssetPacks( options = {} ) {
	const root = path.resolve( options.publicRoot ?? publicRoot );
	const outputRoot = path.resolve( options.outputRoot ?? packsRoot );
	// The subtree this index serves, and so the root every path in it is
	// admitted under: the packs directory's parent (/assets for the
	// default index, /hd for the HD set's own index, buildHdTexturePacks).
	// An output below the packs directory (a slot or a test fixture) still
	// names the same subtree.
	const packRoot = toPublicAssetPath( outputRoot, root ).replace( /\/packs(\/.*)?$/, "" );
	const indexPath = path.join( outputRoot, "manifest.json" );
	const defaultTargetBytes = options.targetBytes ?? DEFAULT_ASSET_PACK_TARGET_BYTES;
	const groups = options.groups ?? [];

	assertInsideRoot( root, outputRoot, "asset pack output root" );
	await mkdir( outputRoot, { recursive: true } );

	// Incremental reuse: a pack is fully determined by its ordered member contents plus the
	// format, so packs from the previous manifest whose members are unchanged
	// are reused as-is - no re-read, no rewrite, no re-compression. (The old behavior
	// wiped the directory and re-compressed every pack on every run, which dominated the
	// build; it also left the directory manifest-less if the run was interrupted.)
	const reuseEnabled = process.env.SRO_ASSET_PACKS_NO_CACHE !== "1";
	const { reusablePacks, previousIndex } = reuseEnabled ?
		await indexReusablePacks( indexPath ) :
		{ reusablePacks: new Map(), previousIndex: undefined };
	// hashCachePath must be injectable: tests build throwaway trees in temp dirs, and
	// without it they write fixture hashes into the production .state cache (and, with
	// SRO_BUILD_HASH_CACHE=0, used to truncate it - see fileHashCache.save()'s guard).
	const hashCache = await openFileHashCache( options.hashCachePath );
	// Injectable for the same reason as hashCachePath.
	const memberCompression = openMemberCompression( { cacheRoot: options.memberCacheRoot } );
	const jsonMemberGzip = openJsonMemberGzip( { cacheRoot: options.jsonMemberCacheRoot } );
	const counters = { built: 0, reused: 0, kept: 0, fresh: 0 };
	const { index: baselineIndex, named: baselineNamed } = await layoutBaseline( options, root, outputRoot, indexPath );

	/** @type {{ format: string, version: number, assetSchema: number, generatedAt: string, targetPackBytes: number, hd?: boolean, groups: AssetPackGroupIndex[], assets: AssetPackAssetRow[], aliases?: AssetPackAliasRow[] }} */
	const index = {
		format: "sro-asset-pack-index",
		// Set with the aliases below (indexAliasFields).
		version: ASSET_PACK_PLAIN_INDEX_VERSION,
		// The format of the data this index serves (assetSchema.mjs).
		assetSchema: ASSET_SCHEMA,
		generatedAt: new Date().toISOString(),
		targetPackBytes: defaultTargetBytes,
		groups: [],
		assets: []
	};
	const aliases = [];

	// Every group builds at once under one pack budget: a group of three packs
	// must not leave the other cores idle while it compresses. Results keep the
	// caller's group order, so the index is the same whatever finishes first.
	const packSlots = createLimiter( buildJobs() );
	// settleAll: a failed group waits for its siblings' writes before the
	// caller releases the build lock.
	const groupResults = await settleAll( groups.map( group =>
		buildAssetPackGroup( {
			publicRoot: root,
			outputRoot,
			packRoot,
			group,
			targetBytes: group.targetBytes ?? defaultTargetBytes,
			reusablePacks,
			hashCache,
			memberCompression,
			jsonMemberGzip,
			counters,
			baselineIndex,
			packSlots
		} )
	) );
	for ( const groupResult of groupResults ) {
		index.groups.push( groupResult.groupIndex );
		index.assets.push( ...groupResult.assets );
		aliases.push( ...groupResult.aliases );
	}

	index.groups.sort( ( left, right ) => compareText( left.name, right.name ) );
	index.assets.sort( ( left, right ) => compareText( left.path, right.path ) );
	Object.assign( index, indexAliasFields( aliases ) );
	// The build/server contract for the HD channel (#2800): the main index
	// certifies that this published tree carries the HD set's own index, so
	// the client can list the Experimental row without ever fetching /hd.
	// The stamp names no HD byte and follows what this build published
	// (#2812): the full build passes its own HD step's outcome as
	// hdPublished, so a first HD build stamps and a build that skipped the
	// set never does - a stale hd/ tree on disk certifies nothing. Callers
	// that run no HD step (the standalone repack) leave it unset, and the
	// tree's already-published HD index certifies as before.
	const hdPublished = options.hdPublished ??
		Boolean( await stat( path.join( root, "hd", "packs", "manifest.json" ) ).catch( () => null ) );
	if ( packRoot === "/assets" && hdPublished ) {
		index.hd = true;
	}
	validateAssetPackIndex( index, packRoot );
	// A named baseline is the last publication players hold: the main
	// index may not lose one of its paths that a build owner still
	// claims, or the release ships a manifest thinner than the one it
	// replaces and nobody is told (2026-11-10). A path no owner claims
	// any more was retired and may go.
	if ( baselineNamed && path.resolve( outputRoot ) === path.resolve( root, "assets", "packs" ) ) {
		const losses = unretiredBaselineLosses(
			baselineIndex,
			indexedPaths( index ),
			await currentClaims()
		);
		if ( losses.length > 0 ) {
			for ( const lost of losses ) console.warn( `[asset-packs] baseline path lost: ${lost}` );
			throw new Error(
				`Asset pack index lost ${losses.length} path(s) the baseline published and no build owner retired ` +
					"(restore them, or retire them in the owner's publication record; every lost path is listed above): " +
					losses.slice( 0, 8 ).join( ", " )
			);
		}
	}
	await prepareAssetDelivery( index, root );
	// Sparse builders publish partial indexes; the final merged publication
	// requires every descriptor dependency before it replaces the live index.
	await validatePackedFontAtlases( index, root, {
		partial: path.resolve( outputRoot ) !== path.join( root, "assets", "packs" )
	} );

	// Reuse the previous timestamp when nothing else changed: the written bytes then stay
	// identical, the write is skipped, and every downstream mtime cache (the
	// web manifest's hashing) holds across no-op rebuilds. Written minified - that is the form the
	// JSON optimizer would rewrite it to anyway.
	let skipIndexWrite = false;
	if ( previousIndex?.generatedAt ) {
		const candidate = Buffer.from( JSON.stringify( { ...index, generatedAt: previousIndex.generatedAt } ), "utf8" );
		const existing = await readFile( indexPath ).catch( () => undefined );
		if ( existing && existing.equals( candidate ) ) {
			index.generatedAt = previousIndex.generatedAt;
			skipIndexWrite = true;
		}
	}

	if ( !skipIndexWrite ) {
		await publishIndex( indexPath, Buffer.from( JSON.stringify( index ), "utf8" ) );
	}
	await archiveStaleOutputs( root, outputRoot, index, indexPath, packRoot );
	// The main index is the delivery authority: retire every file under the
	// packs root it no longer uses, including superseded slots and retired
	// transport files outside this build's own output root. Only a full build
	// prunes the member compression cache: a sparse refresh touches its own
	// members alone.
	if ( path.resolve( outputRoot ) === path.resolve( root, "assets", "packs" ) ) {
		await collectPackGarbage( { publicRoot: root, apply: true, index } );
		await memberCompression.prune();
		await jsonMemberGzip.prune();
	}
	await hashCache.save();

	return {
		publicPath: toPublicAssetPath( indexPath, root ),
		outputPath: indexPath,
		groupCount: index.groups.length,
		packCount: index.groups.reduce( ( sum, group ) => sum + group.packs.length, 0 ),
		assetCount: index.assets.length,
		aliasCount: aliases.length,
		totalBytes: index.assets.reduce( ( sum, asset ) => sum + asset.length, 0 ),
		storedBytes: index.assets.reduce(
			( sum, asset ) => sum + (asset.stored ? asset.stored.length : asset.length),
			0
		),
		builtPackCount: counters.built,
		reusedPackCount: counters.reused,
		keptPackCount: counters.kept,
		freshPackCount: counters.fresh,
		groups: index.groups,
		assets: index.assets,
		aliases: index.aliases ?? []
	};
}

/*
================
unretiredBaselineLosses

The baseline index's paths this index no longer publishes although a
build owner still claims them: silent losses, as opposed to retirements
(a path no owner claims is gone on purpose). publishedPaths and
claimedPaths are injected, so the rule is tested without a tree; a path
still ships when the index carries it or its packed sidecar form.
================
*/
/** @param {{ assets?: { path: string }[] } | undefined} baselineIndex @param {Iterable<string>} publishedPaths @param {Set<string>} claimedPaths */
export function unretiredBaselineLosses( baselineIndex, publishedPaths, claimedPaths ) {
	if ( !Array.isArray( baselineIndex?.assets ) ) return [];
	const published = new Set( [ ...publishedPaths ].map( publicPath => publicPath.toLowerCase() ) );
	const losses = [];
	for ( const publicPath of indexedPaths( baselineIndex ) ) {
		if ( isClaimed( publicPath, published ) ) continue;
		if ( !isClaimed( publicPath, claimedPaths ) ) continue;
		losses.push( publicPath );
	}
	return losses.sort( ( left, right ) => compareText( left, right ) );
}

/*
================
layoutBaseline

The index the pack layout stays stable against (assetPackLayout.mjs): for
the main index, options.baselineIndexPath or SRO_ASSET_PACK_BASELINE (a
release passes the live publication, so unchanged packs keep the URLs
players have cached); otherwise the previous local index. A named baseline
that cannot be read stops the build: silently repacking everything would
re-ship the whole data set. named says a baseline was named (the previous
local index is a layout aid, never a publication to answer to).
================
*/
async function layoutBaseline( options, root, outputRoot, indexPath ) {
	const mainIndex = path.resolve( outputRoot ) === path.resolve( root, "assets", "packs" );
	const named = options.baselineIndexPath ?? (mainIndex ? setting( PACK_BASELINE_ENV ) : undefined);
	if ( !named ) return { index: await readJsonOrUndefined( indexPath ), named: false };
	const baseline = await readJsonOrUndefined( path.resolve( named ) );
	if ( baseline?.format !== "sro-asset-pack-index" || !Array.isArray( baseline.groups ) ) {
		throw new Error( `Asset pack layout baseline is not a pack index: ${named}` );
	}
	return { index: baseline, named: true };
}

/*
================
packedJsonMember

The member a loose file packs as, when it is not itself: a raw .json of
at least PACKED_JSON_MIN_BYTES carries as its derived gzip member
(publicPath + ".gz", shared/jsonMemberGzip.mjs), the member the retired
sidecar pass used to source from a loose .json.gz. Anything else packs
as itself and this returns null. A gzip-primary path (world/constants.mjs
isGzipPrimaryJson) never derives: its builder owns the .json.gz form at
its own gzip level, the loose .json.gz is the member source, and no raw
file is expected beside it.
================
*/
export function packedJsonMember( publicPath, sizeBytes, absolutePath ) {
	if ( !publicPath.toLowerCase().endsWith( ".json" ) ) return null;
	if ( sizeBytes < PACKED_JSON_MIN_BYTES ) return null;
	if ( isGzipPrimaryJson( publicPath ) ) return null;
	if ( PACKED_JSON_RAW_EXCLUDES.some( ( exclude ) => exclude.test( absolutePath ) ) ) return null;
	return `${publicPath}.gz`;
}

/*
================
packedJsonSource

The loose file a member is sourced from: a derived .json.gz member reads
its raw .json; a gzip-primary member (and anything else) is its own
source. The full inverse of packedJsonMember for index-side lookups;
existence is the caller's to check.
================
*/
export function packedJsonSource( memberPath ) {
	if ( !memberPath.toLowerCase().endsWith( ".json.gz" ) ) return memberPath;
	const rawPath = memberPath.slice( 0, -".gz".length );
	return isGzipPrimaryJson( rawPath ) ? memberPath : rawPath;
}

/*
================
buildAssetPackGroup
================
*/
async function buildAssetPackGroup(
	{
		publicRoot,
		outputRoot,
		packRoot,
		group,
		targetBytes,
		reusablePacks,
		hashCache,
		memberCompression,
		jsonMemberGzip,
		counters,
		baselineIndex,
		packSlots
	}
) {
	const name = normalizeGroupName( group.name );
	const publicPaths = uniquePublicPaths( group.files ?? [], packRoot );
	const files = await mapWithConcurrency( publicPaths, FILE_STAT_CONCURRENCY, async ( publicPath ) => {
		const absolutePath = containedPublicFile( publicRoot, publicPath, packRoot );
		const fileStat = await stat( absolutePath );
		if ( !fileStat.isFile() ) {
			throw new Error( `Asset pack input is not a file: ${publicPath}` );
		}
		// A derived JSON member is named by its member path from here on:
		// the index, the pack layout and the aliases all speak member paths.
		const memberPath = packedJsonMember( publicPath, fileStat.size, absolutePath );
		return {
			publicPath: memberPath ?? publicPath,
			sourcePublicPath: publicPath,
			absolutePath,
			stat: fileStat,
			bytes: fileStat.size,
			mime: mimeTypeForPath( memberPath ?? publicPath ),
			derivedJson: memberPath ? { rawSha256: null } : null
		};
	} );

	files.sort( ( left, right ) => compareText( left.publicPath, right.publicPath ) );
	await mapWithConcurrency( files, FILE_HASH_CONCURRENCY, async ( file ) => {
		if ( !file.derivedJson ) {
			file.sha256 = await hashCache.hashFile( file.absolutePath, file.stat );
			return;
		}
		// The member's identity is its derived bytes, not the raw file's:
		// the derivation cache answers by the raw hash, so an unchanged
		// JSON costs one marker read, never a re-encode.
		const rawSha256 = await hashCache.hashFile( file.absolutePath, file.stat );
		file.derivedJson = { rawSha256 };
		const known = await jsonMemberGzip.lookup( rawSha256 );
		if ( known ) {
			file.sha256 = known.sha256;
			file.bytes = known.length;
			return;
		}
		const derived = await jsonMemberGzip.derive( await readFile( file.absolutePath ), rawSha256 );
		file.sha256 = sha256Hex( derived );
		file.bytes = derived.length;
	} );
	// One member per content; the other paths of it are aliases (#5038).
	const { members, aliases } = collapseRepeats( files, name );

	const ownDir = toPublicAssetPath( outputRoot, publicRoot );
	const chunks = planPackLayout( {
		files: members,
		baseline: baselinePacksOf( baselineIndex, name, ownDir ),
		targetBytes
	} );
	for ( const chunk of chunks ) {
		if ( chunk.kept ) counters.kept += 1;
		else counters.fresh += 1;
	}
	/** @type {AssetPackGroupIndex} */
	const groupIndex = {
		name,
		load: group.load ?? "manual",
		targetBytes,
		assetCount: members.length,
		totalBytes: members.reduce( ( sum, file ) => sum + file.bytes, 0 ),
		packs: []
	};
	/** @type {AssetPackAssetRow[]} */
	const assets = [];

	// Each pack in flight holds its buffer and its members (about 2 x 50 MiB);
	// packSlots bounds them across every group.
	const results = await settleAll( chunks.map( plan =>
		packSlots( () =>
			buildOrReusePack( {
				name,
				plan,
				outputRoot: plan.dir ? containedPublicFile( publicRoot, plan.dir, packRoot ) : outputRoot,
				publicRoot,
				packRoot,
				reusablePacks,
				hashCache,
				memberCompression,
				jsonMemberGzip,
				counters
			} )
		)
	) );

	for ( const result of results ) {
		groupIndex.packs.push( result.packEntry );
		assets.push( ...result.assetRows );
	}

	return { groupIndex, assets, aliases };
}

/*
================
packContentKey

Content key over a pack's ordered members; identical keys mean byte-identical packs.
================
*/
function packContentKey( groupName, members ) {
	const hash = createHash( "sha256" );
	hash.update(
		JSON.stringify( {
			format: ASSET_PACK_MAGIC,
			version: ASSET_PACK_VERSION,
			group: groupName,
			files: members.map( ( member ) => [ member.publicPath, member.sha256, member.length, member.mime ] )
		} )
	);
	return hash.digest( "hex" );
}

/*
================
indexReusablePacks

Map packContentKey -> previous manifest pack (+ its asset rows) for unchanged-pack reuse.
================
*/
async function indexReusablePacks( indexPath ) {
	const none = { reusablePacks: new Map(), previousIndex: undefined };
	const previous = await readJsonOrUndefined( indexPath );
	if (
		previous?.format !== "sro-asset-pack-index" ||
		!ASSET_PACK_INDEX_VERSIONS.includes( previous.version ) ||
		!Array.isArray( previous.groups ) ||
		!Array.isArray( previous.assets )
	) {
		return none;
	}

	const packsByPath = new Map();
	for ( const group of previous.groups ) {
		for ( const pack of group.packs ?? [] ) {
			if ( typeof pack?.path === "string" ) {
				packsByPath.set( pack.path, { groupName: group.name, pack } );
			}
		}
	}

	const membersByPackPath = new Map();
	for ( const asset of previous.assets ) {
		const members = membersByPackPath.get( asset.packPath ) ?? [];
		members.push( asset );
		membersByPackPath.set( asset.packPath, members );
	}

	const reusable = new Map();
	for ( const [packPath, members] of membersByPackPath ) {
		const owner = packsByPath.get( packPath );
		if ( !owner ) continue;
		members.sort( ( left, right ) => left.offset - right.offset );
		const key = packContentKey(
			owner.groupName,
			members.map( ( member ) => ({
				publicPath: member.path,
				sha256: member.sha256,
				length: member.length,
				mime: member.mime
			}) )
		);
		reusable.set( key, { groupName: owner.groupName, pack: owner.pack, members } );
	}
	return { reusablePacks: reusable, previousIndex: previous };
}

/*
================
packOutputIntact

An unchanged pack is reusable only while its file is on disk at its
recorded size.
================
*/
async function packOutputIntact( publicRoot, pack, packRoot = "/assets" ) {
	const packStat = await stat( containedPublicFile( publicRoot, pack.path, packRoot ) ).catch( () => undefined );
	return packStat?.isFile() === true && packStat.size === pack.bytes;
}

/*
================
buildOrReusePack
================
*/
async function buildOrReusePack(
	{
		name,
		plan,
		outputRoot,
		publicRoot,
		packRoot,
		reusablePacks,
		hashCache,
		memberCompression,
		jsonMemberGzip,
		counters
	}
) {
	const { slot, files: chunk } = plan;
	const plannedKey = packContentKey(
		name,
		chunk.map( ( file ) => ({
			publicPath: file.publicPath,
			sha256: file.sha256,
			length: file.bytes,
			mime: file.mime
		}) )
	);
	const reusable = reusablePacks.get( plannedKey );
	// Folder and slot are part of the pack's URL: reuse only a pack built for both.
	const packDir = toPublicAssetPath( outputRoot, publicRoot );
	const intact = reusable && reusable.groupName === name &&
		packSlotOf( reusable.pack.path ) === slot &&
		reusable.pack.path.slice( 0, reusable.pack.path.lastIndexOf( "/" ) ) === packDir &&
		await packOutputIntact( publicRoot, reusable.pack, packRoot );
	if ( reusable && intact ) {
		counters.reused += 1;
		return {
			packEntry: { ...reusable.pack },
			assetRows: reusable.members.map( ( member ) => ({ ...member }) )
		};
	}

	const payloadParts = [];
	const entries = [];
	let offset = 0;
	for ( const file of chunk ) {
		const bytes = file.derivedJson ?
			await jsonMemberGzip.bytes( file.derivedJson.rawSha256, () => readFile( file.absolutePath ) ) :
			await readFile( file.absolutePath );
		// A derived member's bytes are not the loose file's: noting them
		// against the raw path would teach the file hash cache a hash the
		// file does not have.
		const sha256 = file.derivedJson ? file.sha256 : hashCache.noteFileBytes( file.absolutePath, file.stat, bytes );
		const { stored, encoding } = await memberCompression.store( bytes, sha256 );
		entries.push( {
			path: file.publicPath,
			offset,
			length: bytes.length,
			mime: file.mime,
			sha256,
			...(encoding ? { stored: { length: stored.length, encoding } } : {})
		} );
		payloadParts.push( stored );
		offset += stored.length;
	}

	const headerJson = Buffer.from(
		JSON.stringify( {
			format: ASSET_PACK_HEADER_FORMAT,
			version: ASSET_PACK_VERSION,
			files: entries
		} ),
		"utf8"
	);
	const header = Buffer.alloc( 12 );
	header.write( ASSET_PACK_MAGIC, 0, "ascii" );
	header.writeUInt32LE( headerJson.length, 8 );
	const buffer = Buffer.concat( [ header, headerJson, ...payloadParts ] );

	const packHash = sha256Hex( buffer );
	const packFileName = `${name}-${String( slot ).padStart( 3, "0" )}-${packHash.slice( 0, 12 )}.bin`;
	const packPath = path.join( outputRoot, packFileName );
	const packPublicPath = toPublicAssetPath( packPath, publicRoot );
	if ( plan.sha256 && plan.sha256 !== packHash ) {
		// The baseline's members rebuilt to other bytes (the pack format changed):
		// the pack is new to every client, so say so instead of hiding the cost.
		console.warn(
			`[asset-packs] kept pack ${packPublicPath} differs from its baseline ${plan.sha256.slice( 0, 12 )}`
		);
	}
	await mkdir( outputRoot, { recursive: true } );

	// Replaced whole, never rewritten in place: the beta package hard-links
	// every pack it ships unchanged (tools/beta/build.mjs), and a rewrite in
	// place would write through that link into a package being archived.
	await writeStateFile( packPath, buffer );
	counters.built += 1;

	const packEntry = {
		path: packPublicPath,
		bytes: buffer.length,
		sha256: packHash,
		assetCount: entries.length
	};
	const assetRows = entries.map( ( entry ) => ({
		path: entry.path,
		packPath: packPublicPath,
		offset: entry.offset,
		length: entry.length,
		mime: entry.mime,
		sha256: entry.sha256,
		group: name,
		...(entry.stored ? { stored: entry.stored } : {})
	}) );
	return { packEntry, assetRows };
}

/*
================
publishIndex

Publish the pack index: write-then-rename, so the previous manifest stays live until the
rename lands and an interrupted run cannot leave packs without an index.

On Windows, rename() over an existing file fails with EPERM while ANY other process holds
the destination open without delete sharing - and manifest.json always has readers here
(dev servers, the Go gateway, the pack integrity check, other agents' test runs), plus
antivirus briefly pins the freshly written .tmp. Losing a multi-minute build to a read
lock on its very last step is the worst outcome, so this retries with backoff and, if the
file stays pinned, falls back to writing the destination in place. The fallback gives up
crash-atomicity for that one write; a torn read by a concurrent reader was already
possible with rename-over on the readers that hit this path.
================
*/
async function publishIndex( indexPath, bytes ) {
	assertPackIndexFits( bytes, indexPath );
	await publishBytesAtomically( indexPath, bytes, { logLabel: "asset-packs" } );
}

/*
================
archiveStaleOutputs

Soft-archive files under the packs root that the freshly published manifest does not reference.
================
*/
async function archiveStaleOutputs( publicRoot, outputRoot, index, indexPath, packRoot = "/assets" ) {
	// The live set includes the index's precompressed sidecars; deleting them
	// forced a pointless recompression of the manifest every build.
	const keep = livePackFiles( publicRoot, indexPath, index, packRoot );

	for ( const filename of await listFiles( outputRoot ) ) {
		if ( keep.has( path.resolve( filename ).toLowerCase() ) ) continue;
		const relative = path.relative( outputRoot, filename );
		const directOutput = !relative.includes( path.sep );
		const nestedPackArtifact = /\.bin(?:\.zst)?$/iu.test( filename );
		if ( !directOutput && !nestedPackArtifact ) continue;
		await archiveGeneratedArtifact( filename, {
			scopeRoot: publicRoot,
			reason: "superseded-asset-pack-output"
		} );
	}
}

/*
================
uniquePublicPaths
================
*/
function uniquePublicPaths( paths, packRoot = "/assets" ) {
	const seen = new Set();
	const output = [];

	for ( const pathLike of paths ) {
		const publicPath = normalizePublicPath( pathLike, packRoot );
		if ( !seen.has( publicPath.toLowerCase() ) ) {
			seen.add( publicPath.toLowerCase() );
			output.push( publicPath );
		}
	}

	return output;
}

/*
================
normalizeGroupName
================
*/
function normalizeGroupName( name ) {
	const normalized = String( name ?? "" )
		.trim()
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, "-" )
		.replace( /^-+|-+$/g, "" );
	if ( !normalized ) {
		throw new Error( "Asset pack group is missing a usable name." );
	}
	return normalized;
}

/*
================
mimeTypeForPath
================
*/
function mimeTypeForPath( publicPath ) {
	const extension = path.extname( publicPath ).toLowerCase();
	switch ( extension ) {
		case ".png":
			return "image/png";
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".webp":
			return "image/webp";
		case ".dds":
			return "image/vnd-ms.dds";
		case ".json":
			return "application/json";
		case ".glb":
			return "model/gltf-binary";
		case ".mp3":
			return "audio/mpeg";
		case ".wav":
			return "audio/wav";
		case ".ttf":
			return "font/ttf";
		case ".cur":
			return "image/x-icon";
		default:
			return "application/octet-stream";
	}
}

/*
================
matchesPublicAsset
================
*/
function matchesPublicAsset( publicPath, extensions, exclude ) {
	if ( publicPath.toLowerCase().startsWith( "/assets/packs/" ) ) {
		return false;
	}

	return (
		(extensions.size === 0 || extensions.has( normalizeExtension( path.extname( publicPath ) ) )) &&
		!exclude.has( publicPath.toLowerCase() )
	);
}

/*
================
normalizeExtension
================
*/
function normalizeExtension( extension ) {
	return extension.startsWith( "." ) ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
}
