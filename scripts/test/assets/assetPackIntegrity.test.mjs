// Guards scripts/checks/check_asset_pack_integrity.mjs, in particular its stat-keyed
// hash-cache fast path: the cache may only ever CONFIRM the manifest's digests, a
// corrupted pack must fail the check, structural checks must run even on a warm
// cache, and SRO_ASSET_INTEGRITY_NO_CACHE=1 must force a full byte re-hash (the
// escape hatch for tampering that preserves size+mtime, which the stat key cannot
// see). Everything runs in a temp tree with a temp cache file, so neither the real
// packs nor the production .state caches are touched.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import test from "node:test";

import { reconcileAssetPackGroupFromLooseAuthority } from "../../build/assetPackGroupAuthority.mjs";
import { buildAssetPacks } from "../../build/assetPacks.mjs";
import { patchAssetPackGroupFromLooseFiles } from "../../build/sparseAssetPackGroupRefresh.mjs";
import {
	ASSET_PACK_INDEX_MAX_BYTES,
	decodeStoredMember,
	parsePackHeader,
	storedMemberBytes
} from "../../build/shared/packFormat.mjs";

const execFileAsync = promisify( execFile );
const scriptDir = path.dirname( fileURLToPath( import.meta.url ) );
const checkScript = path.resolve( scriptDir, "..", "..", "checks", "check_asset_pack_integrity.mjs" );

// Whole seconds survive the stat -> utimes -> stat round trip exactly, so the
// cache's mtimeMs key can be restored byte-for-byte after tampering.
const PINNED_MTIME = new Date( "2026-01-01T00:00:00Z" );

test("integrity check hash cache confirms, never masks, and stays escapable", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-pack-integrity-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const { manifestPath, packPath } = await buildFixturePacks( tempRoot );
	const cachePath = path.join( tempRoot, "integrity-hash-cache.json" );

	// Cold run: everything is hashed from bytes; the run warms the check-owned cache.
	const cold = await runIntegrityCheck( manifestPath, cachePath );
	assert.equal( cold.code, 0, cold.output );
	assert.match( cold.output, /Asset pack integrity OK/ );
	assert.match( cold.output, /Pack SHA-256: 1 hashed, 0 stat-matched from cache/ );

	// Warm run: identical tree, so the pack digest is confirmed via size+mtime.
	const warm = await runIntegrityCheck( manifestPath, cachePath );
	assert.equal( warm.code, 0, warm.output );
	assert.match( warm.output, /Asset pack integrity OK/ );
	assert.match( warm.output, /Pack SHA-256: 0 hashed, 1 stat-matched from cache/ );

	// Structural checks still run on a warm cache: a manifest tamper that touches no
	// pack bytes (asset MIME flip) must fail even though the pack digest stat-matches.
	const manifestBackup = await readFile( manifestPath, "utf8" );
	const tamperedManifest = JSON.parse( manifestBackup );
	tamperedManifest.assets[0].mime = "application/x-tampered";
	await writeFile( manifestPath, JSON.stringify( tamperedManifest ), "utf8" );
	const structural = await runIntegrityCheck( manifestPath, cachePath );
	assert.notEqual( structural.code, 0, "manifest tamper must fail on a warm cache" );
	assert.match( structural.output, /MIME type/ );
	await writeFile( manifestPath, manifestBackup, "utf8" );

	// An alias is served by its member's bytes, so one naming no member row
	// would serve nothing: the gate refuses it, warm cache or not (#5038).
	const aliased = JSON.parse( manifestBackup );
	const member = aliased.assets[0];
	// An index with aliases is the alias format (indexAliasFields).
	aliased.version = 3;
	aliased.aliases = [ { path: "/assets/images/x.png", of: member.path, group: member.group } ];
	await writeFile( manifestPath, JSON.stringify( aliased ), "utf8" );
	const goodAlias = await runIntegrityCheck( manifestPath, cachePath );
	assert.equal( goodAlias.code, 0, goodAlias.output );
	aliased.aliases[0].of = "/assets/images/missing.png";
	await writeFile( manifestPath, JSON.stringify( aliased ), "utf8" );
	const badAlias = await runIntegrityCheck( manifestPath, cachePath );
	assert.notEqual( badAlias.code, 0, "an alias of no member must fail" );
	assert.match( badAlias.output, /no member row/ );
	await writeFile( manifestPath, manifestBackup, "utf8" );

	// Corruption with a fresh mtime: the stat key misses, bytes are re-hashed, caught.
	const original = await readFile( packPath );
	await writeFile( packPath, flipByteInDataRegion( original ) );
	const corrupted = await runIntegrityCheck( manifestPath, cachePath );
	assert.notEqual( corrupted.code, 0, "byte flip with changed mtime must fail" );
	assert.match( corrupted.output, /SHA-256/ );

	// Corruption that preserves size AND mtime is the documented cache blind spot:
	// the stat key cannot see it, so the warm run passes...
	await utimes( packPath, PINNED_MTIME, PINNED_MTIME );
	const packStats = await stat( packPath );
	assert.equal( packStats.size, original.byteLength, "tamper must preserve size for this drill" );
	const masked = await runIntegrityCheck( manifestPath, cachePath );
	assert.equal( masked.code, 0, `size+mtime-preserving tamper is expected to stat-match: ${masked.output}` );
	assert.match( masked.output, /stat-matched from cache/ );

	// ...and SRO_ASSET_INTEGRITY_NO_CACHE=1 is the escape hatch that must catch it.
	const forced = await runIntegrityCheck( manifestPath, cachePath, { SRO_ASSET_INTEGRITY_NO_CACHE: "1" } );
	assert.notEqual( forced.code, 0, "NO_CACHE=1 must re-hash bytes and catch the tamper" );
	assert.match( forced.output, /SHA-256/ );

	// Restore the pack: the untampered tree must pass again, from cache.
	await writeFile( packPath, original );
	await utimes( packPath, PINNED_MTIME, PINNED_MTIME );
	const restored = await runIntegrityCheck( manifestPath, cachePath );
	assert.equal( restored.code, 0, restored.output );
	assert.match( restored.output, /stat-matched from cache/ );

	// A missing pack fails the gate: no other representation can stand in.
	await rm( packPath, { force: true } );
	const missing = await runIntegrityCheck( manifestPath, cachePath );
	assert.notEqual( missing.code, 0, missing.output );
	assert.match( missing.output, /is missing/ );
});

