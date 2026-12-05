/*
===========================================================================

assetPackMembers.mjs - what a loose file packs as

A group's loose files become pack members: a raw .json above the floor
packs as its derived gzip member, anything else as itself. Each member is
named by its member path, typed by its extension and identified by the
sha256 of the bytes the pack will carry (a derived member's by its
derived bytes, read from the derivation cache by the raw file's hash).

===========================================================================
*/
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { containedPublicFile } from "./shared/assetPaths.mjs";
import { mapWithConcurrency } from "./shared/asyncUtils.mjs";
import { sha256Hex } from "./shared/hash.mjs";
import { compareText } from "./shared/textOrder.mjs";
import { isGzipPrimaryJson } from "./world/constants.mjs";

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
const RAW_JSON_SUFFIX = ".json";
const GZIP_SUFFIX = ".gz";
const PACKED_JSON_SUFFIX = RAW_JSON_SUFFIX + GZIP_SUFFIX;
// Files hashed at once; each holds its bytes while it hashes.
const FILE_HASH_CONCURRENCY = 8;
// stat() sweeps are cheap syscalls; high fan-out matters on Windows where each is slow.
const FILE_STAT_CONCURRENCY = 64;
// A member's MIME type by extension; anything else is octet-stream.
const MIME_TYPES = new Map( [
	[ ".png", "image/png" ],
	[ ".jpg", "image/jpeg" ],
	[ ".jpeg", "image/jpeg" ],
	[ ".webp", "image/webp" ],
	[ ".dds", "image/vnd-ms.dds" ],
	[ ".json", "application/json" ],
	[ ".glb", "model/gltf-binary" ],
	[ ".mp3", "audio/mpeg" ],
	[ ".wav", "audio/wav" ],
	[ ".ttf", "font/ttf" ],
	[ ".cur", "image/x-icon" ]
] );
const DEFAULT_MIME = "application/octet-stream";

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
	if ( !publicPath.toLowerCase().endsWith( RAW_JSON_SUFFIX ) ) return null;
	if ( sizeBytes < PACKED_JSON_MIN_BYTES ) return null;
	if ( isGzipPrimaryJson( publicPath ) ) return null;
	if ( PACKED_JSON_RAW_EXCLUDES.some( ( exclude ) => exclude.test( absolutePath ) ) ) return null;
	return `${publicPath}${GZIP_SUFFIX}`;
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
	if ( !memberPath.toLowerCase().endsWith( PACKED_JSON_SUFFIX ) ) return memberPath;
	const rawPath = memberPath.slice( 0, -GZIP_SUFFIX.length );
	return isGzipPrimaryJson( rawPath ) ? memberPath : rawPath;
}

/*
================
mimeTypeForPath
================
*/
export function mimeTypeForPath( publicPath ) {
	return MIME_TYPES.get( path.extname( publicPath ).toLowerCase() ) ?? DEFAULT_MIME;
}

/*
================
normalizeGroupName

A group's name as packs and the index spell it: lower-case words joined by
hyphens.
================
*/
export function normalizeGroupName( name ) {
	const normalized = String( name ?? "" )
		.trim()
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, "-" )
		.replace( /^-+|-+$/g, "" );
	if ( !normalized ) throw new Error( "Asset pack group is missing a usable name." );
	return normalized;
}

/*
================
groupMembers

Every listed file as a member, identified, in path order. A derived JSON
member is named by its member path from here on: the index, the pack
layout and the aliases all speak member paths.
================
*/
export async function groupMembers( { publicRoot, packRoot, publicPaths, hashCache, jsonMemberGzip } ) {
	const files = await mapWithConcurrency(
		publicPaths,
		FILE_STAT_CONCURRENCY,
		( publicPath ) => statMember( publicRoot, packRoot, publicPath )
	);
	files.sort( ( left, right ) => compareText( left.publicPath, right.publicPath ) );
	await mapWithConcurrency( files, FILE_HASH_CONCURRENCY, ( file ) => identify( file, hashCache, jsonMemberGzip ) );
	return files;
}

/*
================
statMember
================
*/
async function statMember( publicRoot, packRoot, publicPath ) {
	const absolutePath = containedPublicFile( publicRoot, publicPath, packRoot );
	const fileStat = await stat( absolutePath );
	if ( !fileStat.isFile() ) throw new Error( `Asset pack input is not a file: ${publicPath}` );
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
}

/*
================
identify

The member's sha256 and length. A derived member's identity is its
derived bytes, not the raw file's: the derivation cache answers by the
raw hash, so an unchanged JSON costs one marker read, never a re-encode.
================
*/
async function identify( file, hashCache, jsonMemberGzip ) {
	const fileSha256 = await hashCache.hashFile( file.absolutePath, file.stat );
	if ( !file.derivedJson ) {
		file.sha256 = fileSha256;
		return;
	}
	file.derivedJson = { rawSha256: fileSha256 };
	const known = await jsonMemberGzip.lookup( fileSha256 );
	if ( known ) {
		file.sha256 = known.sha256;
		file.bytes = known.length;
		return;
	}
	const derived = await jsonMemberGzip.derive( await readFile( file.absolutePath ), fileSha256 );
	file.sha256 = sha256Hex( derived );
	file.bytes = derived.length;
}
