/*
===========================================================================

outdoorSharedStores.test.mjs - the shared object store as a transactional action

Two consecutive builds over fixture roots with an injected resource
builder (the seam copyReferencedSkyImages takes for its lens build):
the first commits a record, the second reuses it without rebuilding;
a same-path geometry change and a corrupted content-addressed mesh
both rebuild and repair. Everything lives under one temp root -
records, public tree and hash cache - so custom-root isolation is the
fixture's shape, not an assertion bolted on. Each build is timed
against the five-second incremental smoke budget.

===========================================================================
*/
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { publicPathToFile } from "../../build/shared/assetPaths.mjs";
import {
	closeOutdoorActionStore,
	commitSectorUsage,
	readObjectUsageAggregate
} from "../../build/world/outdoorRegionLedger.mjs";
import {
	buildOutdoorSharedObjectResources,
	OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH
} from "../../build/world/outdoorSharedStores.mjs";
import { OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH } from "../../build/world/constants.mjs";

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
makeFixture

One sector using object 7 twice, a text object.ifo naming a fixture
geometry file, and the usage row a previous build would have cached.
================
*/
async function makeFixture() {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-stores-" ) );
	const extractedRoot = path.join( root, "extracted" );
	const mapRoot = path.join( extractedRoot, "Map_extracted" );
	const publicRoot = path.join( root, "public" );
	const recordsRoot = path.join( root, "records" );
	await mkdir( path.join( mapRoot, "1" ), { recursive: true } );
	await mkdir( path.join( mapRoot, "res" ), { recursive: true } );
	await writeFile( path.join( mapRoot, "object.ifo" ), 'JMXVOBJI1000\n1\n7 0x1 "res/fixture.bsr"\n' );
	const o2Bytes = Buffer.from( "fixture o2 bytes, never parsed (usage is cached)" );
	await writeFile( path.join( mapRoot, "1", "2.o2" ), o2Bytes );
	const geometryPath = path.join( mapRoot, "res", "fixture.bsr" );
	await writeFile( geometryPath, "geometry generation A" );
	const sector = {
		id: "0x0102",
		regionId: 0x0102,
		sectorX: 2,
		sectorY: 1,
		mapBasePath: path.join( mapRoot, "1", "2" ),
		navmeshPath: path.join( mapRoot, "1", "2.nvm" )
	};
	commitSectorUsage( recordsRoot, sector.id, {
		signature: `${BUILDER}:${sha256( o2Bytes )}`,
		ids: [ [ 7, 2 ] ]
	} );
	const calls = { count: 0 };
	const buildObjectResources = async ( options ) => {
		calls.count += 1;
		// A directory listing among the tracked reads: its recorded
		// identity must relocate with the tree like any file read.
		await readdir( path.join( options.extractedRoot, "Map_extracted", "res" ) );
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
	const options = {
		sectors: [ sector ],
		extractedRoot,
		publicRoot,
		recordsRoot,
		builderHash: BUILDER,
		jobs: 1,
		hashCachePath: path.join( root, "hash-cache.json" ),
		buildObjectResources
	};
	return { root, extractedRoot, publicRoot, recordsRoot, geometryPath, sector, calls, options };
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

test("two consecutive shared-store builds with custom roots: build, reuse, geometry change, mesh repair", async () => {
	const fixture = await makeFixture();
	try {
		const indexPath = publicPathToFile( OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH, fixture.publicRoot );

		let started = performance.now();
		const first = await buildOutdoorSharedObjectResources( fixture.options );
		const firstMs = performance.now() - started;
		assert.equal( fixture.calls.count, 1 );
		const firstIndexBytes = await readFile( indexPath );
		assert.equal( first.index.meshFiles.length, 1 );
		const meshPublicPath = first.index.meshFiles[0].publicPath;
		assert.ok( meshPublicPath.startsWith( OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH ) );
		const meshPath = publicPathToFile( meshPublicPath, fixture.publicRoot );
		// The name hashes the newline form; the disk holds the
		// newline-less published form of the same bytes.
		const publishedMesh = Buffer.from( JSON.stringify( {
			format: "sro-world-object-mesh-resource",
			version: 1,
			mesh: {
				sourcePath: "res/fixture.bsr",
				byteLength: 21,
				vertexCount: 3,
				triangleCount: 1,
				bounds: { min: [ 0, 0, 0 ], max: [ 1, 1, 1 ] }
			}
		} ) );
		assert.deepEqual( await readFile( meshPath ), publishedMesh );
		assert.equal(
			sha256( Buffer.concat( [ publishedMesh, Buffer.from( "\n" ) ] ) ),
			first.index.meshFiles[0].sha256
		);

		// Warm no-op: the record, its consumed dependency digest and
		// its fingerprinted outputs all stand, so nothing rebuilds.
		started = performance.now();
		const second = await buildOutdoorSharedObjectResources( fixture.options );
		const secondMs = performance.now() - started;
		assert.equal( fixture.calls.count, 1, "second build must reuse the committed record" );
		assert.deepEqual( await readFile( indexPath ), firstIndexBytes );
		assert.equal( second.index.meshFiles[0].sha256, first.index.meshFiles[0].sha256 );

		// Same-path geometry change: the tracked read's content moved,
		// so the consumed identity no longer matches and the store
		// rebuilds against the new bytes (a new content-addressed mesh).
		const geometryB = "geometry generation B, changed at the same path";
		await writeFile( fixture.geometryPath, geometryB );
		const rebuilt = await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 2, "same-path geometry change must rebuild" );
		assert.notEqual( rebuilt.index.meshFiles[0].sha256, first.index.meshFiles[0].sha256 );
		const meshPathB = publicPathToFile( rebuilt.index.meshFiles[0].publicPath, fixture.publicRoot );
		const publishedMeshB = Buffer.from( JSON.stringify( {
			format: "sro-world-object-mesh-resource",
			version: 1,
			mesh: {
				sourcePath: "res/fixture.bsr",
				byteLength: geometryB.length,
				vertexCount: 3,
				triangleCount: 1,
				bounds: { min: [ 0, 0, 0 ], max: [ 1, 1, 1 ] }
			}
		} ) );
		assert.deepEqual( await readFile( meshPathB ), publishedMeshB );

		// Corrupt the current mesh at the same size: its fingerprint no
		// longer stands, the store rebuilds, and the mesh is repaired
		// byte-for-byte.
		const corrupted = Buffer.from( publishedMeshB );
		corrupted[10] = corrupted[10] ^ 0xff;
		await writeFile( meshPathB, corrupted );
		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 3, "corrupt mesh must rebuild" );
		assert.deepEqual( await readFile( meshPathB ), publishedMeshB );

		// A missing required output never stands: the index is rebuilt,
		// not certified from the record alone.
		await rm( indexPath );
		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 4, "missing index must rebuild" );
		await stat( indexPath );

		assert.ok( firstMs < SMOKE_BUDGET_MS, `first build ${firstMs.toFixed( 0 )}ms over the smoke budget` );
		assert.ok( secondMs < SMOKE_BUDGET_MS, `warm build ${secondMs.toFixed( 0 )}ms over the smoke budget` );
	} finally {
		await cleanup( fixture );
	}
});

