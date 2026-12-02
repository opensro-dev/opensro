/*
===========================================================================

outdoorRouting.test.mjs - production routing publication and loading, fixture roots

The full production gate over one fixture sector: the shared object
store built for real (injected resource builder), a hand-committed
render record, one committed region record - then routing publishes
as prebuilt and the production loader validates the same tree. A
corrupted bundle and a tampered descriptor are both refused. No
retail data, no default roots: records, public tree and index all
live under one temp root.

===========================================================================
*/
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { publicPathToFile } from "../../build/shared/assetPaths.mjs";
import { OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH } from "../../build/world/constants.mjs";
import {
	OUTDOOR_WORLD_INDEX_PUBLIC_PATH,
	loadOutdoorWorldRegionResourceGroup,
	outdoorRegionBundlePublicPath,
	publishOutdoorWorldRegionRouting
} from "../../build/world/buildOutdoorWorldRegionResources.mjs";
import {
	closeOutdoorActionStore,
	commitRegionRecord,
	commitSectorUsage,
	commitSharedRecord,
	fingerprintRegionReferences,
	outdoorRegionInputDigest,
	outdoorRegionInputSignature,
	prepareRegionSharedContext,
	readSharedRecord,
	regionSharedDigest
} from "../../build/world/outdoorRegionLedger.mjs";
import { buildOutdoorSharedObjectResources, contentDigestOfFileSet } from "../../build/world/outdoorSharedStores.mjs";

const BUILDER = "fixture-builder";
const SMOKE_BUDGET_MS = 5000;

/*
================
sha256
================
*/
function sha256( bytes ) {
	return createHash( "sha256" ).update( bytes ).digest( "hex" );
}

/*
================
encodeO2

A minimal real JMXVMAPO1001 buffer: two placements of object 7 in
block (0, 0), first LOD group; every other group empty. The parser
must accept it, so a usage-cache miss anywhere in the chain still
yields the same counts.
================
*/
function encodeO2() {
	const header = Buffer.from( "JMXVMAPO1001", "ascii" );
	const parts = [ header ];
	const placement = ( objectId ) => {
		const bytes = Buffer.alloc( 30 );
		bytes.writeUInt32LE( objectId, 0 );
		bytes.writeUInt16LE( 0x0102, 28 );
		return bytes;
	};
	for ( let block = 0; block < 36; block += 1 ) {
		for ( let group = 0; group < 4; group += 1 ) {
			const count = block === 0 && group === 0 ? 2 : 0;
			const countBytes = Buffer.alloc( 2 );
			countBytes.writeUInt16LE( count, 0 );
			parts.push( countBytes );
			for ( let index = 0; index < count; index += 1 ) {
				parts.push( placement( 7 ) );
			}
		}
	}
	return Buffer.concat( parts );
}

/*
================
makeFixture

One sector with its four input files, object 7 placed twice, and the
usage row the object store's first pass would cache.
================
*/
async function makeFixture() {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-routing-" ) );
	const extractedRoot = path.join( root, "extracted" );
	const mapRoot = path.join( extractedRoot, "Map_extracted" );
	const publicRoot = path.join( root, "public" );
	const recordsRoot = path.join( root, "records" );
	await mkdir( path.join( mapRoot, "1" ), { recursive: true } );
	await mkdir( path.join( mapRoot, "res" ), { recursive: true } );
	await writeFile( path.join( mapRoot, "object.ifo" ), 'JMXVOBJI1000\n1\n7 0x1 "res/fixture.bsr"\n' );
	await writeFile( path.join( mapRoot, "tile2d.ifo" ), "tiles" );
	const o2Bytes = encodeO2();
	const sector = {
		id: "0x0102",
		regionId: 0x0102,
		sectorX: 2,
		sectorY: 1,
		mapBasePath: path.join( mapRoot, "1", "2" ),
		navmeshPath: path.join( mapRoot, "1", "2.nvm" )
	};
	for ( const suffix of [ ".m", ".t", ".o2" ] ) {
		await writeFile( `${sector.mapBasePath}${suffix}`, suffix === ".o2" ? o2Bytes : `fixture ${suffix}` );
	}
	await writeFile( sector.navmeshPath, "fixture navmesh" );
	const geometryPath = path.join( mapRoot, "res", "fixture.bsr" );
	await writeFile( geometryPath, "geometry generation A" );
	commitSectorUsage( recordsRoot, sector.id, {
		signature: `${BUILDER}:${sha256( o2Bytes )}`,
		ids: [ [ 7, 2 ] ]
	} );
	const buildObjectResources = async ( options ) => {
		const geometry = await readFile( geometryPath );
		return {
			bsr: options.objectDefinitions.map( ( definition ) => ({
				objectId: definition.objectId,
				objectFlags: definition.flags,
				placementCount: definition.placementCount,
				sourcePath: definition.sourcePath
			}) ),
			materialSets: [],
			meshes: [ {
				sourcePath: "res/fixture.bsr",
				byteLength: geometry.length,
				vertexCount: 3,
				triangleCount: 1,
				bounds: { min: [ 0, 0, 0 ], max: [ 1, 1, 1 ] }
			} ]
		};
	};
	return { root, extractedRoot, publicRoot, recordsRoot, sector, buildObjectResources };
}

