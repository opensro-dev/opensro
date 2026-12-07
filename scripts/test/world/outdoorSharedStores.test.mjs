/*
===========================================================================

outdoorSharedStores.test.mjs - the shared object store as a transactional action

Two consecutive builds over fixture roots with an injected resource
builder (the seam copyReferencedSkyImages takes for its lens build):
the first commits a record, the second reuses it without rebuilding;
a same-path geometry change and a corrupted content-addressed mesh
both rebuild and repair. The game files live in a fixture game tree
(gameFiles.mjs) installed for each test; records and the public tree
live under the same temp root, so custom-root isolation is the
fixture's shape, not an assertion bolted on. Each build is timed
against the five-second incremental smoke budget.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { publicPathToFile } from "../../build/shared/assetPaths.mjs";
import { publishedFile } from "../../build/world/io.mjs";
import {
	closeOutdoorActionStore,
	commitSectorUsage,
	commitSharedRecord,
	readObjectUsageAggregate,
	readSharedRecord
} from "../../build/world/outdoorRegionLedger.mjs";
import {
	buildOutdoorSharedObjectResources,
	OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH
} from "../../build/world/outdoorSharedStores.mjs";
import { OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH } from "../../build/world/constants.mjs";
import { generatedRoot } from "../../build/world/paths.mjs";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { installGameTree, layGameFile } from "./gameFiles.mjs";

const BUILDER = "fixture-builder";
const SMOKE_BUDGET_MS = 5000;
const LEDGER_URL = pathToFileURL(
	path.join(
		path.dirname( fileURLToPath( import.meta.url ) ),
		"..",
		"..",
		"build",
		"world",
		"outdoorRegionLedger.mjs"
	)
).href;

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
The game tree over the fixture root is the build's until cleanup.
================
*/
async function makeFixture() {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-stores-" ) );
	const publicRoot = path.join( root, "public" );
	const recordsRoot = path.join( root, "records" );
	layGameFile( root, "Map/object.ifo", 'JMXVOBJI1000\n1\n7 0x1 "res/fixture.bsr"\n' );
	const o2Bytes = Buffer.from( "fixture o2 bytes, never parsed (usage is cached)" );
	layGameFile( root, "Map/1/2.o2", o2Bytes );
	const geometryPath = layGameFile( root, "Map/res/fixture.bsr", "geometry generation A" );
	const restoreTree = installGameTree( root );
	const sector = {
		id: "0x0102",
		regionId: 0x0102,
		sectorX: 2,
		sectorY: 1,
		mapBasePath: "Map/1/2",
		navmeshPath: "Data/navmesh/nv_0102.nvm"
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
		buildGameTree().files( "Map/res" );
		const geometry = buildGameTree().read( "Map/res/fixture.bsr" );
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
		publicRoot,
		recordsRoot,
		builderHash: BUILDER,
		jobs: 1,
		buildObjectResources
	};
	return { root, publicRoot, recordsRoot, geometryPath, sector, calls, options, restoreTree };
}

/*
================
sectorFile

The file under a fixture root a sector's game path names.
================
*/
function sectorFile( fixture, sector, extension ) {
	return path.join( fixture.root, ...`${sector.mapBasePath}.${extension}`.split( "/" ) );
}

