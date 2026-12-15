/*
===========================================================================

policy.mjs - public release classification and artifact verification.

Only reviewed asset groups enter a release. File and route checks keep source,
private diagnostics, and unverified payloads outside the public web root.

===========================================================================
*/
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import {
	requireRuntimeTextAssets,
	REQUIRED_RUNTIME_TEXT_ASSETS
} from "../../../../scripts/build/assetPackOwnership.mjs";
import { validateAssetPackIndex } from "../../../../scripts/build/assetPackIndexValidation.mjs";
import { indexAliasFields, indexedPaths } from "../../../../scripts/build/assetPackAliases.mjs";
import { SOURCE_MAP_ROOT } from "../build-metadata.mjs";
import {
	ASSET_PACK_INDEX_VERSIONS,
	ASSET_PACK_MAGIC,
	ASSET_PACK_VERSION,
	decodeStoredMember,
	parsePackHeader,
	storedLength,
	storedMemberBytes,
	sameStoredForm,
	validStoredForm
} from "../../../../scripts/build/shared/packFormat.mjs";
// Source snapshots contain thousands of small files. Keep work bounded
// and preserve path order regardless of the order I/O completes in.
const SOURCE_BATCH = 16;
/*
================
sourceRows
================
*/
export async function sourceRows( entries, read ) {
	const rows = [];
	for ( let i = 0; i < entries.length; i += SOURCE_BATCH ) {
		rows.push( ...await Promise.all( entries.slice( i, i + SOURCE_BATCH ).map( read ) ) );
	}
	return rows;
}
/*
================
sha
================
*/
export const sha = bytes => createHash( "sha256" ).update( bytes ).digest( "hex" );
/*
================
releaseIdentity
================
*/
export const releaseIdentity = m => sha( JSON.stringify( { source: m.sourceHash, files: m.files, routes: m.routes } ) );
/*
================
safeName
================
*/
export function safeName( name ) {
	if (
		typeof name !== "string" || !name || name.startsWith( "/" ) || name.includes( "\\" ) || name.includes( ":" ) ||
		/[\x00-\x1f%?#]/.test( name ) || name.split( "/" ).some( p => !p || p === "." || p === ".." )
	) throw Error( "Unsafe release path: " + name );
	return name;
}
// This is a security classification of groups, never an asset list. New groups
// must explicitly choose an audience; adding a file to an existing group is automatic.
// Dedicated equipment, Hwan and COS groups contain runtime models
// selected by the published roster and NPC manifest (assetPackOwnership.mjs).
const audiences = {
	"developer-labs": "private",
	"game-audio": "public",
	"game-data": "public",
	"game-images": "public",
	"world-textures": "public",
	"map-tiles": "public",
	"ui-icons": "public",
	"particle-textures": "public",
	"texture-variants-astc": "public",
	"texture-variants-bc7": "public",
	// The v1.696 interface option (#5148): the same files game-images and
	// game-data carried before they moved to their own lazy group.
	"v1696-interface": "public",
	"texture-variants-hd-bc7": "public",
	"texture-variants-hd-astc": "public",
	"game-models": "public",
	"mission-minimap": "public",
	"mission-npc-vat": "public",
	"native-ui": "public",
	"outdoor-world": "public",
	"title-crowd-vat": "public",
	"equipment-models": "public",
	"hwan-models": "public",
	"mission-cos-models": "public"
};
/*
================
isPrivateAsset

This obsolete implementation report is development evidence, with no runtime
consumer. Older publications placed it in game-data alongside real UI assets.
================
*/
export function isPrivateAsset( name ) {
	return name === "/assets/cif/cif-implementation-status.json" ||
		name === "/assets/cif/cif-implementation-status.json.gz";
}
/*
================
publicIndex
================
*/
export function publicIndex( index ) {
	if (
		index?.format !== "sro-asset-pack-index" || !ASSET_PACK_INDEX_VERSIONS.includes( index.version ) ||
		!Array.isArray( index.groups ) ||
		!Array.isArray( index.assets )
	) throw Error( "Invalid publication authority" );
	const classified = new Set();
	for ( const g of index.groups ) {
		if ( !Object.hasOwn( audiences, g.name ) || classified.has( g.name ) ) {
			throw Error( "Unclassified or duplicate asset group: " + g.name );
		}
		classified.add( g.name );
	}
	for ( const a of index.assets ) {
		if ( !classified.has( a.group ) ) throw Error( "Asset references missing group: " + a.path );
	}
	const groups = index.groups.filter( g => audiences[g.name] === "public" );
	const names = new Set( groups.map( g => g.name ) );
	const assets = index.assets.filter( a => names.has( a.group ) && !isPrivateAsset( a.path ) );
	// An alias (scripts/build/assetPackAliases.mjs) goes with its group and
	// its own path's audience. A public alias of a private member would ship
	// a path without bytes: refuse it instead of dropping it.
	const aliases = (index.aliases ?? []).filter( a => names.has( a.group ) && !isPrivateAsset( a.path ) );
	if ( aliases.length > 0 ) {
		const kept = new Set( assets.map( a => a.path.toLowerCase() ) );
		for ( const a of aliases ) {
			if ( !kept.has( a.of.toLowerCase() ) ) throw Error( "Public alias of a withheld member: " + a.path );
		}
	}
	// The projected index's version follows the aliases it keeps.
	const { aliases: _allAliases, ...rest } = index;
	return { ...rest, groups, assets, ...indexAliasFields( aliases ) };
}
/*
================
inspect
================
*/
export function inspect( name, bytes, { application = false } = {} ) {
	safeName( name );
	if ( application && PUBLISHED_MAP.test( name ) ) {
		inspectSourceMap( name, bytes );
		return;
	}
	// Any SROPACK magic is a pack: an unknown version must fail here, never
	// fall through to the plain-file rules and skip its members' inspection.
	if ( bytes.subarray( 0, 7 ).toString() === ASSET_PACK_MAGIC.slice( 0, 7 ) ) {
		let parsed;
		try {
			parsed = parsePackHeader( bytes, name );
		} catch {
			throw Error( "Invalid embedded pack" );
		}
		const { header, dataStart: start } = parsed;
		let end = 0;
		const names = new Set();
		for ( const e of header.files ) {
			const n = safeName( e.path.slice( 1 ) );
			if (
				names.has( n ) || !Number.isSafeInteger( e.offset ) || !Number.isSafeInteger( e.length ) ||
				e.offset < end || e.length < 0 || !validStoredForm( e ) ||
				start + e.offset + storedLength( e ) > bytes.length
			) throw Error( "Invalid embedded pack member" );
			names.add( n );
			end = e.offset + storedLength( e );
			let b;
			try {
				b = decodeStoredMember( storedMemberBytes( bytes, start, e, name ), e );
			} catch {
				throw Error( "Embedded pack hash mismatch" );
			}
			inspect( n, b );
		}
		return;
	}
	if (
		/(?:^|\/)(?:\.env(?:\.|$)|\.git|private|src|node_modules|tests|tools|docs|reconstruct)(?:\/|$)|\.(?:map|ts|tsx|bndb|pdb|pem|key)$|(?:release-sources|release-profile|execution-map)\./i
			.test( name )
	) throw Error( "Forbidden release artifact: " + name );
	if ( /\.(?:exe|dll|zip|tar|7z|log)$/.test( name ) || !application && /\.(?:js|mjs)$/.test( name ) ) {
		throw Error( "Unexpected executable/archive/log: " + name );
	}
	if ( name.endsWith( ".gz" ) ) {
		const decoded = gunzipSync( bytes, { maxOutputLength: 128 << 20 } );
		// Transport objects have digest filenames. Preserve inspection of JSON even
		// after its authored extension has been replaced by the content-addressed name.
		// A name that kept its extension (an encoded variant) is inspected as that.
		const inner = name.slice( 0, -3 ), named = path.posix.extname( inner ) !== "";
		return inspect(
			inner + (!named && /^\s*[\[{]/.test( decoded.subarray( 0, 64 ).toString() ) ? ".json" : ""),
			decoded,
			{ application }
		);
	}
	if ( !/\.(?:js|mjs|css|html|json|txt|wgsl)$/.test( name ) ) return;
	let text = bytes.toString( "utf8" );
	// A chunk may end by naming a sibling map by its bare file name (the
	// map is inspected on its own, inspectSourceMap). A data URI, a path, a
	// URL or a second reference stays an exposure. The name is not matched
	// to the chunk's: a compressed variant carries a digest name (compression.mjs).
	if ( application && /\.(?:js|mjs)$/.test( name ) ) text = text.replace( SIBLING_MAP_REFERENCE, "" );
	const forbidden = [
		/sourceMappingURL\s*=/,
		/\bsourcesContent"?\s*:/,
		/\/@(?:vite|fs|id)\//,
		/\/__client-next-dev-/,
		/\/(?:src\/bootstrap|src\/engine)\b/,
		/["'`](?:[A-Za-z]:[\\/]|file:\/\/\/)/,
		...SECRET_PATTERNS,
		/__(?:playableRuntime|worldProbe\w*|hitRenderer|guideProbe|characterResourceProbe)/
	];
	for ( const rule of forbidden ) {
		if ( rule.test( text ) ) throw Error( "Source/development/secret exposure in " + name + " (" + rule + ")" );
	}
	if ( application && /\.(?:js|mjs)$/.test( name ) && /\bdebugger\s*;/.test( text ) ) {
		throw Error( "Debugger instruction in " + name );
	}
}
// A published source map sits beside its chunk under the application's
// assets, or is its compressed variant: an application file, never data,
// and only for a script.
const PUBLISHED_MAP = /^(?:(?:application\/)?assets\/[A-Za-z0-9_.-]+\.m?js|encoded\/[a-f0-9]{64})\.map$/;
// The one map reference a chunk may carry: its last line, a bare file name.
const SIBLING_MAP_REFERENCE = /\n\/\/# sourceMappingURL=[A-Za-z0-9_-][A-Za-z0-9_.-]*\.m?js\.map\n?$/;
// Secrets no published byte may carry, the source maps' readable source too.
const SECRET_PATTERNS = [
	/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
	/\bAKIA[0-9A-Z]{16}\b/
];

/*
================
inspectSourceMap

The one shape a published source map may take (the client is AGPL source,
public on purpose; NOTICE.md): a version 3 map whose every source is a
client module under SOURCE_MAP_ROOT - no build machine path, no climb out
of the client - with one readable text per source and no secret in any.
frozen, when the builder passes its frozen inputs (name -> text), must
hold each source with exactly that text: a map shows only what the
release compiled from the tracked tree.
================
*/
export function inspectSourceMap( name, bytes, frozen ) {
	let map;
	try {
		map = JSON.parse( bytes.toString( "utf8" ) );
	} catch {
		throw Error( "Unreadable source map " + name );
	}
	const sources = map?.sources, contents = map?.sourcesContent;
	if (
		map?.version !== 3 || typeof map.mappings !== "string" || !Array.isArray( sources ) ||
		sources.length === 0 || !Array.isArray( contents ) || contents.length !== sources.length
	) throw Error( "Invalid source map " + name );
	if ( map.sourceRoot !== undefined && map.sourceRoot !== "" ) throw Error( "Source map root in " + name );
	for ( const [index, source] of sources.entries() ) {
		const local = typeof source === "string" && source.startsWith( SOURCE_MAP_ROOT ) ?
			source.slice( SOURCE_MAP_ROOT.length ) :
			"";
		if (
			!/^src\/[A-Za-z0-9_.\/-]+$/.test( local ) ||
			local.split( "/" ).some( part => part === ".." || part === "." )
		) {
			throw Error( "Source map " + name + " names an unpublished source: " + JSON.stringify( source ) );
		}
		const content = contents[index];
		if ( typeof content !== "string" ) throw Error( "Source map " + name + " lacks the text of " + source );
		if ( frozen && frozen[local] !== content ) {
			throw Error( "Source map " + name + " differs from the frozen source of " + local );
		}
		for ( const rule of SECRET_PATTERNS ) {
			if ( rule.test( content ) ) throw Error( "Secret exposure in " + name + " (" + local + ")" );
		}
	}
}

/*
================
files
================
*/
export async function files( root, prefix = "" ) {
	const result = [];
	const entries = await readdir( path.join( root, prefix ), { withFileTypes: true } );
	const rows = await sourceRows( entries, async entry => {
		const name = prefix ? prefix + "/" + entry.name : entry.name;
		safeName( name );
		return { name, s: await lstat( path.join( root, name ) ) };
	} );
	for ( const { name, s } of rows ) {
		if ( s.isSymbolicLink() || !s.isDirectory() && !s.isFile() ) {
			throw Error( "Non-regular release entry: " + name );
		}
		if ( s.isDirectory() ) result.push( ...await files( root, name ) );
		else result.push( name );
	}
	return result.sort();
}
/*
================
verifyDirectory

inspected maps a release path to the sha256 of the bytes its builder
already inspected in this process (build.mjs add). A file whose bytes still
hash to that record is hash-checked but not inspected again: re-decoding
every pack member took about 30 s of each release package (#4337). Every
other caller passes nothing and gets the full inspection.
================
*/
export async function verifyDirectory( root, { inspected = new Map() } = {} ) {
	const manifest = JSON.parse( await readFile( path.join( root, "release.json" ), "utf8" ) );
	if (
		manifest.format !== "sro-beta-release-v1" || !Array.isArray( manifest.files ) ||
		!Array.isArray( manifest.routes ) || !/^[a-f0-9]{64}$/.test( manifest.sourceHash ) ||
		manifest.releaseId !== releaseIdentity( manifest )
	) throw Error( "Invalid release manifest identity" );
	const listed = new Set( [ "release.json" ] );
	for ( const e of manifest.files ) {
		safeName( e.path );
		if (
			![ "application", "data" ].includes( e.kind ) || listed.has( e.path ) ||
			!Number.isSafeInteger( e.length ) || e.length < 0 || !/^[a-f0-9]{64}$/.test( e.sha256 )
		) throw Error( "Invalid manifest entry" );
		listed.add( e.path );
	}
	const actual = await files( root );
	if ( actual.length !== listed.size || actual.some( n => !listed.has( n ) ) ) {
		throw Error( "Unmanifested or missing release file" );
	}
	for ( const e of manifest.files ) {
		const b = await readFile( path.join( root, e.path ) );
		if ( b.length !== e.length || sha( b ) !== e.sha256 ) throw Error( "Release hash mismatch: " + e.path );
		if ( inspected.get( e.path ) !== e.sha256 ) inspect( e.path, b, { application: e.kind === "application" } );
	}
	const routes = new Set();
	const entries = new Map( manifest.files.map( e => [ e.path, e ] ) );
	for ( const r of manifest.routes ) {
		safeName( r.url.slice( 1 ) );
		const e = entries.get( r.file );
		if (
			!r.url.startsWith( "/" ) || routes.has( r.url ) || !e || !Number.isSafeInteger( r.offset ) ||
			!Number.isSafeInteger( r.length ) || r.offset < 0 || r.length < 0 || r.offset + r.length > e.length ||
			typeof r.mime !== "string" || !/^[-\w.+]+\/[-\w.+]+$/.test( r.mime ) ||
			r.encoding !== undefined && r.encoding !== "gzip"
		) throw Error( "Invalid release route" );
		if ( r.gzip ) {
			const g = entries.get( r.gzip.file );
			if (
				!g || r.encoding || r.offset !== 0 || r.length !== e.length || r.gzip.offset !== 0 ||
				r.gzip.length !== g.length
			) throw Error( "Invalid compressed route" );
			const raw = gunzipSync( await readFile( path.join( root, g.path ) ), { maxOutputLength: 128 << 20 } );
			if ( raw.length !== e.length || sha( raw ) !== e.sha256 ) {
				throw Error( "Compressed route differs from identity" );
			}
		}
		routes.add( r.url );
	}
	if ( !routes.has( "/index.html" ) || !routes.has( "/assets/packs/manifest.json" ) ) {
		throw Error( "Incomplete release roots" );
	}
	await verifyRuntimeTextAssets( root, manifest );
	return manifest;
}

/*
================
verifyRuntimeTextAssets

Hash-valid packages can still omit a required member. Read the served index,
then bind each required row to its served pack and verified decoded bytes.
Loose files and loose routes cannot replace absent manifest membership.
================
*/
async function verifyRuntimeTextAssets( root, manifest ) {
	/*
	================
	readRoute
	================
	*/
	const readRoute = async url => {
		const route = manifest.routes.find( row => row.url === url );
		if ( !route ) throw Error( "Missing runtime pack route: " + url );
		const file = await readFile( path.join( root, route.file ) );
		const bytes = file.subarray( route.offset, route.offset + route.length );
		return route.encoding === "gzip" ? gunzipSync( bytes, { maxOutputLength: 128 << 20 } ) : bytes;
	};
	const index = JSON.parse( (await readRoute( "/assets/packs/manifest.json" )).toString( "utf8" ) );
	const published = publicIndex( index );
	requireRuntimeTextAssets( indexedPaths( published ) );
	validateAssetPackIndex( index );
	const packs = new Map();
	for ( const name of REQUIRED_RUNTIME_TEXT_ASSETS ) {
		const row = published.assets.find( asset => asset.path.toLowerCase() === name );
		let pack = packs.get( row.packPath );
		if ( !pack ) {
			const bytes = await readRoute( row.packPath );
			const declaration = index.groups.flatMap( group => group.packs ).find( entry =>
				entry.path === row.packPath
			);
			if ( bytes.length !== declaration.bytes || sha( bytes ) !== declaration.sha256 ) {
				throw Error( "Runtime pack identity mismatch: " + row.packPath );
			}
			pack = { bytes, ...parsePackHeader( bytes, row.packPath ) };
			packs.set( row.packPath, pack );
		}
		const member = pack.header.files.find( entry => entry.path === row.path );
		if (
			!member || member.offset !== row.offset || member.length !== row.length ||
			member.sha256 !== row.sha256 || !sameStoredForm( member, row )
		) {
			throw Error( "Runtime pack index drift: " + name );
		}
		decodeStoredMember( storedMemberBytes( pack.bytes, pack.dataStart, row, row.packPath ), row );
	}
}
