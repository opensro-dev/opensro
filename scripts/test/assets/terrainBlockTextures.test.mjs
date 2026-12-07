/*
===========================================================================

terrainBlockTextures.test.mjs - the shared block-texture publisher on fixtures

Synthetic DDJ/DDS sources (the nativeCharacterTextures fixture shape) prove
the probe's admission rules, the lightmap publisher's compatibility contract,
the tile publisher's container rule, the cached-bundle migration an
incremental build runs, and the encode cache's validation. The whole suite
runs inside its own generated root (SRO_GENERATED_ROOT before any module
loads), so fixtures never touch the real cache or published tree.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const generatedRoot = await mkdtemp( path.join( os.tmpdir(), "sro-block-generated-" ) );
process.env.SRO_GENERATED_ROOT = generatedRoot;

const {
	authoredBlockContainer,
	blockTextureCachePath,
	probeBlockDdsPayload,
	probeBlockTextureBytes,
	publishBlockTextureFile,
	writeAuthoredBlockContainer
} = await import( "../../build/world/assets/blockTextures.mjs" );
const { publishTerrainLightmap, terrainLightmapPublicPath } = await import(
	"../../build/world/assets/copyTerrainLightmaps.mjs"
);
const {
	copyReferencedTerrainTileImages,
	migrateCachedTerrainTileReferences,
	resolveReferencedTerrainTiles,
	terrainTileReferencesCurrent,
	terrainTileTexturePublicPath
} = await import( "../../build/world/assets/copyTerrainTileImages.mjs" );
const { publicRoot } = await import( "../../build/world/paths.mjs" );
const { exists } = await import( "../../build/world/io.mjs" );
const { publicPathToFile } = await import( "../../build/shared/assetPaths.mjs" );
const { sha256Hex } = await import( "../../build/shared/hash.mjs" );
const { outdoorRegionBundleFile, refreshCachedTerrainTileBundle } = await import(
	"../../build/world/buildOutdoorWorldRegionResources.mjs"
);
const { installGameTree } = await import( "../world/gameFiles.mjs" );
const { EXTRACTED_LAYOUT } = await import( "../../lib/gameTree.mjs" );

test.after( () => rm( generatedRoot, { recursive: true, force: true } ) );

/*
================
staleTilePngPublicPath

The public path a pre-flip build published a tile under: the .texture
path with the retired suffix. Cached-bundle fixtures start there.
================
*/
function staleTilePngPublicPath( ddjFileName ) {
	return terrainTileTexturePublicPath( ddjFileName ).replace( /\.texture$/, ".png" );
}

const DXT1 = 0x31545844;
const DDJ_HEADER = 20;
const DDS_HEADER = 128;

/*
================
fixtureDds

One 4x4 DXT1 block with distinguishable payload bytes; the header offsets
match both source shapes the pipeline reads (DDJ-wrapped DDJ files and the
bare DDS embedded in MAPT sectors).
================
*/
function fixtureDds( { width = 4, height = 4, fourcc = DXT1, levels = 1, fill = 0x39 } = {} ) {
	// Whole 4x4 blocks per level: a 5x5 surface holds 2x2 of them.
	const blockBytes = (fourcc === DXT1 ? 8 : 16) * Math.ceil( width / 4 ) * Math.ceil( height / 4 ) * levels;
	const dds = Buffer.alloc( DDS_HEADER + blockBytes, 0 );
	dds.write( "DDS ", 0, "ascii" );
	dds.writeUInt32LE( 124, 4 );
	dds.writeUInt32LE( height, 12 );
	dds.writeUInt32LE( width, 16 );
	dds.writeUInt32LE( levels, 28 );
	dds.writeUInt32LE( 32, 76 );
	dds.writeUInt32LE( 4, 80 );
	dds.writeUInt32LE( fourcc, 84 );
	dds.fill( fill, DDS_HEADER );
	return dds;
}

/*
================
fixtureDdj
================
*/
function fixtureDdj( options = {} ) {
	const dds = fixtureDds( options );
	const ddj = Buffer.alloc( DDJ_HEADER + dds.byteLength, 0 );
	ddj.write( "JMXVDDJ 1000", 0, "ascii" );
	dds.copy( ddj, DDJ_HEADER );
	return ddj;
}

test("the probe admits power-of-two DXT DDJs and bare DDS payloads, nothing else", () => {
	assert.equal( probeBlockTextureBytes( fixtureDdj() ), "dxt1" );
	// A second probe of the same bytes answers with the same verdict.
	assert.equal( probeBlockTextureBytes( fixtureDdj() ), "dxt1" );
	assert.equal( probeBlockTextureBytes( fixtureDds() ), "dxt1" );
	assert.equal( probeBlockTextureBytes( fixtureDds( { width: 5, height: 4 } ) ), null );
	// No bytes at all (the old probe's missing file) admits nothing.
	assert.equal( probeBlockTextureBytes( Buffer.alloc( 0 ) ), null );
	assert.equal( probeBlockDdsPayload( fixtureDds() ), "dxt1" );
	assert.equal( probeBlockDdsPayload( fixtureDds( { width: 5, height: 5 } ) ), null );
	assert.equal( probeBlockDdsPayload( fixtureDds( { width: 16384 } ) ), null );
	assert.equal( probeBlockDdsPayload( fixtureDds( { height: 16384 } ) ), null );
	assert.equal( probeBlockDdsPayload( Buffer.from( "JMXVDDJ 1000 short" ) ), null );
});