/*
================
cleanup
================
*/
async function cleanup( fixture ) {
	fixture.restoreTree();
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
		const meshPath = publishedFile( meshPublicPath, fixture.publicRoot );
		// The name hashes the newline form; the disk holds the gzip of
		// the newline-less published form, and no raw copy (#5038).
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
		assert.deepEqual( gunzipSync( await readFile( meshPath ) ), publishedMesh );
		assert.equal( existsSync( publicPathToFile( meshPublicPath, fixture.publicRoot ) ), false );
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
		const meshPathB = publishedFile( rebuilt.index.meshFiles[0].publicPath, fixture.publicRoot );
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
		assert.deepEqual( gunzipSync( await readFile( meshPathB ) ), publishedMeshB );

		// Corrupt the current mesh at the same size: its fingerprint no
		// longer stands, the store rebuilds, and the mesh is repaired
		// byte-for-byte.
		const corrupted = await readFile( meshPathB );
		corrupted[10] = corrupted[10] ^ 0xff;
		await writeFile( meshPathB, corrupted );
		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 3, "corrupt mesh must rebuild" );
		assert.deepEqual( gunzipSync( await readFile( meshPathB ) ), publishedMeshB );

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
		// previous build would have cached it (one placement). Laid
		// before the first build reads the tree.
		const sector2 = {
			id: "0x0103",
			regionId: 0x0103,
			sectorX: 3,
			sectorY: 1,
			mapBasePath: "Map/1/3",
			navmeshPath: "Data/navmesh/nv_0103.nvm"
		};
		const o2v1 = encodeO2( 1 );
		layGameFile( fixture.root, "Map/1/3.o2", o2v1 );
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
		await writeFile( sectorFile( fixture, sector2, "o2" ), encodeO2( 3 ) );
		await buildOutdoorSharedObjectResources( both );
		aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual( aggregate.counts, [ [ 7, 5 ] ], "delta +2 from the changed sector only" );

		// Sector2 leaves the world: its placements leave the aggregate.
		await buildOutdoorSharedObjectResources( fixture.options );
		aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual( aggregate.counts, [ [ 7, 2 ] ] );
		assert.deepEqual( Object.keys( aggregate.sectorHashes ), [ "0x0102" ] );

		// Sector2 returns with the same content it left with: it was
		// not in the previous aggregate, so nothing is subtracted
		// for it - its placements are simply added back.
		await buildOutdoorSharedObjectResources( both );
		aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual( aggregate.counts, [ [ 7, 5 ] ], "reintroduced sector adds, never subtracts first" );
		assert.deepEqual( Object.keys( aggregate.sectorHashes ).sort(), [ "0x0102", "0x0103" ] );
	} finally {
		await cleanup( fixture );
	}
});

test("an unchanged aggregate whose sector keys were written in another order commits nothing", async () => {
	const fixture = await makeFixture();
	try {
		const sector2 = {
			id: "0x0103",
			regionId: 0x0103,
			sectorX: 3,
			sectorY: 1,
			mapBasePath: "Map/1/3",
			navmeshPath: "Data/navmesh/nv_0103.nvm"
		};
		layGameFile( fixture.root, "Map/1/3.o2", encodeO2( 1 ) );
		const both = { ...fixture.options, sectors: [ fixture.sector, sector2 ] };
		await buildOutdoorSharedObjectResources( both );

		// Rewrite the stored aggregate with its sector keys reversed:
		// the same record, written in the order the region ledger's
		// appends (or concurrent establishment) can leave it.
		closeOutdoorActionStore( fixture.recordsRoot );
		let db = new DatabaseSync( path.join( fixture.recordsRoot, "outdoor-actions.sqlite" ) );
		const stored = JSON.parse(
			db.prepare( "SELECT value FROM meta WHERE key = 'objectUsageAggregate'" ).get().value
		);
		stored.sectorHashes = Object.fromEntries( Object.entries( stored.sectorHashes ).reverse() );
		const reversedText = JSON.stringify( stored );
		db.prepare( "UPDATE meta SET value = ? WHERE key = 'objectUsageAggregate'" ).run( reversedText );
		db.close();

		await buildOutdoorSharedObjectResources( both );
		closeOutdoorActionStore( fixture.recordsRoot );
		db = new DatabaseSync( path.join( fixture.recordsRoot, "outdoor-actions.sqlite" ) );
		const after = db.prepare( "SELECT value FROM meta WHERE key = 'objectUsageAggregate'" ).get().value;
		db.close();
		assert.equal( after, reversedText, "key order alone is not a change: the no-op build wrote nothing" );
	} finally {
		await cleanup( fixture );
	}
});

