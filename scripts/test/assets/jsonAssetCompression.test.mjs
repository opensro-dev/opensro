import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as zlib from "node:zlib";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";

import { ASSET_PACK_MAGIC, buildAssetPacks, listPublicAssetFiles } from "../../build/assetPacks.mjs";
import { minifyJsonBytes, optimizeJsonAssets } from "../../build/jsonAssetCompression.mjs";
import { publishedGzipJson } from "../../build/shared/compressionUtils.mjs";
import { sha256Hex } from "../../build/shared/hash.mjs";
import { openJsonMemberGzip } from "../../build/shared/jsonMemberGzip.mjs";
import { decodeStoredMember, parsePackHeader, storedMemberBytes } from "../../build/shared/packFormat.mjs";
import { buildUiImagePreloadManifest } from "../../build/uiImagePreload.mjs";

const gunzipAsync = promisify( zlib.gunzip );

test("minifyJsonBytes removes only whitespace outside JSON strings", () => {
	const source = Buffer.from(
		`{
      "message": " keep spaces and \\"quotes\\" inside ",
      "items": [
        { "id": 1, "name": "one" },
        { "id": 2, "name": "two" }
      ]
    }`,
		"utf8"
	);

	const minified = minifyJsonBytes( source ).toString( "utf8" );

	assert.equal(
		minified,
		`{"message":" keep spaces and \\"quotes\\" inside ","items":[{"id":1,"name":"one"},{"id":2,"name":"two"}]}`
	);
	assert.deepEqual( JSON.parse( minified ), JSON.parse( source.toString( "utf8" ) ) );
});

test("optimizeJsonAssets minifies JSON in place and writes no sidecar", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-json-compression-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const assetRoot = path.join( tempRoot, "assets" );
	await mkdir( path.join( assetRoot, "world" ), { recursive: true } );
	const jsonPath = path.join( assetRoot, "world", "region-test.json" );
	await writeFile(
		jsonPath,
		`${
			JSON.stringify(
				{
					format: "fixture",
					records: [
						{ id: 1, path: "/assets/world/example/texture-a.png" },
						{ id: 2, path: "/assets/world/example/texture-a.png" }
					]
				},
				null,
				2
			)
		}\n`,
		"utf8"
	);

	const summary = await optimizeJsonAssets( {
		root: assetRoot,
		publicRoot: assetRoot,
		force: true
	} );

	const minified = await readFile( jsonPath );
	assert.equal( minified.toString( "utf8" ), JSON.stringify( JSON.parse( minified.toString( "utf8" ) ) ) );
	assert.equal( summary.jsonFiles, 1 );
	assert.equal( summary.minifiedFiles, 1 );
	assert.equal( summary.files[0].path, "world/region-test.json" );
	// The retired form: no .json.gz (or .br/.zst) beside the raw file; the
	// pack member is derived at pack time instead.
	for ( const suffix of [ ".gz", ".br", ".zst" ] ) {
		await assert.rejects(
			stat( `${jsonPath}${suffix}` ),
			( error ) => error instanceof Error && "code" in error && error.code === "ENOENT"
		);
	}
});

test("optimizeJsonAssets can exclude generated pack-owned JSON manifests", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-json-compression-exclude-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const assetRoot = path.join( tempRoot, "assets" );
	const vatPath = path.join( assetRoot, "char", "vat", "europe", "example.vat.json" );
	const normalPath = path.join( assetRoot, "world", "region-test.json" );
	await mkdir( path.dirname( vatPath ), { recursive: true } );
	await mkdir( path.dirname( normalPath ), { recursive: true } );
	await writeFile( vatPath, '{ "format": "sro-avatar-vat" }\n', "utf8" );
	await writeFile( normalPath, '{ "format": "region" }\n', "utf8" );

	const summary = await optimizeJsonAssets( {
		root: assetRoot,
		publicRoot: assetRoot,
		force: true,
		exclude: [ /[/\\]char[/\\]vat[/\\].*\.vat\.json$/i ]
	} );

	assert.equal( summary.jsonFiles, 1 );
	assert.equal( summary.files[0].path, "world/region-test.json" );
	assert.equal( await readFile( vatPath, "utf8" ), '{ "format": "sro-avatar-vat" }\n' );
});