test("the python lane keeps the authored base block and serves repeats from the cache", async () => {
	const dir = await mkdtemp( path.join( os.tmpdir(), "sro-block-publish-" ) );
	let restoreTree;
	try {
		await mkdir( path.join( dir, "Map_extracted", "tile2d" ), { recursive: true } );
		await writeFile( path.join( dir, "Map_extracted", "tile2d", "tile.ddj" ), fixtureDdj() );
		// The publisher reads the game tree: this fixture's extracted tree,
		// files laid as its only overlay.
		restoreTree = installGameTree( dir, EXTRACTED_LAYOUT );
		const first = path.join( dir, "out", "tile.texture" );
		await publishBlockTextureFile( "Map/tile2d/tile.ddj", first );
		const container = await readFile( first );
		assert.equal( container.readUInt32LE( 0 ), 0x3158544e );
		assert.equal( container.readUInt32LE( 4 ), 4 );
		assert.equal( container.readUInt32LE( 8 ), 4 );
		assert.equal( container.readUInt32LE( 12 ), DXT1 );
		// Authored blocks are copied verbatim behind the NTX header.
		assert.ok(
			container.subarray( 20, 28 ).equals(
				fixtureDdj().subarray( DDJ_HEADER + DDS_HEADER, DDJ_HEADER + DDS_HEADER + 8 )
			)
		);

		const second = path.join( dir, "out2", "tile.texture" );
		await publishBlockTextureFile( "Map/tile2d/tile.ddj", second );
		assert.ok( (await readFile( second )).equals( container ) );
	} finally {
		restoreTree?.();
		await rm( dir, { recursive: true, force: true } );
	}
});

test("terrain containers ship the authored levels only, verbatim", async () => {
	const dir = await mkdtemp( path.join( os.tmpdir(), "sro-block-authored-" ) );
	try {
		// Single-level source (the retail lightmap/tile shape): one level,
		// the authored blocks byte-for-byte, no generated suffix.
		const single = path.join( dir, "single.texture" );
		await writeAuthoredBlockContainer( fixtureDdj(), "single", single );
		const one = await readFile( single );
		assert.equal( one.readUInt32LE( 16 ), 1 );
		assert.equal( one.length, 20 + 8 );
		assert.ok( one.subarray( 20 ).equals( fixtureDdj().subarray( DDJ_HEADER + DDS_HEADER ) ) );

		// A multi-level source keeps exactly its authored count - retail
		// sampled the file's own levels, so the remap never adds or drops.
		const three = path.join( dir, "three.texture" );
		const authored = fixtureDdj( { levels: 3 } );
		await writeAuthoredBlockContainer( authored, "three", three );
		const multi = await readFile( three );
		assert.equal( multi.readUInt32LE( 16 ), 3 );
		// Level 0 verbatim; the extent is exactly three levels.
		assert.ok(
			multi.subarray( 20, 28 ).equals( authored.subarray( DDJ_HEADER + DDS_HEADER, DDJ_HEADER + DDS_HEADER + 8 ) )
		);
		assert.equal( multi.length, 20 + 8 + 8 + 8 );

		// A lying header (count 5 on a 4x4 surface) clamps to the chain the
		// dimensions describe; a truncated payload fails loudly.
		const liar = fixtureDdj( { levels: 5 } );
		const clamped = path.join( dir, "clamped.texture" );
		await writeAuthoredBlockContainer( liar, "clamped", clamped );
		assert.equal( (await readFile( clamped )).readUInt32LE( 16 ), 3 );

		const truncated = fixtureDdj();
		truncated.fill( 0, DDJ_HEADER + DDS_HEADER + 4 );
		await assert.rejects(
			() =>
				writeAuthoredBlockContainer(
					truncated.subarray( 0, DDJ_HEADER + DDS_HEADER + 4 ),
					"short",
					path.join( dir, "bad.texture" )
				),
			/truncated authored level/
		);

		// Bare DDS payloads remap identically (the MAPT lightmap shape).
		const bare = path.join( dir, "bare.texture" );
		await writeAuthoredBlockContainer( fixtureDds(), "bare", bare );
		const bareContainer = await readFile( bare );
		assert.equal( bareContainer.readUInt32LE( 16 ), 1 );
		assert.ok( bareContainer.subarray( 20 ).equals( fixtureDds().subarray( DDS_HEADER ) ) );
	} finally {
		await rm( dir, { recursive: true, force: true } );
	}
});

