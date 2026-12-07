/*
===========================================================================

assetPackWriter.mjs - one pack: reused when unchanged, else written

A pack is fully determined by its ordered member contents plus the format
(packContentKey), so a pack of the previous index whose members, slot and
folder are unchanged and whose file is intact is reused as-is: no re-read,
no rewrite, no re-compression. Otherwise its members are read (a derived
JSON member from the derivation cache), stored in their compressed form,
and laid behind the pack header:

  magic (8 bytes) | header length (u32 LE) | header JSON | member bytes

The file is named by the group, the slot and the pack's own hash, and
replaced whole.

===========================================================================
*/
import path from "node:path";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { containedPublicFile, toPublicPath as toPublicAssetPath } from "./shared/assetPaths.mjs";
import { sha256Hex } from "./shared/hash.mjs";
import { readJsonOrUndefined } from "./shared/jsonOut.mjs";
import { writeStateFile } from "./shared/stateFile.mjs";
import {
	ASSET_PACK_HEADER_FORMAT,
	ASSET_PACK_INDEX_VERSIONS,
	ASSET_PACK_MAGIC,
	ASSET_PACK_VERSION
} from "./shared/packFormat.mjs";
import { packSlotOf } from "./assetPackLayout.mjs";

// The fixed header before the header JSON: the magic, then its length.
const PACK_PREAMBLE_BYTES = 12;
const PACK_HEADER_LENGTH_OFFSET = 8;
// A pack file's slot is written with at least this many digits.
const PACK_SLOT_DIGITS = 3;
// The pack hash's prefix a pack file is named by.
const PACK_HASH_NAME_CHARS = 12;
const INDEX_FORMAT = "sro-asset-pack-index";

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

Map packContentKey -> previous manifest pack (+ its asset rows) for
unchanged-pack reuse, with the previous index itself.
================
*/
export async function indexReusablePacks( indexPath ) {
	const none = { reusablePacks: new Map(), previousIndex: undefined };
	const previous = await readJsonOrUndefined( indexPath );
	if ( !readableIndex( previous ) ) return none;
	const packsByPath = packOwners( previous );
	const reusable = new Map();
	for ( const [packPath, members] of membersByPack( previous ) ) {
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
readableIndex
================
*/
function readableIndex( index ) {
	return index?.format === INDEX_FORMAT && ASSET_PACK_INDEX_VERSIONS.includes( index.version ) &&
		Array.isArray( index.groups ) && Array.isArray( index.assets );
}

/*
================
packOwners

Every pack of an index by path, with the group that owns it.
================
*/
function packOwners( index ) {
	const packsByPath = new Map();
	for ( const group of index.groups ) {
		const packs = (group.packs ?? []).filter( ( pack ) => typeof pack?.path === "string" );
		for ( const pack of packs ) packsByPath.set( pack.path, { groupName: group.name, pack } );
	}
	return packsByPath;
}

/*
================
membersByPack
================
*/
function membersByPack( index ) {
	const membersByPackPath = new Map();
	for ( const asset of index.assets ) {
		const members = membersByPackPath.get( asset.packPath ) ?? [];
		members.push( asset );
		membersByPackPath.set( asset.packPath, members );
	}
	return membersByPackPath;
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
reusedPack

The previous index's pack with this content, slot and folder, when its
file is intact; else null. Folder and slot are part of the pack's URL.
================
*/
async function reusedPack( job, plannedKey ) {
	const reusable = job.reusablePacks.get( plannedKey );
	if ( !reusable || reusable.groupName !== job.name ) return null;
	const packDir = toPublicAssetPath( job.outputRoot, job.publicRoot );
	if ( packSlotOf( reusable.pack.path ) !== job.plan.slot ) return null;
	if ( reusable.pack.path.slice( 0, reusable.pack.path.lastIndexOf( "/" ) ) !== packDir ) return null;
	if ( !await packOutputIntact( job.publicRoot, reusable.pack, job.packRoot ) ) return null;
	return {
		packEntry: { ...reusable.pack },
		assetRows: reusable.members.map( ( member ) => ({ ...member }) )
	};
}

/*
================
buildOrReusePack

job: { name, plan, outputRoot, publicRoot, packRoot, reusablePacks,
hashCache, memberCompression, jsonMemberGzip, counters }.
================
*/
export async function buildOrReusePack( job ) {
	const plannedKey = packContentKey(
		job.name,
		job.plan.files.map( ( file ) => ({
			publicPath: file.publicPath,
			sha256: file.sha256,
			length: file.bytes,
			mime: file.mime
		}) )
	);
	const reused = await reusedPack( job, plannedKey );
	if ( reused ) {
		job.counters.reused += 1;
		return reused;
	}
	const { entries, payloadParts } = await storedMembers( job );
	return writePack( job, entries, payloadParts );
}

/*
================
storedMembers

The pack's members in their stored form, at their offsets in the data.
================
*/
async function storedMembers( { plan, hashCache, memberCompression, jsonMemberGzip } ) {
	const payloadParts = [];
	const entries = [];
	let offset = 0;
	for ( const file of plan.files ) {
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
	return { entries, payloadParts };
}

/*
================
packBytes

The pack file: preamble, header JSON, then the members' stored bytes.
================
*/
function packBytes( entries, payloadParts ) {
	const headerJson = Buffer.from(
		JSON.stringify( { format: ASSET_PACK_HEADER_FORMAT, version: ASSET_PACK_VERSION, files: entries } ),
		"utf8"
	);
	const preamble = Buffer.alloc( PACK_PREAMBLE_BYTES );
	preamble.write( ASSET_PACK_MAGIC, 0, "ascii" );
	preamble.writeUInt32LE( headerJson.length, PACK_HEADER_LENGTH_OFFSET );
	return Buffer.concat( [ preamble, headerJson, ...payloadParts ] );
}

/*
================
writePack

Replaced whole, never rewritten in place: the beta package hard-links
every pack it ships unchanged (tools/beta/build.mjs), and a rewrite in
place would write through that link into a package being archived.
================
*/
async function writePack( { name, plan, outputRoot, publicRoot, counters }, entries, payloadParts ) {
	const buffer = packBytes( entries, payloadParts );
	const packHash = sha256Hex( buffer );
	const slot = String( plan.slot ).padStart( PACK_SLOT_DIGITS, "0" );
	const packPath = path.join( outputRoot, `${name}-${slot}-${packHash.slice( 0, PACK_HASH_NAME_CHARS )}.bin` );
	const packPublicPath = toPublicAssetPath( packPath, publicRoot );
	if ( plan.sha256 && plan.sha256 !== packHash ) {
		// The baseline's members rebuilt to other bytes (the pack format changed):
		// the pack is new to every client, so say so instead of hiding the cost.
		console.warn(
			`[asset-packs] kept pack ${packPublicPath} differs from its baseline ${
				plan.sha256.slice( 0, PACK_HASH_NAME_CHARS )
			}`
		);
	}
	await mkdir( outputRoot, { recursive: true } );
	await writeStateFile( packPath, buffer );
	counters.built += 1;
	return {
		packEntry: { path: packPublicPath, bytes: buffer.length, sha256: packHash, assetCount: entries.length },
		assetRows: entries.map( ( entry ) => ({
			path: entry.path,
			packPath: packPublicPath,
			offset: entry.offset,
			length: entry.length,
			mime: entry.mime,
			sha256: entry.sha256,
			group: name,
			...(entry.stored ? { stored: entry.stored } : {})
		}) )
	};
}