test("buildAssetPacks derives identical pack bytes with or without loose JSON sidecars", async ( t ) => {
	// The pack byte-identity guarantee of the sidecar retirement (#5005):
	// the same raw JSON yields the same members and pack bytes whether the
	// retired loose .json.gz is present or not, because the member is
	// derived from the raw file, never read from the loose copy.
	const bigJson = Buffer.from(
		JSON.stringify( {
			format: "fixture",
			records: Array.from( { length: 64 }, ( _, id ) => ({ id, path: "/assets/world/example/texture.png" }) )
		} ),
		"utf8"
	);
	const regionJson = Buffer.from( JSON.stringify( { format: "region-fixture", cells: [ 1, 2, 3 ] } ), "utf8" );

	const build = async ( withSidecar ) => {
		const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-pack-invariance-" ) );
		t.after( () => rm( tempRoot, { recursive: true, force: true } ) );
		const publicRoot = path.join( tempRoot, "public" );
		const dataRoot = path.join( publicRoot, "assets", "data" );
		const regionRoot = path.join( publicRoot, "assets", "world", "dungeon", "regions" );
		await mkdir( dataRoot, { recursive: true } );
		await mkdir( regionRoot, { recursive: true } );
		await writeFile( path.join( dataRoot, "big.json" ), bigJson );
		if ( withSidecar ) await writeFile( path.join( dataRoot, "big.json.gz" ), publishedGzipJson( bigJson ) );
		await writeFile( path.join( dataRoot, "tiny.json" ), Buffer.from( '{"a":1}', "utf8" ) );
		await writeFile( path.join( regionRoot, "0x8001.json.gz" ), publishedGzipJson( regionJson ) );

		const result = await buildAssetPacks( {
			publicRoot,
			outputRoot: path.join( publicRoot, "assets", "packs" ),
			hashCachePath: path.join( tempRoot, "file-hash-cache.json" ),
			jsonMemberCacheRoot: path.join( tempRoot, "json-member-cache" ),
			targetBytes: 50 * 1024 * 1024,
			groups: [ {
				name: "game-data",
				load: "startup",
				files: [
					"/assets/data/big.json",
					"/assets/data/tiny.json",
					"/assets/world/dungeon/regions/0x8001.json.gz"
				]
			} ]
		} );
		const index = JSON.parse( await readFile( result.outputPath, "utf8" ) );
		const packHashes = [];
		for ( const pack of index.groups[0].packs ) {
			const bytes = await readFile( path.join( publicRoot, pack.path.replace( /^\/+/, "" ) ) );
			packHashes.push( { path: pack.path, sha256: sha256Hex( bytes ) } );
		}
		return {
			assets: index.assets.map( ( asset ) => ({
				path: asset.path,
				sha256: asset.sha256,
				length: asset.length,
				stored: asset.stored
			}) ),
			packHashes,
			index,
			publicRoot
		};
	};

	const withSidecar = await build( true );
	const withoutSidecar = await build( false );
	assert.deepEqual( withSidecar.assets, withoutSidecar.assets );
	assert.deepEqual( withSidecar.packHashes, withoutSidecar.packHashes );

	// The derived member decodes to the raw file; the sub-floor JSON and
	// the gzip-primary bundle keep their own forms.
	const byPath = new Map( withoutSidecar.index.assets.map( ( asset ) => [ asset.path, asset ] ) );
	assert.deepEqual( [ ...byPath.keys() ].sort(), [
		"/assets/data/big.json.gz",
		"/assets/data/tiny.json",
		"/assets/world/dungeon/regions/0x8001.json.gz"
	] );
	const packBytes = await readFile(
		path.join(
			withoutSidecar.publicRoot,
			byPath.get( "/assets/data/big.json.gz" ).packPath.replace( /^\/+/, "" )
		)
	);
	const { dataStart } = parsePackHeader( packBytes, byPath.get( "/assets/data/big.json.gz" ).packPath );
	const member = decodeStoredMember(
		storedMemberBytes(
			packBytes,
			dataStart,
			byPath.get( "/assets/data/big.json.gz" ),
			byPath.get( "/assets/data/big.json.gz" ).packPath
		),
		byPath.get( "/assets/data/big.json.gz" )
	);
	assert.deepEqual( await gunzipAsync( member ), bigJson );

	// The derivation itself is the published gzip of the raw bytes, so a
	// builder-written gzip-primary file and a derived member agree.
	const derivationRoot = await mkdtemp( path.join( os.tmpdir(), "sro-invariance-derivation-" ) );
	t.after( () => rm( derivationRoot, { recursive: true, force: true } ) );
	const derivation = openJsonMemberGzip( { cacheRoot: derivationRoot } );
	assert.deepEqual( await derivation.derive( bigJson, sha256Hex( bigJson ) ), publishedGzipJson( bigJson ) );
});