test("tile records come from committed region records; a legacy ledger alone vouches for nothing", async () => {
	// The ledger-hit path the review named: tiles are trusted only from
	// a committed per-region record (outdoorRegionLedger.mjs). The old
	// single-file ledgers (v3-v8) are migration evidence for the builder,
	// never a tile source: a tree holding only one reads as empty here.
	const { readTerrainTileLedger } = await import( "../../build/world/buildOutdoorWorldRegionResources.mjs" );
	const { closeOutdoorActionStore, commitRegionRecord } = await import(
		"../../build/world/outdoorRegionLedger.mjs"
	);
	const recordsRoot = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-tiles-" ) );
	try {
		assert.equal( (await readTerrainTileLedger( recordsRoot )).size, 0, "no records, no tiles" );
		await commitRegionRecord( recordsRoot, {
			id: "27024",
			builderHash: "builder-a",
			inputDigest: "digest",
			signature: "1:2:3:4",
			sharedDigest: "shared",
			outputSha256: "0".repeat( 64 ),
			outputSize: 1,
			outputMtimeMs: 1,
			tiles: [ { ddjFileName: "x.ddj", sourcePath: "y", imagePublicPath: "/z.png" } ],
			references: [ "/z.png" ]
		} );
		const fresh = await readTerrainTileLedger( recordsRoot );
		assert.equal( fresh.size, 1, "a committed record's tiles are read" );
		assert.equal( fresh.get( "27024" )[0].imagePublicPath, "/z.png" );
	} finally {
		closeOutdoorActionStore( recordsRoot );
		await rm( recordsRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
	}
});

test("a region whose inputs changed since its build is stale; one whose inputs match is not", async () => {
	// 11-17: an import renumbered Baghdad's objects (.o2 and navmesh) after its
	// bundle was built; reuse kept the old bundle and the client failed with
	// "Missing navigation BSR 2631". The recorded input digest must notice.
	const { findStaleOutdoorRegions, outdoorRegionInputDigest } = await import(
		"../../build/world/buildOutdoorWorldRegionResources.mjs"
	);
	const {
		closeOutdoorActionStore,
		commitRegionRecord,
		commitSectorUsage,
		commitSharedRecord,
		outdoorBuilderHash,
		outdoorInputSetKey,
		outdoorRegionInputSignature,
		outdoorSharedScopeDigest,
		prepareRegionSharedContext,
		regionSharedDigest,
		writeOutdoorSetRecord
	} = await import( "../../build/world/outdoorRegionLedger.mjs" );
	const { contentDigestOfFileSet } = await import( "../../build/world/outdoorSharedStores.mjs" );
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-inputs-" ) );
	const recordsRoot = path.join( extracted, "records" );
	const fixturePublicRoot = path.join( extracted, "public" );
	let restoreTree;
	try {
		const mapRoot = path.join( extracted, "Map_extracted" );
		await mkdir( path.join( mapRoot, "87" ), { recursive: true } );
		await mkdir( path.join( extracted, "Data_extracted", "navmesh" ), { recursive: true } );
		const objectInfoPath = path.join( mapRoot, "object.ifo" );
		const catalogV1 = 'JMXVOBJI1000\n1\n7 0x1 "res/fixture.bsr"\n';
		const catalogV2 = 'JMXVOBJI1000\n1\n8 0x1 "res/fixture.bsr"\n';
		await writeFile( objectInfoPath, catalogV1 );
		await writeFile( path.join( mapRoot, "tile2d.ifo" ), "tiles" );
		const sector = {
			id: "0x575a",
			sectorX: 90,
			sectorY: 87,
			mapBasePath: "Map/87/90",
			navmeshPath: "Data/navmesh/nv_575a.nvm"
		};
		const sectorFile = ( ext ) => path.join( mapRoot, "87", `90${ext}` );
		for ( const ext of [ ".m", ".t", ".o2" ] ) await writeFile( sectorFile( ext ), "sector " + ext );
		const navmeshFile = path.join( extracted, "Data_extracted", "navmesh", "nv_575a.nvm" );
		await writeFile( navmeshFile, "navmesh ids 2600" );
		// The builder reads the game tree: this fixture's extracted tree,
		// files laid as its only overlay.
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		const builderHash = await outdoorBuilderHash();

		// The shared stores as their producers commit them: published
		// bytes plus the SQLite records naming those bytes' hashes.
		// The region identity below is the per-region subset identity
		// (prepareRegionSharedContext), never a world-global digest.
		const objectIndexPath = "/assets/world/outdoor/object-resources.json";
		const sharedRenderPath = "/assets/world/outdoor/shared-render-resources.json";
		const indexBytes = Buffer.from(
			JSON.stringify( {
				format: "sro-world-object-resource-index",
				version: 1,
				bsr: [],
				materialSets: [],
				meshFiles: []
			} ),
			"utf8"
		);
		for (
			const [publicPath, bytes] of [ [ objectIndexPath, indexBytes ], [ sharedRenderPath, Buffer.from( "{}" ) ] ]
		) {
			const file = publicPathToFile( publicPath, fixturePublicRoot );
			await mkdir( path.dirname( file ), { recursive: true } );
			await writeFile( file, bytes );
		}
		const fingerprint = async ( publicPath ) => {
			const file = publicPathToFile( publicPath, fixturePublicRoot );
			const info = await stat( file );
			return {
				path: publicPath,
				sha256: sha256Hex( await readFile( file ) ),
				size: info.size,
				mtimeMs: info.mtimeMs
			};
		};
		commitSharedRecord( recordsRoot, {
			kind: "object-index",
			builderHash,
			inputDigest: sha256Hex( Buffer.from(
				`${await contentDigestOfFileSet( [ "game:Map/object.ifo" ] )}\0${sha256Hex( Buffer.from( "[]" ) )}`,
				"utf8"
			) ),
			outputSha256: sha256Hex( indexBytes ),
			references: [ await fingerprint( objectIndexPath ) ]
		} );
		commitSharedRecord( recordsRoot, {
			kind: "render-assets",
			builderHash,
			inputDigest: await contentDigestOfFileSet( [] ),
			outputSha256: sha256Hex( Buffer.from( "{}" ) ),
			references: [ await fingerprint( sharedRenderPath ) ]
		} );
		// The sector places nothing: its usage row (keyed by the .o2
		// content hash, as the collector writes it) is empty.
		commitSectorUsage( recordsRoot, sector.id, {
			signature: `${builderHash}:${sha256Hex( await readFile( sectorFile( ".o2" ) ) )}`,
			ids: []
		} );

		const sharedContext = await prepareRegionSharedContext(
			recordsRoot,
			fixturePublicRoot,
			[ sector ],
			builderHash
		);
		const regionShared = regionSharedDigest( sharedContext, sector.id );
		assert.ok( regionShared, "the fixture sector has a shared dependency identity" );
		const built = await outdoorRegionInputDigest( sector, regionShared );
		const signature = await outdoorRegionInputSignature( sector );
		const bundlePath = outdoorRegionBundleFile( 0x575a, fixturePublicRoot );
		await mkdir( path.dirname( bundlePath ), { recursive: true } );
		await writeFile( bundlePath, "sector bundle" );
		const bundleInfo = await stat( bundlePath );
		await commitRegionRecord( recordsRoot, {
			id: sector.id,
			builderHash,
			inputDigest: built,
			signature,
			sharedDigest: regionShared,
			outputSha256: createHash( "sha256" ).update( "sector bundle" ).digest( "hex" ),
			outputSize: bundleInfo.size,
			outputMtimeMs: bundleInfo.mtimeMs,
			tiles: [],
			references: []
		} );
		const sharedScope = outdoorSharedScopeDigest( sharedContext, [ sector.id ] );
		await writeOutdoorSetRecord( recordsRoot, {
			builderHash,
			sharedDigest: sharedScope,
			setKey: outdoorInputSetKey( builderHash, sharedScope, new Map( [ [ sector.id, signature ] ] ) )
		} );
		const check = () =>
			findStaleOutdoorRegions( {
				sectors: [ sector ],
				jobs: 1,
				recordsRoot,
				publicRoot: fixturePublicRoot
			} );
		assert.deepEqual( await check(), [], "unchanged inputs are current" );

		await writeFile( navmeshFile, "navmesh ids 2631" );
		assert.deepEqual( await check(), [ sector.id ], "a renumbered navmesh makes the region stale" );
		await writeFile( navmeshFile, "navmesh ids 2600" );

		// A changed object catalog names no region: no region's
		// consumed subset includes the catalog itself. The shared-store
		// gate owns the catalog's freshness, and the production load
		// below refuses through it.
		await writeFile( objectInfoPath, catalogV2 );
		assert.deepEqual( await check(), [], "a changed object catalog names no region by itself" );

		// The production resource build loads the outdoor group through
		// the same gates the publisher applies.
		const { loadOutdoorWorldRegionResourceGroup, OUTDOOR_WORLD_AREA } = await import(
			"../../build/world/buildOutdoorWorldRegionResources.mjs"
		);
		const indexPath = path.join( extracted, "world-regions.json" );
		await writeFile(
			indexPath,
			JSON.stringify( {
				format: "sro-world-region-index",
				version: 2,
				area: OUTDOOR_WORLD_AREA,
				regionSize: 1920,
				seedRegionId: "0x0000",
				bundleLayout: "one-region-per-bundle",
				deliveryMode: "prebuilt",
				regions: [ {
					id: "0x575a",
					sectorX: 90,
					sectorY: 87,
					seedRegionId: "0x575a",
					bundlePublicPath: "/assets/world/outdoor/regions/region-575a.json"
				} ]
			} )
		);
		const load = () =>
			loadOutdoorWorldRegionResourceGroup( {
				indexPath,
				jobs: 1,
				sectors: [ sector ],
				recordsRoot,
				publicRoot: fixturePublicRoot
			} );
		await assert.rejects( load(), /Outdoor shared object store is stale/ );
		await writeFile( objectInfoPath, catalogV1 );
		assert.equal( (await load())?.incompleteBundleCount, 0, "a current region loads" );
	} finally {
		restoreTree?.();
		closeOutdoorActionStore( recordsRoot );
		await rm( extracted, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
	}
});

test("the lightmap publisher retains the raw sibling for existing bundles", async () => {
	const area = "__test-lightmaps";
	const sectors = await publishTerrainLightmap( area, 250, 250, fixtureDds() );
	assert.equal( sectors, terrainLightmapPublicPath( area, 250, 250, true ) );
	assert.match( sectors, /terrain-lightmaps\/250-250\.texture$/ );
	const raw = terrainLightmapPublicPath( area, 250, 250, false );
	// Another bundle can still reference the pre-block publisher's output.
	const stalePath = publicPathToFile( raw, publicRoot );
	await mkdir( path.dirname( stalePath ), { recursive: true } );
	await writeFile( stalePath, Buffer.from( "stale" ) );
	await publishTerrainLightmap( area, 250, 250, fixtureDds() );
	assert.ok( (await readFile( stalePath )).equals( Buffer.from( "stale" ) ) );
	assert.ok( await exists( publicPathToFile( sectors, publicRoot ) ) );
});

test("referenced tiles split between authored block containers and converted textures", async () => {
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-block-tiles-" ) );
	const ddjName = "zzz_test_tile_01.ddj";
	let restoreTree;
	try {
		await mkdir( path.join( extracted, "Map_extracted", "tile2d" ), { recursive: true } );
		await writeFile( path.join( extracted, "Map_extracted", "tile2d", ddjName ), fixtureDdj() );
		// The tile publisher reads the game tree: this fixture's
		// extracted tree as its only overlay.
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		const catalog = { entriesById: { 1: { id: 1, flags: 0, category: 0, ddjFileName: ddjName, metadata: {} } } };
		const resolved = await resolveReferencedTerrainTiles( [ 1 ], catalog );
		assert.equal( resolved[0].blockFormat, "dxt1" );
		assert.equal( resolved[0].imagePublicPath, terrainTileTexturePublicPath( ddjName ) );

		const published = publicPathToFile( terrainTileTexturePublicPath( ddjName ), publicRoot );
		// Another region can still reference the earlier converted PNG.
		await mkdir( path.dirname( published ), { recursive: true } );
		await writeFile( published.replace( /\.texture$/, ".png" ), Buffer.from( "stale" ) );
		await copyReferencedTerrainTileImages( resolved );
		assert.ok( await exists( published ) );
		assert.equal( await exists( published.replace( /\.texture$/, ".png" ) ), true );

		// A non-block tile (non-power-of-two) publishes the same .texture
		// container; the publisher converts the DDJ itself
		// (textures/gameImages.mjs), so what lands is the NTX container,
		// not a staged PNG.
		const pngName = "zzz_test_tile_02.ddj";
		await writeFile(
			path.join( extracted, "Map_extracted", "tile2d", pngName ),
			fixtureDdj( { width: 5, height: 5 } )
		);
		// Laid after the tree indexed the folder: a fresh tree sees it.
		restoreTree();
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		const pngCatalog = { entriesById: { 2: { id: 2, flags: 0, category: 0, ddjFileName: pngName, metadata: {} } } };
		const pngResolved = await resolveReferencedTerrainTiles( [ 2 ], pngCatalog );
		assert.equal( pngResolved[0].blockFormat, null );
		assert.equal( pngResolved[0].imagePublicPath, terrainTileTexturePublicPath( pngName ) );
		await copyReferencedTerrainTileImages( pngResolved );
		const publishedPng = publicPathToFile( terrainTileTexturePublicPath( pngName ), publicRoot );
		assert.equal( (await readFile( publishedPng )).readUInt32LE( 0 ), 0x3158544e );
	} finally {
		restoreTree?.();
		await rm( extracted, { recursive: true, force: true } );
	}
});

/*
================
An incremental build after the format change

A cached region bundle still names the .png a pre-container build published.
Migrate the chosen bundle while preserving files other bundles still name.
A .texture reference is current for every tile now, block or not.
================
*/
test("a cached bundle's tile references migrate while preserving compatibility", async () => {
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-block-migrate-" ) );
	const ddjName = "zzz_test_tile_03.ddj";
	let restoreTree;
	try {
		await mkdir( path.join( extracted, "Map_extracted", "tile2d" ), { recursive: true } );
		await writeFile( path.join( extracted, "Map_extracted", "tile2d", ddjName ), fixtureDdj() );
		// The tile publisher reads the game tree: this fixture's
		// extracted tree as its only overlay.
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );

		// The pre-container state: the cached bundle references the .png and
		// the converted .png sits in the published tree.
		const bundle = {
			terrainTextures: {
				tileCatalog: {
					referencedTiles: [ {
						ddjFileName: ddjName,
						sourcePath: "extracted/Map_extracted/tile2d/" + ddjName,
						imagePublicPath: staleTilePngPublicPath( ddjName )
					} ]
				}
			}
		};
		const stalePng = publicPathToFile( staleTilePngPublicPath( ddjName ), publicRoot );
		await mkdir( path.dirname( stalePng ), { recursive: true } );
		await writeFile( stalePng, Buffer.from( "converted" ) );

		// The incremental reuse: migrate the cached references, then publish.
		assert.equal( await migrateCachedTerrainTileReferences( bundle ), true );
		assert.equal(
			bundle.terrainTextures.tileCatalog.referencedTiles[0].imagePublicPath,
			terrainTileTexturePublicPath( ddjName )
		);
		await copyReferencedTerrainTileImages( bundle.terrainTextures.tileCatalog.referencedTiles );

		// Both the migrated reference and earlier bundles' PNG resolve.
		const published = publicPathToFile( terrainTileTexturePublicPath( ddjName ), publicRoot );
		assert.ok( await exists( published ) );
		assert.equal( await exists( stalePng ), true );
		assert.equal( (await readFile( published )).readUInt32LE( 0 ), 0x3158544e );

		// The flip's other direction is closed: a non-block tile's .texture
		// reference is already current, because every tile publishes the
		// container now. Nothing migrates; the copy serves the container.
		const pngName = "zzz_test_tile_04.ddj";
		await writeFile(
			path.join( extracted, "Map_extracted", "tile2d", pngName ),
			fixtureDdj( { width: 5, height: 5 } )
		);
		const fresh = {
			terrainTextures: {
				tileCatalog: {
					referencedTiles: [ {
						ddjFileName: pngName,
						sourcePath: "extracted/Map_extracted/tile2d/" + pngName,
						imagePublicPath: terrainTileTexturePublicPath( pngName )
					} ]
				}
			}
		};
		// Laid after the tree indexed the folder: a fresh tree sees it.
		restoreTree();
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		assert.equal( await migrateCachedTerrainTileReferences( fresh ), false );
		assert.equal(
			fresh.terrainTextures.tileCatalog.referencedTiles[0].imagePublicPath,
			terrainTileTexturePublicPath( pngName )
		);
		await copyReferencedTerrainTileImages( fresh.terrainTextures.tileCatalog.referencedTiles );
		const publishedPng = publicPathToFile( terrainTileTexturePublicPath( pngName ), publicRoot );
		assert.equal( (await readFile( publishedPng )).readUInt32LE( 0 ), 0x3158544e );

		// An up-to-date bundle migrates nothing.
		assert.equal( await migrateCachedTerrainTileReferences( bundle ), false );
	} finally {
		restoreTree?.();
		await rm( extracted, { recursive: true, force: true } );
	}
});

/*
================
Corrupt cache entries fail the build

Whatever wrote a partial or foreign artifact into the content-addressed
cache, the copy out of the cache re-validates and refuses to ship it. The
cache key itself folds in the encoder's bytes, proven by recomputing it
here the same way the publisher does.
================
*/
test("a corrupt cache entry is rejected instead of published", async () => {
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-block-corrupt-" ) );
	const ddjName = "zzz_test_tile_05.ddj";
	let restoreTree;
	try {
		await mkdir( path.join( extracted, "Map_extracted", "tile2d" ), { recursive: true } );
		// A distinct payload keeps this test's cache key private: corrupting a
		// shared key would poison every later fixture run.
		const source = fixtureDdj( { fill: 0x4b } );
		await writeFile( path.join( extracted, "Map_extracted", "tile2d", ddjName ), source );
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );

		// Publish once so the cache entry exists, then corrupt it in place.
		const first = path.join( extracted, "out", "tile.texture" );
		await publishBlockTextureFile( `Map/tile2d/${ddjName}`, first );
		const generator = sha256Hex(
			await readFile(
				path.join( import.meta.dirname, "..", "..", "build", "native_texture_mips.py" )
			)
		);
		const cached = blockTextureCachePath( generator, sha256Hex( source ) );
		assert.ok( await exists( cached ), "fixture cache entry exists" );
		await writeFile( cached, Buffer.from( "truncated" ) );

		const second = path.join( extracted, "out2", "tile.texture" );
		await assert.rejects(
			() => publishBlockTextureFile( `Map/tile2d/${ddjName}`, second ),
			/Invalid block container/
		);
	} finally {
		restoreTree?.();
		await rm( extracted, { recursive: true, force: true } );
	}
});