/*
================
encodeO2

A minimal real JMXVMAPO1001 buffer placing object 7 the given number
of times in block (0, 0), first LOD group; every other group empty.
================
*/
function encodeO2( placements ) {
	const parts = [ Buffer.from( "JMXVMAPO1001", "ascii" ) ];
	for ( let block = 0; block < 36; block += 1 ) {
		for ( let group = 0; group < 4; group += 1 ) {
			const count = block === 0 && group === 0 ? placements : 0;
			const countBytes = Buffer.alloc( 2 );
			countBytes.writeUInt16LE( count, 0 );
			parts.push( countBytes );
			for ( let index = 0; index < count; index += 1 ) {
				const placement = Buffer.alloc( 30 );
				placement.writeUInt32LE( 7, 0 );
				placement.writeUInt16LE( 0x0102, 28 );
				parts.push( placement );
			}
		}
	}
	return Buffer.concat( parts );
}

test("the usage aggregate moves by transactional delta: one sector changes, one departs", async () => {
	const fixture = await makeFixture();
	try {
		// A second sector with a real .o2, its usage row primed as a
		// previous build would have cached it (one placement).
		const sector2 = {
			id: "0x0103",
			regionId: 0x0103,
			sectorX: 3,
			sectorY: 1,
			mapBasePath: path.join( fixture.extractedRoot, "Map_extracted", "1", "3" ),
			navmeshPath: path.join( fixture.extractedRoot, "Map_extracted", "1", "3.nvm" )
		};
		const o2v1 = encodeO2( 1 );
		await writeFile( `${sector2.mapBasePath}.o2`, o2v1 );
		commitSectorUsage( fixture.recordsRoot, sector2.id, {
			signature: `${BUILDER}:${sha256( o2v1 )}`,
			ids: [ [ 7, 1 ] ]
		} );
		const both = { ...fixture.options, sectors: [ fixture.sector, sector2 ] };
		await buildOutdoorSharedObjectResources( both );
		let aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual( aggregate.counts, [ [ 7, 3 ] ], "2 placements + 1 placement" );
		assert.deepEqual( Object.keys( aggregate.sectorHashes ).sort(), [ "0x0102", "0x0103" ] );

		// Only sector2's content moves (1 -> 3 placements): the
		// aggregate adjusts by that sector's delta alone.
		await writeFile( `${sector2.mapBasePath}.o2`, encodeO2( 3 ) );
		await buildOutdoorSharedObjectResources( both );
		aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual( aggregate.counts, [ [ 7, 5 ] ], "delta +2 from the changed sector only" );

		// Sector2 leaves the world: its placements leave the aggregate.
		await buildOutdoorSharedObjectResources( fixture.options );
		aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual( aggregate.counts, [ [ 7, 2 ] ] );
		assert.deepEqual( Object.keys( aggregate.sectorHashes ), [ "0x0102" ] );
	} finally {
		await cleanup( fixture );
	}
});

