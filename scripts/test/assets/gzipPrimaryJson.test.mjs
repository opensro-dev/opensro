/*
===========================================================================

gzipPrimaryJson.test.mjs - JSON published as .json.gz alone (#5038)

The outdoor region bundles and object meshes are written straight to
.json.gz with no raw .json beside them. These tests hold the contract
around that: the .gz bytes are the ones the sidecar pass would have made
(so no pack member changes), the sidecar retirement keeps them, and every
loose-tree reader takes either form.

===========================================================================
*/
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import { readJson } from "../../build/server/projectionFiles.mjs";
import {
	OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH,
	OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH
} from "../../build/world/constants.mjs";
import { publishedFile, retireRawJson } from "../../build/world/io.mjs";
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

test("a builder's .json.gz is byte for byte the sidecar the JSON pass makes", async ( t ) => {
	const root = await scratchPublicRoot( t );
	const assetsRoot = path.join( root, "assets" );
	const file = await writePublic( root, "/assets/world/sample.json", JSON.stringify( DOCUMENT ) );
	await optimizeJsonAssets( {
		root: assetsRoot,
		publicRoot: root,
		encodings: [ "gzip" ],
		compressMinBytes: 0,
		force: true
	} );
	assert.deepEqual(
		await readFile( `${file}.gz` ),
		publishedGzipJson( Buffer.from( JSON.stringify( DOCUMENT ), "utf8" ) )
	);
});

test("publishedFile names the .gz under a gzip-primary root and the raw file elsewhere", () => {
	const root = path.join( os.tmpdir(), "public" );
	const region = `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-60a8.json`;
	const mesh = `${OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH}/${"a".repeat( 64 )}.json`;
	assert.ok( publishedFile( region, root ).endsWith( "region-60a8.json.gz" ) );
	assert.ok( publishedFile( mesh, root ).endsWith( `${"a".repeat( 64 )}.json.gz` ) );
	assert.ok( publishedFile( "/assets/world/outdoor/world-regions.json", root ).endsWith( "world-regions.json" ) );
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
	const orphan = await writePublic( root, "/assets/world/dungeon/regions/0x8001.json.gz", gz );
	const report = await retireUnownedSidecars( { publicRoot: root } );
	assert.deepEqual( report.retired.map( ( entry ) => entry.file ), [ orphan ] );
	assert.ok( existsSync( region ) && existsSync( mesh ) );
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