/*
================
A ledger hit whose reference the probe no longer publishes

The builder trusts a recorded tile list only while every reference matches
the probe; the publisher refuses a stale reference instead of sweeping the
file the bundle still reads.
================
*/
test("a stale recorded reference is detected and never published under", async () => {
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-block-ledger-hit-" ) );
	const ddjName = "zzz_test_tile_06.ddj";
	let restoreTree;
	try {
		await mkdir( path.join( extracted, "Map_extracted", "tile2d" ), { recursive: true } );
		await writeFile( path.join( extracted, "Map_extracted", "tile2d", ddjName ), fixtureDdj( { fill: 0x5a } ) );
		// The tile publisher reads the game tree: this fixture's
		// extracted tree as its only overlay.
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		const current = [ {
			ddjFileName: ddjName,
			sourcePath: "y",
			imagePublicPath: terrainTileTexturePublicPath( ddjName )
		} ];
		const stale = [ {
			ddjFileName: ddjName,
			sourcePath: "y",
			imagePublicPath: staleTilePngPublicPath( ddjName )
		} ];
		assert.equal( await terrainTileReferencesCurrent( current ), true );
		assert.equal( await terrainTileReferencesCurrent( stale ), false );

		// The bundle still reads the PNG: publishing the container would sweep it.
		const referencedPng = publicPathToFile( staleTilePngPublicPath( ddjName ), publicRoot );
		await mkdir( path.dirname( referencedPng ), { recursive: true } );
		await writeFile( referencedPng, Buffer.from( "still-referenced" ) );
		await assert.rejects( () => copyReferencedTerrainTileImages( stale ), /migrate the bundle first/ );
		assert.ok( await exists( referencedPng ), "the referenced PNG survives" );
	} finally {
		restoreTree?.();
		await rm( extracted, { recursive: true, force: true } );
	}
});