test("sparse group refresh patches one pack without dropping absent loose assets", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-pack-sparse-refresh-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const publicRoot = path.join( tempRoot, "public" );
	const outputRoot = path.join( publicRoot, "assets", "packs" );
	const publicPaths = [ "a", "b", "c", "d" ].map(
		( name ) => `/assets/world/outdoor/${name}.json.gz`
	);
	for ( const publicPath of publicPaths ) {
		const absolutePath = path.join( publicRoot, publicPath.replace( /^\/+/, "" ) );
		await mkdir( path.dirname( absolutePath ), { recursive: true } );
		await writeFile( absolutePath, `original-${path.basename( publicPath )}-payload` );
	}
	const cold = await buildAssetPacks( {
		publicRoot,
		outputRoot,
		hashCachePath: path.join( tempRoot, "build-hash-cache.json" ),
		targetBytes: 55,
		groups: [ { name: "outdoor-world", load: "manual", targetBytes: 55, files: publicPaths } ]
	} );
	assert.ok( cold.packCount > 1, "fixture must span multiple packs" );
	const previous = JSON.parse( await readFile( cold.outputPath, "utf8" ) );
	const oldByPath = new Map( previous.assets.map( ( asset ) => [ asset.path, asset ] ) );

	for ( const publicPath of publicPaths ) {
		await rm( path.join( publicRoot, publicPath.replace( /^\/+/, "" ) ), { force: true } );
	}
	const changedPath = publicPaths[1];
	const changedAbsolutePath = path.join( publicRoot, changedPath.replace( /^\/+/, "" ) );
	await mkdir( path.dirname( changedAbsolutePath ), { recursive: true } );
	await writeFile( changedAbsolutePath, "changed-b-payload-with-a-different-length" );

	const patched = await patchAssetPackGroupFromLooseFiles( {
		publicRoot,
		outputRoot: path.join( outputRoot, "outdoor" ),
		previousIndex: previous,
		groupName: "outdoor-world",
		looseFiles: [ changedPath ],
		hashCachePath: path.join( tempRoot, "build-hash-cache.json" )
	} );
	assert.equal( patched.assets.length, publicPaths.length );
	assert.equal(
		patched.builtPackCount,
		2,
		"a growing slot must split at the target instead of producing an oversized pack"
	);
	assert.equal( patched.reusedPackCount, cold.packCount - 1 );
	assert.ok( patched.hydratedAssetCount > 0 );
	assert.notEqual(
		patched.assets.find( ( asset ) => asset.path === changedPath ).sha256,
		oldByPath.get( changedPath ).sha256
	);
	for ( const publicPath of publicPaths.filter( ( candidate ) => candidate !== changedPath ) ) {
		assert.equal(
			patched.assets.find( ( asset ) => asset.path === publicPath ).sha256,
			oldByPath.get( publicPath ).sha256,
			`${publicPath} must survive an absent loose projection`
		);
		await assert.rejects(
			stat( path.join( publicRoot, publicPath.replace( /^\/+/, "" ) ) ),
			( error ) => error instanceof Error && "code" in error && error.code === "ENOENT"
		);
	}
});