test("buildUiImagePreloadManifest indexes native interface images and interactive state siblings", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-ui-preload-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const imageRoot = path.join( tempRoot, "assets", "images", "Media_extracted", "interface", "outer" );
	await mkdir( imageRoot, { recursive: true } );
	await writeFile( path.join( imageRoot, "zoomout.png" ), "normal" );
	await writeFile( path.join( imageRoot, "zoomout_focus.png" ), "focus" );
	await writeFile( path.join( imageRoot, "zoomout_press.png" ), "press" );
	await writeFile( path.join( imageRoot, "server_window.png" ), "server-window" );
	await writeFile( path.join( imageRoot, "server_select.png" ), "server-select" );

	const targetPath = path.join( tempRoot, "assets", "ui", "preload-images.json" );
	const result = await buildUiImagePreloadManifest( { imageRoot, targetPath } );
	const manifest = JSON.parse( await readFile( targetPath, "utf8" ) );

	assert.equal( result.imageCount, 5 );
	assert.deepEqual(
		manifest.images.map( ( image ) => image.path ),
		[
			"/assets/images/Media_extracted/interface/outer/server_select.png",
			"/assets/images/Media_extracted/interface/outer/server_window.png",
			"/assets/images/Media_extracted/interface/outer/zoomout.png",
			"/assets/images/Media_extracted/interface/outer/zoomout_focus.png",
			"/assets/images/Media_extracted/interface/outer/zoomout_press.png"
		]
	);
	assert.equal(
		manifest.images.find( ( image ) => image.path.endsWith( "server_window.png" ) )?.reason,
		"native-interface"
	);
	assert.equal(
		manifest.images.find( ( image ) => image.path.endsWith( "zoomout_focus.png" ) )?.reason,
		"interactive-state"
	);
});