test("a scoped rebuild keeps shared tile and lightmap references usable in an untouched bundle", async () => {
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-block-shared-" ) );
	let restoreTree;
	try {
		const name = "zzz_shared_regions.ddj";
		const source = path.join( extracted, "Map_extracted", "tile2d", name );
		await mkdir( path.dirname( source ), { recursive: true } );
		await writeFile( source, fixtureDdj() );
		// The tile publisher reads the game tree: this fixture's
		// extracted tree as its only overlay.
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		const tilePath = staleTilePngPublicPath( name );
		const lightmapPath = terrainLightmapPublicPath( "__test-shared", 240, 241, false );
		for ( const publicPath of [ tilePath, lightmapPath ] ) {
			const file = publicPathToFile( publicPath, publicRoot );
			await mkdir( path.dirname( file ), { recursive: true } );
			await writeFile( file, Buffer.from( "previous published bytes" ) );
		}
		const bundle = {
			terrainTextures: {
				tileCatalog: { referencedTiles: [ { ddjFileName: name, imagePublicPath: tilePath } ] },
				sectors: [ { lightmapPublicPath: lightmapPath } ]
			}
		};
		const selected = path.join( extracted, "selected.json" );
		const untouched = path.join( extracted, "untouched.json" );
		const original = JSON.stringify( bundle );
		await writeFile( selected, original );
		await writeFile( untouched, original );
		await refreshCachedTerrainTileBundle( selected );
		const migrated = JSON.parse( await readFile( selected, "utf8" ) );
		migrated.terrainTextures.sectors[0].lightmapPublicPath = await publishTerrainLightmap(
			"__test-shared",
			240,
			241,
			fixtureDds()
		);
		await writeFile( selected, JSON.stringify( migrated ) );
		assert.equal( await readFile( untouched, "utf8" ), original );
		for ( const file of [ selected, untouched ] ) {
			const current = JSON.parse( await readFile( file, "utf8" ) );
			for (
				const publicPath of [
					current.terrainTextures.tileCatalog.referencedTiles[0].imagePublicPath,
					current.terrainTextures.sectors[0].lightmapPublicPath
				]
			) {
				assert.ok( await exists( publicPathToFile( publicPath, publicRoot ) ), `${file}: ${publicPath}` );
			}
		}
		assert.equal(
			migrated.terrainTextures.tileCatalog.referencedTiles[0].imagePublicPath,
			terrainTileTexturePublicPath( name )
		);
	} finally {
		restoreTree?.();
		await rm( extracted, { recursive: true, force: true } );
	}
});