test("authoritative group reconciliation replaces a stale packed JSON member from its raw source", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-pack-authority-refresh-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const publicRoot = path.join( tempRoot, "public" );
	const logicalPath = path.join( publicRoot, "assets", "world", "test", "world-regions-0001.json" );
	const packedPublicPath = "/assets/world/test/world-regions-0001.json.gz";
	await mkdir( path.dirname( logicalPath ), { recursive: true } );
	// Over the packer's derivation floor (PACKED_JSON_MIN_BYTES), so the
	// raw file packs as its derived .json.gz member.
	const regionIndex = ( version ) =>
		JSON.stringify( { format: "sro-world-region-index", version, pad: "x".repeat( 2048 ) } );
	await writeFile( logicalPath, regionIndex( 1 ) );

	const cold = await buildAssetPacks( {
		publicRoot,
		outputRoot: path.join( publicRoot, "assets", "packs" ),
		hashCachePath: path.join( tempRoot, "build-hash-cache.json" ),
		jsonMemberCacheRoot: path.join( tempRoot, "build-json-member-cache" ),
		groups: [ { name: "game-data", load: "startup", files: [ "/assets/world/test/world-regions-0001.json" ] } ]
	} );
	const previous = JSON.parse( await readFile( cold.outputPath, "utf8" ) );
	const oldSha256 = previous.assets[0].sha256;
	await writeFile( logicalPath, regionIndex( 2 ) );

	const reconciled = await reconcileAssetPackGroupFromLooseAuthority( {
		publicRoot,
		outputRoot: path.join( publicRoot, "assets", "packs", "reconciled" ),
		previousIndex: previous,
		groupName: "game-data",
		hashCachePath: path.join( tempRoot, "reconcile-hash-cache.json" ),
		jsonMemberCacheRoot: path.join( tempRoot, "reconcile-json-member-cache" )
	} );

	assert.equal( reconciled.authorityFileCount, 1 );
	assert.equal( reconciled.jsonAuthorityCount, 1 );
	assert.equal( reconciled.builtPackCount, 1 );
	assert.notEqual( reconciled.assets[0].sha256, oldSha256 );
	// The raw file is the only loose form: no .json.gz is ever written.
	await assert.rejects(
		stat( `${logicalPath}.gz` ),
		( error ) => error instanceof Error && "code" in error && error.code === "ENOENT"
	);
	assert.equal( await readPackedJsonVersion( publicRoot, reconciled, packedPublicPath ), 2 );
});

async function readPackedJsonVersion( publicRoot, index, publicPath ) {
	const asset = index.assets.find( ( candidate ) => candidate.path === publicPath );
	const packBytes = await readFile( path.join( publicRoot, asset.packPath.replace( /^\/+/, "" ) ) );
	const { dataStart } = parsePackHeader( packBytes, asset.packPath );
	const member = decodeStoredMember( storedMemberBytes( packBytes, dataStart, asset, asset.packPath ), asset );
	return JSON.parse( gunzipSync( member ).toString( "utf8" ) ).version;
}