test("an inconsistent aggregate is reconstructed from verified rows, and commitSectorUsage keeps it consistent", async () => {
	const fixture = await makeFixture();
	try {
		await buildOutdoorSharedObjectResources( fixture.options );
		let aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual( aggregate.counts, [ [ 7, 2 ] ] );

		// A single-row commit outside a collection pass: the row and
		// the aggregate must keep describing the same generation.
		commitSectorUsage( fixture.recordsRoot, fixture.sector.id, {
			signature: `${BUILDER}:${sha256( Buffer.from( "sector bytes, generation nine" ) )}`,
			ids: [ [ 7, 9 ] ]
		} );
		aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual(
			aggregate.counts,
			[ [ 7, 9 ] ],
			"single-row commit adjusts the aggregate in its transaction"
		);
		assert.equal(
			aggregate.sectorHashes[fixture.sector.id],
			sha256( Buffer.from( "sector bytes, generation nine" ) )
		);

		// Corrupt the aggregate's recorded hash for the sector: the
		// row no longer verifies against it, so the next pass must
		// reconstruct the aggregate from the verified usage it
		// establishes (parsing the real .o2... the fixture's .o2 is
		// not parseable, so give the sector a real one first whose
		// row the collector trusts, then corrupt only the aggregate).
		const realO2 = encodeO2( 4 );
		await writeFile( sectorFile( fixture, fixture.sector, "o2" ), realO2 );
		commitSectorUsage( fixture.recordsRoot, fixture.sector.id, {
			signature: `${BUILDER}:${sha256( realO2 )}`,
			ids: [ [ 7, 4 ] ]
		} );
		closeOutdoorActionStore( fixture.recordsRoot );
		const db = new DatabaseSync( path.join( fixture.recordsRoot, "outdoor-actions.sqlite" ) );
		const row = db.prepare( "SELECT value FROM meta WHERE key = 'objectUsageAggregate'" ).get();
		const corrupted = JSON.parse( row.value );
		corrupted.sectorHashes[fixture.sector.id] = sha256( Buffer.from( "a hash no row verifies against" ) );
		corrupted.counts = [ [ 7, 111 ] ];
		db.prepare( "UPDATE meta SET value = ? WHERE key = 'objectUsageAggregate'" )
			.run( JSON.stringify( corrupted ) );
		db.close();

		await buildOutdoorSharedObjectResources( fixture.options );
		aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.deepEqual(
			aggregate.counts,
			[ [ 7, 4 ] ],
			"reconstructed from the verified row, not adjusted from 111"
		);
		assert.equal( aggregate.sectorHashes[fixture.sector.id], sha256( realO2 ) );
	} finally {
		await cleanup( fixture );
	}
});

test("a writer killed mid-delta leaves rows and aggregate in the same generation", async () => {
	const fixture = await makeFixture();
	try {
		await buildOutdoorSharedObjectResources( fixture.options );
		// The child rewrites the sector's row (and, in the same
		// transaction, the aggregate) back and forth; the parent
		// kills it mid-loop. Whichever generation won, the aggregate
		// must equal the sum of exactly the rows it names.
		const childPath = path.join( fixture.root, "delta-writer.mjs" );
		await writeFile(
			childPath,
			`
			import { commitSectorUsage, closeOutdoorActionStore } from ${JSON.stringify( LEDGER_URL )};
			const root = ${JSON.stringify( fixture.recordsRoot )};
			const sector = ${JSON.stringify( fixture.sector.id )};
			const builder = ${JSON.stringify( BUILDER )};
			let flip = false;
			console.log( "READY" );
			for ( let index = 0; index < 100000; index += 1 ) {
				flip = !flip;
				commitSectorUsage( root, sector, {
					signature: builder + ":" + (flip ? "a".repeat( 64 ) : "b".repeat( 64 )),
					ids: [ [ 7, flip ? 3 : 5 ] ]
				} );
			}
			closeOutdoorActionStore( root );
		`
		);
		const child = spawn( process.execPath, [ childPath ], { stdio: [ "ignore", "pipe", "pipe" ] } );
		await new Promise( ( resolve, reject ) => {
			child.stdout.once( "data", resolve );
			child.once( "exit", () => reject( new Error( "delta writer exited before READY" ) ) );
		} );
		// Let it commit some generations, then kill it mid-loop.
		await new Promise( ( resolve ) => setTimeout( resolve, 250 ) );
		child.kill( "SIGKILL" );
		const exit = await new Promise( ( resolve ) =>
			child.on( "exit", ( code, signal ) => resolve( { code, signal } ) )
		);
		assert.ok( child.killed, "the parent must have delivered the kill" );
		assert.notEqual( exit.code, 0, "the child must not have exited cleanly" );

		closeOutdoorActionStore( fixture.recordsRoot );
		const aggregate = readObjectUsageAggregate( fixture.recordsRoot );
		assert.ok( aggregate, "the aggregate survives the kill" );
		const db = new DatabaseSync( path.join( fixture.recordsRoot, "outdoor-actions.sqlite" ), { readOnly: true } );
		const counts = new Map();
		for ( const [sectorId, recordedHash] of Object.entries( aggregate.sectorHashes ) ) {
			const row = db.prepare( "SELECT * FROM sectorusage WHERE id = ?" ).get( sectorId );
			assert.ok( row, `aggregate names ${sectorId} but its row is gone` );
			assert.equal(
				row.signature,
				`${aggregate.builderHash}:${recordedHash}`,
				"row and aggregate in one generation"
			);
			for ( const [objectId, count] of JSON.parse( row.ids ) ) {
				counts.set( objectId, (counts.get( objectId ) ?? 0) + count );
			}
		}
		db.close();
		assert.deepEqual(
			aggregate.counts,
			[ ...counts ].sort( ( left, right ) => left[0] - right[0] ),
			"aggregate counts equal the rows it names after a mid-delta kill"
		);
	} finally {
		await cleanup( fixture );
	}
});