test("a failed dependency publication preserves the persisted bundle and its earlier texture", async () => {
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-block-failed-migration-" ) );
	let restoreTree;
	try {
		const name = "zzz_failed_migration.ddj";
		const source = path.join( extracted, "Map_extracted", "tile2d", name );
		await mkdir( path.dirname( source ), { recursive: true } );
		// The header qualifies, but its incomplete authored block must fail
		// validation before the persisted bundle can advertise a new path.
		await writeFile( source, fixtureDdj().subarray( 0, DDJ_HEADER + DDS_HEADER + 4 ) );
		// The tile publisher reads the game tree: this fixture's
		// extracted tree as its only overlay.
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		const tilePath = staleTilePngPublicPath( name );
		const previous = publicPathToFile( tilePath, publicRoot );
		await mkdir( path.dirname( previous ), { recursive: true } );
		await writeFile( previous, Buffer.from( "previous published bytes" ) );
		const output = path.join( extracted, "region.json" );
		const original = JSON.stringify( {
			terrainTextures: { tileCatalog: { referencedTiles: [ { ddjFileName: name, imagePublicPath: tilePath } ] } }
		} );
		await writeFile( output, original );
		await assert.rejects( () => refreshCachedTerrainTileBundle( output ), /truncated authored level/ );
		assert.equal( await readFile( output, "utf8" ), original );
		assert.equal( await readFile( previous, "utf8" ), "previous published bytes" );
		assert.equal( await exists( publicPathToFile( terrainTileTexturePublicPath( name ), publicRoot ) ), false );
	} finally {
		restoreTree?.();
		await rm( extracted, { recursive: true, force: true } );
	}
});

