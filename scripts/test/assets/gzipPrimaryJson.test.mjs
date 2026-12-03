/*
===========================================================================

gzipPrimaryJson.test.mjs - JSON published as .json.gz alone (#5038)

The outdoor region bundles and object meshes are written straight to
.json.gz with no raw .json beside them. These tests hold the contract
around that: the .gz bytes are the ones the pack derivation makes from
the raw file (so no pack member changes), the sidecar retirement keeps
them, the web manifest registers them, and every loose-tree reader takes
either form.

===========================================================================
*/
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { optimizeJsonAssets } from "../../build/jsonAssetCompression.mjs";
import { retireUnownedSidecars } from "../../build/precompressedSidecars.mjs";
import {
	publishedGzipJson,
	readPublishedJsonBytes,
	readPublishedJsonBytesSync
} from "../../build/shared/compressionUtils.mjs";
import { sha256Hex } from "../../build/shared/hash.mjs";
import { openJsonMemberGzip } from "../../build/shared/jsonMemberGzip.mjs";
import { readJson } from "../../build/server/projectionFiles.mjs";
import {
	OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH,
	OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH
} from "../../build/world/constants.mjs";
import { publishedFile, retireRawJson, writeGzipPrimaryJson } from "../../build/world/io.mjs";
import { isRegisterableAssetFile, publicAssetRoot } from "../../build/webManifest.mjs";
import { readPublishedAssetBytesSync } from "../../lib/publishedAsset.mjs";

const DOCUMENT = { format: "fixture", rows: [ { id: 1, path: "/assets/world/a.png" }, { id: 2, path: "/assets/b" } ] };

/*
================
scratchPublicRoot
================
*/
async function scratchPublicRoot( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-gzip-primary-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return root;
}

/*
================
writePublic
================
*/
async function writePublic( root, publicPath, bytes ) {
	const file = path.join( root, ...publicPath.slice( 1 ).split( "/" ) );
	await mkdir( path.dirname( file ), { recursive: true } );
	await writeFile( file, bytes );
	return file;
}

test("a builder's .json.gz is byte for byte the member the packer derives", async ( t ) => {
	const root = await scratchPublicRoot( t );
	const assetsRoot = path.join( root, "assets" );
	const file = await writePublic( root, "/assets/world/sample.json", JSON.stringify( DOCUMENT ) );
	await optimizeJsonAssets( {
		root: assetsRoot,
		publicRoot: root,
		force: true
	} );
	// The JSON pass writes no sidecar any more; the builder's published
	// gzip equals the member the packer derives from the same raw bytes.
	assert.equal( existsSync( `${file}.gz` ), false );
	const raw = await readFile( file );
	const derivation = openJsonMemberGzip( { cacheRoot: path.join( root, "derivation-cache" ) } );
	assert.deepEqual( await derivation.derive( raw, sha256Hex( raw ) ), publishedGzipJson( raw ) );
});

test("publishedFile names the .gz under a gzip-primary root and the raw file elsewhere", () => {
	const root = path.join( os.tmpdir(), "public" );
	const region = `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-60a8.json`;
	const mesh = `${OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH}/${"a".repeat( 64 )}.json`;
	assert.ok( publishedFile( region, root ).endsWith( "region-60a8.json.gz" ) );
	assert.ok( publishedFile( mesh, root ).endsWith( `${"a".repeat( 64 )}.json.gz` ) );
	assert.ok( publishedFile( "/assets/world/outdoor/world-regions.json", root ).endsWith( "world-regions.json" ) );
	// The dungeon and area region bundles (#5065); their indexes stay raw.
	assert.ok( publishedFile( "/assets/world/dungeon/regions/0x8001.json", root ).endsWith( "0x8001.json.gz" ) );
	assert.ok( publishedFile( "/assets/world/china/region-62a8.json", root ).endsWith( "region-62a8.json.gz" ) );
	assert.ok( publishedFile( "/assets/world/dungeon/dungeon-resources.json", root ).endsWith( "resources.json" ) );
	assert.ok( publishedFile( "/assets/world/china/world-regions-62a8.json", root ).endsWith( "62a8.json" ) );
	// Only JSON is gzip-primary: an image beside the meshes keeps its name.
	assert.ok( publishedFile( `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/x.png`, root ).endsWith( "x.png" ) );
});

