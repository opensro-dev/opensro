import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { normalizePublicPath } from "../../build/shared/assetPaths.mjs";
import { runVatPipeline } from "../../build/char/vatPipeline.mjs";

test("a missing manifest rejects unless the caller passes missingResult", async () => {
	const { runVatPipeline } = await import( "../../build/char/vatPipeline.mjs" );
	const missingPath = path.join( os.tmpdir(), "sro-vat-absent-manifest.json" );
	await assert.rejects(
		() =>
			runVatPipeline( {
				manifestPath: missingPath,
				getModels: () => [],
				updateManifest: async () => {}
			} ),
		/VAT manifest is missing/
	);
	const tolerated = await runVatPipeline( {
		manifestPath: missingPath,
		missingResult: { built: 0, tolerated: true },
		getModels: () => [],
		updateManifest: async () => {}
	} );
	assert.deepEqual( tolerated, { built: 0, tolerated: true } );
});

test("VAT pipeline shares bakes, reuses fresh artifacts, and retires only orphan outputs", async ( t ) => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-vat-pipeline-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );

	const publicRoot = path.join( root, "public" );
	const manifestPath = path.join( publicRoot, "assets", "npc", "manifest.json" );
	const glbPublicPath = "/assets/npc/res/mob/wolf.glb";
	const publicPathToDisk = ( publicPath ) =>
		path.join( publicRoot, ...normalizePublicPath( publicPath ).slice( 1 ).split( "/" ) );
	await mkdir( path.dirname( publicPathToDisk( glbPublicPath ) ), { recursive: true } );
	await writeFile( publicPathToDisk( glbPublicPath ), "fixture glb" );
	await writeFile(
		manifestPath,
		JSON.stringify( {
			models: {
				WOLF: { codename: "WOLF", glb: glbPublicPath, clips: [ "stand" ] },
				WOLF_CLON: { codename: "WOLF_CLON", glb: glbPublicPath, clips: [ "stand" ] }
			}
		} )
	);
	const vatRoot = path.join( path.dirname( manifestPath ), "vat" );
	await mkdir( vatRoot, { recursive: true } );
	const orphanPath = path.join( vatRoot, "orphan.vat.bin" );
	await writeFile( orphanPath, "orphan" );

	const settings = {
		format: "fixture-vat",
		version: 1,
		compilerVersion: "fixture-compiler",
		clipRoles: [ "stand" ],
		materialMode: "fixture"
	};
	let bakeCalls = 0;
	const options = {
		manifestPath,
		missingResult: { built: 0 },
		settings,
		logTag: "vat-test",
		getModels: ( manifest ) => Object.values( manifest.models ),
		classifyModel: ( model ) => (model.glb ? "include" : "ignore"),
		vatPublicPathsForGlb: () => ({
			manifest: "/assets/npc/vat/wolf.vat.json",
			bin: "/assets/npc/vat/wolf.vat.bin"
		}),
		publicPathToDisk,
		bakeVatFromGlb: async ( { glbPublicPath: source, glbSha256 } ) => {
			bakeCalls += 1;
			return {
				data: new Uint16Array( [ 1, 2, 3, 4 ] ),
				componentType: "float16",
				f16MaxAbsError: 0,
				manifestCore: {
					format: settings.format,
					version: settings.version,
					compilerVersion: settings.compilerVersion,
					source: { glb: source, sha256: glbSha256 },
					settings: { materialMode: settings.materialMode },
					texture: { frameCount: 1 },
					clips: { stand: { frameCount: 1 } }
				}
			};
		},
		isExistingVatFresh: ( manifest, binPath, { glbSha256 } ) =>
			manifest?.source?.sha256 === glbSha256 && fs.existsSync( binPath ),
		createVatPrecisionCensus: () => ({ baked: 0 }),
		reportVatPrecision: () => {},
		recordVatPrecision: ( census ) => {
			census.baked += 1;
		},
		createVatReference: ( vatManifest, vatPublic ) => ({
			manifest: vatPublic.manifest,
			bin: vatPublic.bin,
			bytes: vatManifest.bin.byteLength,
			frames: vatManifest.texture.frameCount
		}),
		updateManifest: ( manifest ) => {
			manifest.vat = settings;
		},
		shareByGlb: true,
		skipMissingGlb: true,
		cleanupRoot: vatRoot
	};

	const first = await runVatPipeline( options );
	assert.deepEqual(
		{ built: first.built, reused: first.reused, shared: first.shared, failed: first.failed },
		{ built: 1, reused: 0, shared: 1, failed: 0 }
	);
	assert.equal( first.precision.baked, 1 );
	assert.equal( first.assetCount, 2 );
	assert.equal( bakeCalls, 1 );
	assert.equal( fs.existsSync( orphanPath ), false );

	const published = JSON.parse( await readFile( manifestPath, "utf8" ) );
	assert.deepEqual( published.models.WOLF.vat, published.models.WOLF_CLON.vat );
	assert.equal(
		(await readFile( publicPathToDisk( published.models.WOLF.vat.bin ) )).byteLength,
		8
	);

	const second = await runVatPipeline( options );
	assert.deepEqual(
		{ built: second.built, reused: second.reused, shared: second.shared, failed: second.failed },
		{ built: 0, reused: 1, shared: 1, failed: 0 }
	);
	assert.equal( bakeCalls, 1 );

	options.settingsForModel = ( model, baseSettings ) => ({
		...baseSettings,
		clipRoles: model.codename.endsWith( "_CLON" ) ? [ "walk" ] : [ "stand" ]
	});
	await assert.rejects(
		() => runVatPipeline( options ),
		/shared GLB requested incompatible VAT settings/
	);
});