/*
================
A full mip chain skips the encoder and the cache

A source that already carries every level is remapped in process: the
published container is authoredBlockContainer's bytes and no cache entry is
written (#5029: such sources were cached a second time beside the
character textures).
================
*/
test("a source with its full mip chain is remapped without a cache entry", async () => {
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-block-full-chain-" ) );
	const cacheRoot = path.join( generatedRoot, "intermediate", "block-texture-cache" );
	let restoreTree;
	try {
		await mkdir( path.join( extracted, "Map_extracted", "tile2d" ), { recursive: true } );
		// 4x4 DXT1 with all three levels (4x4, 2x2, 1x1).
		const source = fixtureDdj( { levels: 3, fill: 0x6d } );
		const gamePath = "Map/tile2d/zzz_test_tile_08.ddj";
		await writeFile( path.join( extracted, "Map_extracted", "tile2d", "zzz_test_tile_08.ddj" ), source );
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		const before = await readdir( cacheRoot ).catch( () => [] );

		const target = path.join( extracted, "out", "tile.texture" );
		await publishBlockTextureFile( gamePath, target );

		assert.ok( (await readFile( target )).equals( authoredBlockContainer( source, gamePath ) ) );
		assert.deepEqual( await readdir( cacheRoot ).catch( () => [] ), before, "no cache entry was written" );
	} finally {
		restoreTree?.();
		await rm( extracted, { recursive: true, force: true } );
	}
});