test("relocating the whole tree keeps reuse: file and directory reads resolve under the new root", async () => {
	const fixture = await makeFixture();
	const movedRoot = `${fixture.root}-moved`;
	try {
		const first = await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 1 );

		// The whole checkout moves - records, public tree, game
		// files - and the old location ceases to exist. Recorded
		// dependency identities are root-relative, so the moved
		// store still describes the moved sources, listings included.
		closeOutdoorActionStore( fixture.recordsRoot );
		await cp( fixture.root, movedRoot, { recursive: true } );
		await rm( fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
		const restoreMovedTree = installGameTree( movedRoot );
		const movedRecordsRoot = path.join( movedRoot, "records" );
		try {
			const movedOptions = {
				sectors: [ fixture.sector ],
				publicRoot: path.join( movedRoot, "public" ),
				recordsRoot: movedRecordsRoot,
				builderHash: BUILDER,
				jobs: 1,
				buildObjectResources: fixture.options.buildObjectResources
			};
			const started = performance.now();
			await buildOutdoorSharedObjectResources( movedOptions );
			const movedMs = performance.now() - started;
			assert.equal( fixture.calls.count, 1, "a relocated tree must reuse, not rebuild against the old root" );
			assert.ok(
				movedMs < SMOKE_BUDGET_MS,
				`relocated warm build ${movedMs.toFixed( 0 )}ms over the smoke budget`
			);

			// And a rebuild after relocation works against the moved
			// tree: the moved geometry changes, the store rebuilds,
			// and the new content-addressed mesh lands under the
			// moved public root with a new name.
			await writeFile(
				path.join( movedRoot, "Map", "res", "fixture.bsr" ),
				"geometry generation B, changed after the move"
			);
			const rebuilt = await buildOutdoorSharedObjectResources( movedOptions );
			assert.equal( fixture.calls.count, 2, "a change after relocation must rebuild" );
			assert.notEqual( rebuilt.index.meshFiles[0].sha256, first.index.meshFiles[0].sha256 );
			await stat( publishedFile( rebuilt.index.meshFiles[0].publicPath, movedOptions.publicRoot ) );
		} finally {
			restoreMovedTree();
			closeOutdoorActionStore( movedRecordsRoot );
		}
	} finally {
		await rm( movedRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
		await cleanup( fixture );
	}
});

test("a record whose reads carry the legacy extracted spelling still reuses", async () => {
	const fixture = await makeFixture();
	try {
		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 1 );

		// Re-spell the committed reads the way a record written before
		// laid reads were keyed by their game entry spelled them
		// (#5204 lane D): the file under the extracted tree, and its
		// folder listing likewise. Both resolve to the same game reads,
		// so the store the old record describes still stands.
		const record = readSharedRecord( fixture.recordsRoot, "object-index" );
		const legacy = record.references.map( ( reference ) => {
			if ( typeof reference !== "object" || reference === null || typeof reference.read !== "string" ) {
				return reference;
			}
			if ( reference.read.startsWith( "game:list:" ) ) {
				const folder = reference.read.slice( "game:list:".length ).replace( "/", "_extracted/" );
				return { ...reference, read: `list:extracted:${folder}` };
			}
			if ( reference.read.startsWith( "game:" ) ) {
				const file = reference.read.slice( "game:".length ).replace( "/", "_extracted/" );
				return { ...reference, read: `extracted:${file}` };
			}
			return reference;
		} );
		commitSharedRecord( fixture.recordsRoot, { ...record, references: legacy } );

		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 1, "legacy read keys resolve to the same game reads" );
	} finally {
		await cleanup( fixture );
	}
});