test("identical bakes from different GLBs publish once and link the copies (#5626)", async ( t ) => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-vat-dedupe-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );

	const publicRoot = path.join( root, "public" );
	const manifestPath = path.join( publicRoot, "assets", "npc", "manifest.json" );
	const glbA = "/assets/npc/res/mob/cursefire.glb";
	const glbB = "/assets/npc/res/mob/cursefireblood.glb";
	const publicPathToDisk = ( publicPath ) =>
		path.join( publicRoot, ...normalizePublicPath( publicPath ).slice( 1 ).split( "/" ) );
	for ( const glb of [ glbA, glbB ] ) {
		await mkdir( path.dirname( publicPathToDisk( glb ) ), { recursive: true } );
		await writeFile( publicPathToDisk( glb ), `fixture glb ${glb}` );
	}
	await mkdir( path.dirname( manifestPath ), { recursive: true } );
	await writeFile(
		manifestPath,
		JSON.stringify( {
			models: {
				CURSEFIRE: { codename: "CURSEFIRE", glb: glbA, clips: [ "stand" ] },
				CURSEFIREBLOOD: { codename: "CURSEFIREBLOOD", glb: glbB, clips: [ "stand" ] }
			}
		} )
	);

	const settings = {
		format: "fixture-vat",
		version: 1,
		compilerVersion: "fixture-compiler",
		clipRoles: [ "stand" ],
		materialMode: "fixture"
	};
	// Both monsters share a skeleton and clips, so their bakes are the
	// same bytes; a per-GLB override stands in for one monster changing.
	let bakeOverride = null;
	let bakeCalls = 0;
	const options = {
		manifestPath,
		settings,
		logTag: "vat-test",
		getModels: ( manifest ) => Object.values( manifest.models ),
		classifyModel: ( model ) => (model.glb ? "include" : "ignore"),
		vatPublicPathsForGlb: ( glbPublicPath ) => {
			const rel = normalizePublicPath( glbPublicPath ).replace( /^\/assets\/npc\/res\//, "" )
				.replace( /\.glb$/i, "" );
			return {
				manifest: `/assets/npc/vat/${rel}.vat.json`,
				bin: `/assets/npc/vat/${rel}.vat.bin`
			};
		},
		publicPathToDisk,
		bakeVatFromGlb: async ( { glbPublicPath: source, glbSha256 } ) => {
			bakeCalls += 1;
			return {
				data: bakeOverride?.( source ) ?? new Uint16Array( [ 1, 2, 3, 4 ] ),
				componentType: "float16",
				f16MaxAbsError: 0,
				manifestCore: {
					format: settings.format,
					version: settings.version,
					compilerVersion: settings.compilerVersion,
					source: { glb: source, sha256: glbSha256 },
					settings: { materialMode: settings.materialMode },
					texture: { frameCount: 1 },
					clips: { stand: { frameCount: 1 } }
				}
			};
		},
		isExistingVatFresh: ( manifest, binPath, { glbSha256 } ) =>
			manifest?.source?.sha256 === glbSha256 && fs.existsSync( binPath ),
		createVatPrecisionCensus: () => ({ baked: 0 }),
		reportVatPrecision: () => {},
		recordVatPrecision: ( census ) => {
			census.baked += 1;
		},
		createVatReference: ( vatManifest, vatPublic ) => ({
			manifest: vatPublic.manifest,
			bin: vatPublic.bin,
			bytes: vatManifest.bin.byteLength,
			frames: vatManifest.texture.frameCount
		}),
		updateManifest: ( manifest ) => {
			manifest.vat = settings;
		},
		shareByGlb: true,
		skipMissingGlb: true
	};

	const first = await runVatPipeline( options );
	assert.equal( first.built, 2 );
	assert.equal( first.linked, 1 );
	assert.equal( bakeCalls, 2 );

	const published = JSON.parse( await readFile( manifestPath, "utf8" ) );
	const binA = publicPathToDisk( published.models.CURSEFIRE.vat.bin );
	const binB = publicPathToDisk( published.models.CURSEFIREBLOOD.vat.bin );
	assert.notEqual( binA, binB );
	// One file on disk, two names: the copies are hard links.
	assert.equal( fs.statSync( binA ).ino, fs.statSync( binB ).ino );
	assert.ok( fs.statSync( binA ).nlink >= 2 );

	// One monster's GLB changes: it rebakes alone, and the rename publish
	// must not write through the link into its former twin.
	await writeFile( publicPathToDisk( glbA ), "fixture glb cursefire v2" );
	bakeOverride = ( source ) => (source === glbA ? new Uint16Array( [ 7, 7, 7, 7 ] ) : null);
	const second = await runVatPipeline( options );
	assert.equal( second.reused, 1 );
	assert.deepEqual( [ ...(await readFile( binA )) ], [ 7, 0, 7, 0, 7, 0, 7, 0 ] );
	assert.deepEqual( [ ...(await readFile( binB )) ], [ 1, 0, 2, 0, 3, 0, 4, 0 ] );
	assert.notEqual( fs.statSync( binA ).ino, fs.statSync( binB ).ino );
});