test("sidecar retirement keeps gzip-primary files and still retires orphans elsewhere", async ( t ) => {
	const root = await scratchPublicRoot( t );
	const gz = gzipSync( Buffer.from( JSON.stringify( DOCUMENT ) ) );
	const region = await writePublic( root, `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-60a8.json.gz`, gz );
	const mesh = await writePublic(
		root,
		`${OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH}/${"b".repeat( 64 )}.json.gz`,
		gz
	);
	const dungeon = await writePublic( root, "/assets/world/dungeon/regions/0x8001.json.gz", gz );
	const area = await writePublic( root, "/assets/world/constantinople/region-694e.json.gz", gz );
	const orphan = await writePublic( root, "/assets/world/dungeon/dungeon-resources.json.gz", gz );
	const report = await retireUnownedSidecars( { publicRoot: root } );
	assert.deepEqual( report.retired.map( ( entry ) => entry.file ), [ orphan ] );
	assert.ok( existsSync( region ) && existsSync( mesh ) && existsSync( dungeon ) && existsSync( area ) );
});

test("retireRawJson removes the raw copy beside a .gz and tolerates its absence", async ( t ) => {
	const root = await scratchPublicRoot( t );
	const raw = await writePublic( root, `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-60a8.json`, "{}" );
	await retireRawJson( `${raw}.gz` );
	assert.equal( existsSync( raw ), false );
	await retireRawJson( `${raw}.gz` );
});

test("loose-tree readers take the raw file, else its .json.gz, else ENOENT", async ( t ) => {
	const root = await scratchPublicRoot( t );
	const text = JSON.stringify( DOCUMENT );
	const gzOnly = `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-60a8.json`;
	const gzFile = await writePublic( root, `${gzOnly}.gz`, publishedGzipJson( Buffer.from( text ) ) );
	const rawOnly = "/assets/world/outdoor/world-regions.json";
	const rawFile = await writePublic( root, rawOnly, text );
	const rawFromGz = gzFile.slice( 0, -".gz".length );

	assert.equal( (await readPublishedJsonBytes( rawFromGz )).toString( "utf8" ), text );
	assert.equal( readPublishedJsonBytesSync( rawFromGz ).toString( "utf8" ), text );
	assert.equal( (await readPublishedJsonBytes( rawFile )).toString( "utf8" ), text );
	assert.deepEqual( await readJson( rawFromGz ), DOCUMENT );
	assert.equal( readPublishedAssetBytesSync( gzOnly, root ).toString( "utf8" ), text );
	assert.equal( readPublishedAssetBytesSync( rawOnly, root ).toString( "utf8" ), text );

	const missing = path.join( root, "assets", "world", "absent.json" );
	await assert.rejects( readPublishedJsonBytes( missing ), ( error ) => error.code === "ENOENT" );
	assert.throws( () => readPublishedJsonBytesSync( missing ), ( error ) => error.code === "ENOENT" );
});

test("writeGzipPrimaryJson publishes the derivation's bytes, drops the raw copy and keeps an unchanged file", async ( t ) => {
	const root = await scratchPublicRoot( t );
	const raw = await writePublic( root, "/assets/world/china/region-62a8.json", JSON.stringify( DOCUMENT ) );
	const gzip = await writeGzipPrimaryJson( raw, DOCUMENT );
	assert.equal( gzip, `${raw}.gz` );
	assert.equal( existsSync( raw ), false );
	assert.deepEqual( await readFile( gzip ), publishedGzipJson( Buffer.from( JSON.stringify( DOCUMENT ), "utf8" ) ) );
	const before = (await stat( gzip )).mtimeMs;
	await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
	await writeGzipPrimaryJson( raw, DOCUMENT );
	assert.equal( (await stat( gzip )).mtimeMs, before );
});

test("the web manifest registers a gzip-only file as an asset and still leaves sidecars out", () => {
	const file = ( publicPath ) => path.join( publicAssetRoot, ...publicPath.split( "/" ) );
	// The asset itself: no raw .json exists to carry its size and sha256.
	assert.equal(
		isRegisterableAssetFile( file( `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-60a8.json.gz` ) ),
		true
	);
	assert.equal(
		isRegisterableAssetFile( file( `${OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH}/00ab.json.gz` ) ),
		true
	);
	// The dungeon and area bundles are gzip-only by the same rule (#5065).
	assert.equal( isRegisterableAssetFile( file( "/assets/world/dungeon/regions/0x8005.json.gz" ) ), true );
	assert.equal( isRegisterableAssetFile( file( "/assets/world/constantinople/region-694e.json.gz" ) ), true );
	// Derived bytes beside a raw file that is registered itself.
	assert.equal( isRegisterableAssetFile( file( "/assets/world/outdoor/world-regions.json.gz" ) ), false );
	assert.equal( isRegisterableAssetFile( file( "/assets/world/outdoor/world-regions.json" ) ), true );
	assert.equal( isRegisterableAssetFile( file( "/assets/manifest.json" ) ), false );
});