/*
================
cleanup
================
*/
async function cleanup( fixture ) {
	closeOutdoorActionStore( fixture.recordsRoot );
	await rm( fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
}

test("production routing publishes prebuilt and the production loader validates the same tree", async () => {
	const fixture = await makeFixture();
	try {
		// The shared object store, built for real under fixture roots.
		await buildOutdoorSharedObjectResources( {
			sectors: [ fixture.sector ],
			extractedRoot: fixture.extractedRoot,
			publicRoot: fixture.publicRoot,
			recordsRoot: fixture.recordsRoot,
			builderHash: BUILDER,
			jobs: 1,
			buildObjectResources: fixture.buildObjectResources
		} );
		// The identity the records were actually committed under
		// (derived for the injected builder): everything downstream
		// speaks for exactly that identity.
		const identity = readSharedRecord( fixture.recordsRoot, "object-index" ).builderHash;
		assert.ok( identity );

		// The render record: a real published file, fingerprinted, with
		// the dependency digest the gate will recompute (no dependency
		// files and no tracked reads in this fixture).
		const renderPath = publicPathToFile( OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, fixture.publicRoot );
		await mkdir( path.dirname( renderPath ), { recursive: true } );
		await writeFile(
			renderPath,
			JSON.stringify( {
				format: "sro-world-shared-render-resources",
				version: 1,
				sky: {},
				water: {}
			} )
		);
		const renderInfo = await stat( renderPath );
		const renderSha = sha256( await readFile( renderPath ) );
		commitSharedRecord( fixture.recordsRoot, {
			kind: "render-assets",
			builderHash: identity,
			inputDigest: await contentDigestOfFileSet( [], fixture.extractedRoot ),
			outputSha256: renderSha,
			references: [ {
				path: OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH,
				sha256: renderSha,
				size: renderInfo.size,
				mtimeMs: renderInfo.mtimeMs
			} ]
		} );

		// One region: bundle bytes plus their committed record.
		const bundleBytes = Buffer.from( JSON.stringify( { fixture: "bundle 0x0102" } ) );
		const bundlePath = publicPathToFile( outdoorRegionBundlePublicPath( fixture.sector.id ), fixture.publicRoot );
		await mkdir( path.dirname( bundlePath ), { recursive: true } );
		await writeFile( bundlePath, bundleBytes );
		const sharedContext = await prepareRegionSharedContext(
			fixture.recordsRoot,
			fixture.extractedRoot,
			fixture.publicRoot,
			[ fixture.sector ],
			BUILDER
		);
		const regionShared = regionSharedDigest( sharedContext, fixture.sector.id );
		const bundleInfo = await stat( bundlePath );
		await commitRegionRecord( fixture.recordsRoot, {
			id: fixture.sector.id,
			builderHash: identity,
			inputDigest: await outdoorRegionInputDigest( fixture.sector, regionShared ),
			signature: await outdoorRegionInputSignature( fixture.sector ),
			sharedDigest: regionShared,
			outputSha256: sha256( bundleBytes ),
			outputSize: bundleInfo.size,
			outputMtimeMs: bundleInfo.mtimeMs,
			tiles: [],
			references: [],
			referenceDigests: await fingerprintRegionReferences( [], fixture.publicRoot )
		} );

		const routingOptions = {
			sectors: [ fixture.sector ],
			publicRoot: fixture.publicRoot,
			recordsRoot: fixture.recordsRoot,
			extractedRoot: fixture.extractedRoot,
			builderHash: identity,
			jobs: 1,
			updateCatalog: false
		};

		let started = performance.now();
		const routing = await publishOutdoorWorldRegionRouting( routingOptions );
		const publishMs = performance.now() - started;
		assert.equal( routing.descriptor.deliveryMode, "prebuilt" );
		const indexPath = publicPathToFile( OUTDOOR_WORLD_INDEX_PUBLIC_PATH, fixture.publicRoot );
		await stat( indexPath );

		// A descriptor that does not cover the sector set exactly is
		// refused before anything publishes.
		await assert.rejects(
			publishOutdoorWorldRegionRouting( {
				...routingOptions,
				descriptor: { ...routing.descriptor, regions: [] }
			} ),
			/region count mismatch|coverage/
		);

		// The production loader validates the published tree end to end.
		started = performance.now();
		const group = await loadOutdoorWorldRegionResourceGroup( {
			indexPath,
			sectors: [ fixture.sector ],
			publicRoot: fixture.publicRoot,
			recordsRoot: fixture.recordsRoot,
			extractedRoot: fixture.extractedRoot,
			builderHash: identity,
			jobs: 1
		} );
		const loadMs = performance.now() - started;
		assert.equal( group.incompleteBundleCount, 0 );

		// Corrupt the bundle at the same size: the loader's stale check
		// settles it by content and refuses the tree.
		const corrupted = Buffer.from( bundleBytes );
		corrupted[12] = corrupted[12] ^ 0xff;
		await writeFile( bundlePath, corrupted );
		await assert.rejects(
			loadOutdoorWorldRegionResourceGroup( {
				indexPath,
				sectors: [ fixture.sector ],
				publicRoot: fixture.publicRoot,
				recordsRoot: fixture.recordsRoot,
				extractedRoot: fixture.extractedRoot,
				builderHash: identity,
				jobs: 1
			} ),
			/stale|built from other inputs/
		);
		await writeFile( bundlePath, bundleBytes );

		assert.ok( publishMs < SMOKE_BUDGET_MS, `routing publish ${publishMs.toFixed( 0 )}ms over the smoke budget` );
		assert.ok( loadMs < SMOKE_BUDGET_MS, `loader validation ${loadMs.toFixed( 0 )}ms over the smoke budget` );
	} finally {
		await cleanup( fixture );
	}
});

test("sector usage is trusted only under the full parser and content key", async () => {
	const fixture = await makeFixture();
	try {
		await buildOutdoorSharedObjectResources( {
			sectors: [ fixture.sector ],
			extractedRoot: fixture.extractedRoot,
			publicRoot: fixture.publicRoot,
			recordsRoot: fixture.recordsRoot,
			builderHash: BUILDER,
			jobs: 1,
			buildObjectResources: fixture.buildObjectResources
		} );
		const identity = readSharedRecord( fixture.recordsRoot, "object-index" ).builderHash;
		commitSharedRecord( fixture.recordsRoot, {
			kind: "render-assets",
			builderHash: identity,
			inputDigest: await contentDigestOfFileSet( [], fixture.extractedRoot ),
			outputSha256: sha256( Buffer.from( "{}" ) ),
			references: []
		} );
		const renderPath = publicPathToFile( OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, fixture.publicRoot );
		await mkdir( path.dirname( renderPath ), { recursive: true } );
		await writeFile( renderPath, "{}" );

		const before = await prepareRegionSharedContext(
			fixture.recordsRoot,
			fixture.extractedRoot,
			fixture.publicRoot,
			[ fixture.sector ],
			BUILDER
		);
		const expected = regionSharedDigest( before, fixture.sector.id );
		assert.ok( expected );

		// Naming sectors without naming the parser that keyed their
		// usage rows is refused, never silently paid for with a
		// re-parse of every sector; and a sector this context never
		// prepared has no identity here - its stored row is not read
		// behind the context's back.
		await assert.rejects(
			prepareRegionSharedContext(
				fixture.recordsRoot,
				fixture.extractedRoot,
				fixture.publicRoot,
				[ fixture.sector ]
			),
			/parser identity/
		);
		assert.equal( regionSharedDigest( before, "0x9999" ), null );

		// A row keyed by a different parser, naming the same content
		// hash as a suffix, with invented ids: the context must ignore
		// it and parse the actual .o2 buffer, landing on exactly the
		// identity the genuine row produced.
		const o2Bytes = await readFile( `${fixture.sector.mapBasePath}.o2` );
		commitSectorUsage( fixture.recordsRoot, fixture.sector.id, {
			signature: `other-parser:${sha256( o2Bytes )}`,
			ids: [ [ 9, 9 ] ]
		} );
		const after = await prepareRegionSharedContext(
			fixture.recordsRoot,
			fixture.extractedRoot,
			fixture.publicRoot,
			[ fixture.sector ],
			BUILDER
		);
		assert.equal( regionSharedDigest( after, fixture.sector.id ), expected );
	} finally {
		await cleanup( fixture );
	}
});