test("relocating the whole tree keeps reuse: file and directory reads resolve under the new root", async () => {
	const fixture = await makeFixture();
	const movedRoot = `${fixture.root}-moved`;
	try {
		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 1 );

		// The whole checkout moves - records, public tree, extraction -
		// and the old location ceases to exist. Recorded dependency
		// identities are root-relative, so the moved store still
		// describes the moved sources, listings included.
		closeOutdoorActionStore( fixture.recordsRoot );
		await cp( fixture.root, movedRoot, { recursive: true } );
		await rm( fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
		const movedRecordsRoot = path.join( movedRoot, "records" );
		try {
			const started = performance.now();
			await buildOutdoorSharedObjectResources( {
				sectors: [ fixture.sector ],
				extractedRoot: path.join( movedRoot, "extracted" ),
				publicRoot: path.join( movedRoot, "public" ),
				recordsRoot: movedRecordsRoot,
				builderHash: BUILDER,
				jobs: 1,
				buildObjectResources: fixture.options.buildObjectResources
			} );
			const movedMs = performance.now() - started;
			assert.equal( fixture.calls.count, 1, "a relocated tree must reuse, not rebuild against the old root" );
			assert.ok(
				movedMs < SMOKE_BUDGET_MS,
				`relocated warm build ${movedMs.toFixed( 0 )}ms over the smoke budget`
			);
		} finally {
			closeOutdoorActionStore( movedRecordsRoot );
		}
	} finally {
		await rm( movedRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
		await cleanup( fixture );
	}
});