test("a record that kept a run-scratch read rebuilds once and never refuses it", async () => {
	const fixture = await makeFixture();
	try {
		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 1 );

		// Spell the record the way a build from before the lens
		// read-back ran untracked committed it: a read of the staging
		// file under that run's scratch folder, an absolute path - and
		// a stored digest standing in for the one that build computed
		// over a read set that included the staging file. The key
		// refusal must migrate the store, never stop on it (#5569).
		const record = readSharedRecord( fixture.recordsRoot, "object-index" );
		const scratch = path.join( fixture.root, "sro-lens-out-aBcDeF", "lens1.texture" );
		await mkdir( path.dirname( scratch ), { recursive: true } );
		await writeFile( scratch, "staged lens bytes" );
		commitSharedRecord( fixture.recordsRoot, {
			...record,
			inputDigest: sha256( Buffer.from( "the pre-fix digest", "utf8" ) ),
			references: [ ...record.references, { read: scratch } ]
		} );

		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 2, "the stale record rebuilds instead of refusing" );
		const rebuilt = readSharedRecord( fixture.recordsRoot, "object-index" );
		assert.ok(
			!rebuilt.references.some(
				( reference ) => typeof reference?.read === "string" && reference.read.includes( "sro-lens-out" )
			),
			"the rebuilt record carries no scratch read"
		);

		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 2, "the rebuilt record reuses" );
	} finally {
		await cleanup( fixture );
	}
});

test("a record that kept a settings document read rebuilds once and never refuses it", async () => {
	const fixture = await makeFixture();
	// The other checkout stands outside every scratch-shaped folder:
	// only the settings-document drop may spare its profile path.
	const otherCheckout = await mkdtemp( path.join( os.tmpdir(), "other-checkout-" ) );
	try {
		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 1 );

		// Spell the record the way a build from before the settings
		// stamps ran untracked committed it: a read of the shard
		// profile under another checkout, and a stored digest standing
		// in for the one that build computed over its read set. A step
		// keys settings by name, never by the table, so the store
		// migrates instead of stopping on the refused path (#5569).
		const record = readSharedRecord( fixture.recordsRoot, "object-index" );
		const profile = path.join( otherCheckout, "apps", "server", "config", "shard-settings.json" );
		commitSharedRecord( fixture.recordsRoot, {
			...record,
			inputDigest: sha256( Buffer.from( "the pre-fix digest", "utf8" ) ),
			references: [ ...record.references, { read: profile } ]
		} );

		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 2, "the stale record rebuilds instead of refusing" );

		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 2, "the rebuilt record reuses" );
	} finally {
		await rm( otherCheckout, { recursive: true, force: true } );
		await cleanup( fixture );
	}
});

test("a rebuild that rewrites a published file the last build read does not count as a foreign change", async () => {
	const fixture = await makeFixture();
	// This test's public tree stands under the generated root, as
	// production's does (CLIENT_PUBLIC_ROOT under GENERATED_ROOT): a
	// read of a published file keys "generated:", never an absolute
	// scratch path the key refusal refuses (#5569).
	await mkdir( generatedRoot, { recursive: true } );
	const publicRoot = await mkdtemp( path.join( generatedRoot, "sro-outdoor-public-" ) );
	try {
		fixture.options.publicRoot = publicRoot;
		// The builder reads one of its own published files and rewrites
		// it, as the resource builder reads the textures it publishes.
		const ownOutput = path.join( publicRoot, "assets", "world", "outdoor", "own-output.txt" );
		const build = fixture.options.buildObjectResources;
		fixture.options.buildObjectResources = async ( options ) => {
			await mkdir( path.dirname( ownOutput ), { recursive: true } );
			await readFile( ownOutput ).catch( () => null );
			await writeFile( ownOutput, `generation ${fixture.calls.count}` );
			return build( options );
		};
		await buildOutdoorSharedObjectResources( fixture.options );
		await writeFile( fixture.geometryPath, "geometry generation B" );
		await buildOutdoorSharedObjectResources( fixture.options );
		assert.equal( fixture.calls.count, 2 );
	} finally {
		await rm( publicRoot, { recursive: true, force: true } );
		await cleanup( fixture );
	}
});