async function buildFixturePacks( tempRoot ) {
	const publicRoot = path.join( tempRoot, "public" );
	const imageRoot = path.join( publicRoot, "assets", "images", "Media_extracted", "interface", "outer" );
	await mkdir( imageRoot, { recursive: true } );
	await writeFile( path.join( imageRoot, "button.png" ), "normal-bytes-normal-bytes" );
	await writeFile( path.join( imageRoot, "button_focus.png" ), "focus-bytes-focus-bytes" );

	const result = await buildAssetPacks( {
		publicRoot,
		outputRoot: path.join( publicRoot, "assets", "packs" ),
		// Keep the BUILD hash cache inside the temp tree too; the production
		// .state/file-hash-cache.json must never see fixture hashes.
		hashCachePath: path.join( tempRoot, "build-hash-cache.json" ),
		targetBytes: 50 * 1024 * 1024,
		groups: [
			{
				name: "native-ui",
				load: "startup",
				files: [
					"/assets/images/Media_extracted/interface/outer/button.png",
					"/assets/images/Media_extracted/interface/outer/button_focus.png"
				]
			}
		]
	} );

	const index = JSON.parse( await readFile( result.outputPath, "utf8" ) );
	const packPublicPath = index.groups[0].packs[0].path;
	const packPath = path.join( publicRoot, packPublicPath.replace( /^\/+/, "" ) );

	// Pin mtimes to a whole second so the corruption drill can restore them exactly.
	await utimes( packPath, PINNED_MTIME, PINNED_MTIME );

	return { manifestPath: result.outputPath, packPath };
}

async function runIntegrityCheck( manifestPath, cachePath, extraEnv = {} ) {
	try {
		const { stdout, stderr } = await execFileAsync( process.execPath, [ checkScript, manifestPath ], {
			env: {
				...process.env,
				SRO_ASSET_INTEGRITY_CACHE_PATH: cachePath,
				SRO_ASSET_INTEGRITY_NO_CACHE: "",
				...extraEnv
			}
		} );
		return { code: 0, output: `${stdout}\n${stderr}` };
	} catch ( error ) {
		return { code: error.code ?? 1, output: `${error.stdout ?? ""}\n${error.stderr ?? ""}` };
	}
}

/*
Flip one byte in the middle of the data region (past the 12-byte magic/length prefix
and the JSON header), so the tamper models silent payload corruption rather than a
malformed container.
*/
function flipByteInDataRegion( buffer ) {
	const headerLength = buffer.readUInt32LE( 8 );
	const dataStart = 12 + headerLength;
	const target = dataStart + Math.floor( (buffer.byteLength - dataStart) / 2 );
	const copy = Buffer.from( buffer );
	copy[target] ^= 0xff;
	return copy;
}

test("successive sparse appends preserve every pack still referenced by the enclosing manifest", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-sparse-append-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );
	const publicRoot = path.join( tempRoot, "public" ),
		outputRoot = path.join( publicRoot, "assets/packs" ),
		hashCachePath = path.join( tempRoot, "hash.json" );
	await mkdir( path.join( publicRoot, "assets/images" ), { recursive: true } );
	const files = [ "a", "b", "c" ].map( n => `/assets/images/${n}.png` );
	for ( const [i, file] of files.entries() ) await writeFile( path.join( publicRoot, file ), Buffer.alloc( 32, i ) );
	const initial = await buildAssetPacks( {
		publicRoot,
		outputRoot,
		hashCachePath,
		groups: [ { name: "images", load: "startup", files: [ files[0] ] } ]
	} );
	let index = JSON.parse( await readFile( initial.outputPath, "utf8" ) );
	for ( const file of files.slice( 1 ) ) {
		const delta = await patchAssetPackGroupFromLooseFiles( {
			publicRoot,
			outputRoot: path.join( outputRoot, "incremental" ),
			previousIndex: index,
			groupName: "images",
			looseFiles: [ file ],
			hashCachePath
		} );
		index = { ...index, groups: delta.groups, assets: delta.assets };
		for ( const pack of index.groups[0].packs ) {
			assert.equal( (await readFile( path.join( publicRoot, pack.path ) )).length, pack.bytes );
		}
	}
	assert.equal( index.assets.length, 3 );
	assert.equal( index.groups[0].packs.length, 3 );
});

test("integrity check refuses a pack index larger than the client reads", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-pack-integrity-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const { manifestPath } = await buildFixturePacks( tempRoot );
	const cachePath = path.join( tempRoot, "integrity-hash-cache.json" );
	// Whitespace keeps the index valid JSON: only its size is wrong.
	const index = await readFile( manifestPath, "utf8" );
	const padded = index.trimEnd() + " ".repeat( ASSET_PACK_INDEX_MAX_BYTES ) + "\n";
	await writeFile( manifestPath, padded, "utf8" );
	const oversized = await runIntegrityCheck( manifestPath, cachePath );
	assert.notEqual( oversized.code, 0, "an index past the client's limit must fail the build" );
	assert.match( oversized.output, /the client reads at most/ );

	await writeFile( manifestPath, index, "utf8" );
	const fits = await runIntegrityCheck( manifestPath, cachePath );
	assert.equal( fits.code, 0, fits.output );
});