/*
================
Encoder generations live apart and old ones are pruned

The cache keeps each encoder generation in its own folder. A batch removes
other generations and loose entries idle past two weeks, keeps a recent
one (a concurrent build of an older branch), and moves a loose entry of
the current generation into its folder instead of encoding it again (#5029).
================
*/
test("old encoder generations are pruned and a loose current entry is adopted", async () => {
	const extracted = await mkdtemp( path.join( os.tmpdir(), "sro-block-generations-" ) );
	const ddjName = "zzz_test_tile_07.ddj";
	const cacheRoot = path.join( generatedRoot, "intermediate", "block-texture-cache" );
	const old = new Date( Date.now() - 30 * 24 * 60 * 60 * 1000 );
	let restoreTree;
	try {
		await mkdir( path.join( extracted, "Map_extracted", "tile2d" ), { recursive: true } );
		const source = fixtureDdj( { fill: 0x5c } );
		const sourcePath = path.join( extracted, "Map_extracted", "tile2d", ddjName );
		await writeFile( sourcePath, source );
		restoreTree = installGameTree( extracted, EXTRACTED_LAYOUT );
		await publishBlockTextureFile( `Map/tile2d/${ddjName}`, path.join( extracted, "out", "tile.texture" ) );
		const generator = sha256Hex(
			await readFile( path.join( import.meta.dirname, "..", "..", "build", "native_texture_mips.py" ) )
		);
		const cached = blockTextureCachePath( generator, sha256Hex( source ) );
		const encoded = await readFile( cached );

		// Stale and recent leftovers beside the current generation, and the
		// current entry moved back to the top level as the old layout kept it.
		const staleFolder = path.join( cacheRoot, "0000000000000000" );
		const recentFolder = path.join( cacheRoot, "1111111111111111" );
		const staleLoose = path.join( cacheRoot, "f".repeat( 64 ) + ".texture" );
		await mkdir( staleFolder, { recursive: true } );
		await mkdir( recentFolder, { recursive: true } );
		await writeFile( staleLoose, "old" );
		await utimes( staleFolder, old, old );
		await utimes( staleLoose, old, old );
		const loose = path.join( cacheRoot, path.basename( cached ) );
		await rename( cached, loose );

		// An encode would leave the loose file behind; adoption moves it.
		assert.ok( encoded.length > 0 );
		await publishBlockTextureFile( `Map/tile2d/${ddjName}`, path.join( extracted, "out2", "tile.texture" ) );

		assert.equal( await exists( cached ), true, "the loose entry moved into its generation" );
		assert.equal( await exists( loose ), false );
		assert.equal( await exists( staleFolder ), false, "an idle generation is pruned" );
		assert.equal( await exists( staleLoose ), false, "an idle loose entry is pruned" );
		assert.equal( await exists( recentFolder ), true, "a recent generation is kept" );
	} finally {
		restoreTree?.();
		await rm( extracted, { recursive: true, force: true } );
	}
});