test("buildAssetPacks writes reusable 50 MiB-style binary packs with path offsets", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-asset-packs-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const publicRoot = path.join( tempRoot, "public" );
	const imageRoot = path.join( publicRoot, "assets", "images", "Media_extracted", "interface", "outer" );
	await mkdir( imageRoot, { recursive: true } );
	await writeFile( path.join( imageRoot, "button.png" ), "normal" );
	await writeFile( path.join( imageRoot, "button_focus.png" ), "focus" );
	await writeFile( path.join( imageRoot, "button_press.png" ), "press" );

	const result = await buildAssetPacks( {
		publicRoot,
		outputRoot: path.join( publicRoot, "assets", "packs" ),
		// Keep hash-cache writes inside the temp tree: without this the test pollutes
		// (and once truncated) the shared production cache at .state/file-hash-cache.json.
		hashCachePath: path.join( tempRoot, "file-hash-cache.json" ),
		targetBytes: 50 * 1024 * 1024,
		groups: [
			{
				name: "native-ui",
				load: "startup",
				files: [
					"/assets/images/Media_extracted/interface/outer/button.png",
					"/assets/images/Media_extracted/interface/outer/button_focus.png",
					"/assets/images/Media_extracted/interface/outer/button_press.png"
				]
			}
		]
	} );
	const index = JSON.parse( await readFile( result.outputPath, "utf8" ) );
	const packPublicPath = index.groups[0].packs[0].path;
	const packPath = path.join( publicRoot, packPublicPath.replace( /^\/+/, "" ) );
	const packBuffer = await readFile( packPath );

	assert.equal( packBuffer.subarray( 0, 8 ).toString( "ascii" ), ASSET_PACK_MAGIC );
	assert.equal( index.groups[0].load, "startup" );
	assert.equal( index.groups[0].targetBytes, 50 * 1024 * 1024 );
	assert.equal( index.assets.length, 3 );
	assert.match( packPublicPath, /^\/assets\/packs\/native-ui-001-[a-f0-9]{12}\.bin$/ );

	const { header, dataStart } = parsePackHeader( packBuffer, packPublicPath );
	const focusEntry = header.files.find( ( file ) => file.path.endsWith( "button_focus.png" ) );
	const focusBytes = decodeStoredMember(
		storedMemberBytes( packBuffer, dataStart, focusEntry, packPublicPath ),
		focusEntry
	);
	const focusManifestEntry = index.assets.find( ( asset ) => asset.path.endsWith( "button_focus.png" ) );

	assert.equal( focusEntry.mime, "image/png" );
	assert.equal( focusBytes.toString( "utf8" ), "focus" );
	assert.ok( focusManifestEntry );
	assert.equal( index.groups[0].packs[0].sha256, createHash( "sha256" ).update( packBuffer ).digest( "hex" ) );
	assert.equal( focusEntry.sha256, createHash( "sha256" ).update( focusBytes ).digest( "hex" ) );
	assert.equal( focusManifestEntry.sha256, focusEntry.sha256 );
	assert.equal( focusManifestEntry.offset, focusEntry.offset );
	assert.equal( focusManifestEntry.length, focusEntry.length );
});

test("listPublicAssetFiles collects image files and excludes native UI paths", async ( t ) => {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-public-assets-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );

	const publicRoot = path.join( tempRoot, "public" );
	await mkdir( path.join( publicRoot, "assets", "images", "Media_extracted", "interface", "outer" ), {
		recursive: true
	} );
	await mkdir( path.join( publicRoot, "assets", "world", "constantinople", "terrain-lightmaps" ), {
		recursive: true
	} );
	await mkdir( path.join( publicRoot, "assets", "packs" ), { recursive: true } );
	await writeFile(
		path.join( publicRoot, "assets", "images", "Media_extracted", "interface", "outer", "server_window.png" ),
		"ui"
	);
	await writeFile(
		path.join( publicRoot, "assets", "world", "constantinople", "terrain-lightmaps", "104-77.dds" ),
		"dds"
	);
	await writeFile( path.join( publicRoot, "assets", "world", "constantinople", "region-694e.json" ), "{}" );
	await writeFile( path.join( publicRoot, "assets", "packs", "manifest.json" ), "{}" );

	const files = await listPublicAssetFiles( {
		publicRoot,
		roots: [ "/assets" ],
		extensions: [ ".png", ".dds", ".json" ],
		exclude: [ "/assets/images/Media_extracted/interface/outer/server_window.png" ]
	} );

	assert.deepEqual( files, [
		"/assets/world/constantinople/region-694e.json",
		"/assets/world/constantinople/terrain-lightmaps/104-77.dds"
	] );
});
