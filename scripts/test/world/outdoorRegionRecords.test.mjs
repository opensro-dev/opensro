/*
===========================================================================

outdoorRegionRecords.test.mjs - outdoor region records under process kills

Real child processes, really killed (SIGKILL) at the transactional
boundaries of the outdoor builder (#4337): after a bundle is
materialized but before its record commits, during an A -> B -> A
restore, and while many writers commit at once. The assertions read
the actual bytes and hashes on disk afterwards - never a reported
cache hit. Fixture trees only; the one production-shaped check (a
builder run) lives in the benchmark, not here.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	closeOutdoorActionStore,
	commitRegionRecord,
	commitSectorUsage,
	commitSharedRecord,
	findStaleOutdoorRegions,
	fingerprintRegionReferences,
	lookupRegionAction,
	materializeBundle,
	openOutdoorActionStore,
	prepareRegionSharedContext,
	readRegionRecords,
	readSectorUsage,
	readSharedRecord,
	regionOutputStands,
	regionReferencesStand,
	restoreRegionFromStore,
	storeBundleBlob,
	withOutdoorPublicationLock
} from "../../build/world/outdoorRegionLedger.mjs";

import { installGameTree } from "./gameFiles.mjs";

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
const GAME_TREE_URL = pathToFileURL(
	path.join(
		path.dirname( fileURLToPath( import.meta.url ) ),
		"..",
		"..",
		"lib",
		"gameTree.mjs"
	)
).href;

// The publication lock covers the game tree's overlay roots: the
// file's tests lock a fixture tree, never the operator's client.
// Installed for the process; the lock-holder child installs the same
// root from GAME_FIXTURE_ROOT baked into its source.
const GAME_FIXTURE_ROOT = mkdtempSync( path.join( os.tmpdir(), "sro-outdoor-lock-tree-" ) );
installGameTree( GAME_FIXTURE_ROOT );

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
makeWorld

A records root, one target bundle path, and the two generations of
bundle bytes the kill tests move between.
================
*/
async function makeWorld() {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-kill-" ) );
	const recordsRoot = path.join( root, "records" );
	const targetPath = path.join( root, "public", "region-r1.json" );
	await mkdir( path.dirname( targetPath ), { recursive: true } );
	return {
		root,
		recordsRoot,
		targetPath,
		bytesA: Buffer.from( "bundle bytes, generation A" ),
		bytesB: Buffer.from( "bundle bytes, generation B, longer" )
	};
}

/*
================
recordFor

A complete record for these bytes under this builder, as the builder
commits it after materializing and verifying.
================
*/
async function recordFor( world, builderHash, bytes ) {
	const info = await stat( world.targetPath );
	return {
		id: "r1",
		builderHash,
		inputDigest: `inputs-${builderHash}`,
		signature: "sig",
		sharedDigest: "shared",
		outputSha256: sha256( bytes ),
		outputSize: info.size,
		outputMtimeMs: info.mtimeMs,
		tiles: [],
		references: []
	};
}

/*
================
commitGeneration

The builder's commit sequence for one generation, whole: store the
blob, materialize it, then commit the record.
================
*/
async function commitGeneration( world, builderHash, bytes ) {
	const sha = await storeBundleBlob( world.recordsRoot, bytes );
	await materializeBundle( world.recordsRoot, sha, world.targetPath );
	await commitRegionRecord( world.recordsRoot, await recordFor( world, builderHash, bytes ) );
}

/*
================
runChild

Spawn a child running `source` (an .mjs beside the fixture), resolving
with its stdout once it prints READY; the caller kills it.
================
*/
async function runChild( world, name, source ) {
	const childPath = path.join( world.root, name );
	await writeFile( childPath, source );
	const child = spawn( process.execPath, [ childPath ], { stdio: [ "ignore", "pipe", "pipe" ] } );
	child.stderr.on( "data", ( chunk ) => process.stderr.write( chunk ) );
	await new Promise( ( resolve, reject ) => {
		child.stdout.on( "data", ( chunk ) => {
			if ( chunk.toString( "utf8" ).includes( "READY" ) ) resolve();
		} );
		child.on( "exit", ( code ) => reject( new Error( `child exited ${code} before READY` ) ) );
	} );
	return child;
}

/*
================
killChild

Kill a child that has printed READY (its checkpoint) and prove the
kill landed there: the parent delivered SIGKILL and the child did
not exit cleanly. A child that failed on its own, or that ran to
completion, cannot masquerade as a checkpoint kill.
================
*/
async function killChild( child ) {
	const sent = child.kill( "SIGKILL" );
	const exit = await new Promise( ( resolve ) =>
		child.on( "exit", ( code, signal ) => resolve( { code, signal } ) )
	);
	assert.ok( sent && child.killed, "the parent must deliver SIGKILL to the checkpointed child" );
	assert.notEqual( exit.code, 0, `child exited cleanly (${exit.code}/${exit.signal}) instead of being killed` );
	return exit;
}

/*
================
cleanup
================
*/
async function cleanup( world ) {
	closeOutdoorActionStore( world.recordsRoot );
	await rm( world.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
}

test("kill after materialization, before record commit: the old record stands and the new bytes are not believed", async () => {
	const world = await makeWorld();
	try {
		await commitGeneration( world, "builder-a", world.bytesA );
		const child = await runChild(
			world,
			"materialize-b.mjs",
			`
			import { storeBundleBlob, materializeBundle } from ${JSON.stringify( LEDGER_URL )};
			const sha = await storeBundleBlob( ${JSON.stringify( world.recordsRoot )}, Buffer.from( ${
				JSON.stringify( world.bytesB.toString( "utf8" ) )
			} ) );
			await materializeBundle( ${JSON.stringify( world.recordsRoot )}, sha, ${
				JSON.stringify( world.targetPath )
			} );
			console.log( "READY" );
			setTimeout( () => {}, 60000 );
		`
		);
		await killChild( child );

		// The output really is generation B on disk now...
		const onDisk = await readFile( world.targetPath );
		assert.equal( sha256( onDisk ), sha256( world.bytesB ) );
		// ...but the only committed record is still generation A's, and
		// it does not vouch for those bytes: the region must rebuild or
		// restore, never reuse.
		const records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.get( "r1" ).builderHash, "builder-a" );
		assert.equal( records.get( "r1" ).outputSha256, sha256( world.bytesA ) );
		assert.equal( await regionOutputStands( records.get( "r1" ), world.targetPath ), false );
	} finally {
		await cleanup( world );
	}
});

test("A -> B -> kill during A's restore -> A completes from the blob store, hashes verified", async () => {
	const world = await makeWorld();
	try {
		await commitGeneration( world, "builder-a", world.bytesA );
		await commitGeneration( world, "builder-b", world.bytesB );
		// Both generations are history now; B is current.
		assert.equal(
			lookupRegionAction( world.recordsRoot, "r1", "builder-a", "inputs-builder-a" ).outputSha256,
			sha256( world.bytesA )
		);

		const child = await runChild(
			world,
			"restore-a.mjs",
			`
			import { storeBundleBlob, materializeBundle } from ${JSON.stringify( LEDGER_URL )};
			const sha = await storeBundleBlob( ${JSON.stringify( world.recordsRoot )}, Buffer.from( ${
				JSON.stringify( world.bytesA.toString( "utf8" ) )
			} ) );
			await materializeBundle( ${JSON.stringify( world.recordsRoot )}, sha, ${
				JSON.stringify( world.targetPath )
			} );
			console.log( "READY" );
			setTimeout( () => {}, 60000 );
		`
		);
		await killChild( child );
		// Killed between materializing A and committing A's record: the
		// current record is still B's and B's bytes were replaced.
		let records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.get( "r1" ).builderHash, "builder-b" );
		assert.equal( await regionOutputStands( records.get( "r1" ), world.targetPath ), false );

		// The return to A is a restore, not a rebuild: the blob store
		// alone brings A's exact bytes back and commits A's record.
		const restored = await restoreRegionFromStore(
			world.recordsRoot,
			"r1",
			"builder-a",
			"inputs-builder-a",
			world.targetPath,
			{ commit: true }
		);
		assert.ok( restored );
		assert.equal( sha256( await readFile( world.targetPath ) ), sha256( world.bytesA ) );
		records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.get( "r1" ).builderHash, "builder-a" );
		assert.equal( await regionOutputStands( records.get( "r1" ), world.targetPath ), true );
	} finally {
		await cleanup( world );
	}
});

test("A -> B -> A with both builds completed reuses A's committed action", async () => {
	const world = await makeWorld();
	try {
		await commitGeneration( world, "builder-a", world.bytesA );
		await commitGeneration( world, "builder-b", world.bytesB );
		const restored = await restoreRegionFromStore(
			world.recordsRoot,
			"r1",
			"builder-a",
			"inputs-builder-a",
			world.targetPath
		);
		assert.ok( restored );
		assert.equal( sha256( await readFile( world.targetPath ) ), sha256( world.bytesA ) );
		// And back again, symmetrically.
		const back = await restoreRegionFromStore(
			world.recordsRoot,
			"r1",
			"builder-b",
			"inputs-builder-b",
			world.targetPath
		);
		assert.ok( back );
		assert.equal( sha256( await readFile( world.targetPath ) ), sha256( world.bytesB ) );
	} finally {
		await cleanup( world );
	}
});

test("a corrupted blob is never materialized; restore reports the miss and known bytes repair it", async () => {
	const world = await makeWorld();
	try {
		await commitGeneration( world, "builder-a", world.bytesA );
		const blobPath = path.join( world.recordsRoot, "blobs", sha256( world.bytesA ) );
		await writeFile( blobPath, "corrupted blob bytes" );
		await assert.rejects(
			materializeBundle( world.recordsRoot, sha256( world.bytesA ), world.targetPath ),
			/does not hash to its name/
		);
		// The corrupt blob is not unlinked (another writer may have just
		// repaired it) and never laid down: restore reports the miss.
		assert.equal(
			await restoreRegionFromStore( world.recordsRoot, "r1", "builder-a", "inputs-builder-a", world.targetPath ),
			null
		);
		// The committed output itself was never touched by the attempt.
		assert.equal( sha256( await readFile( world.targetPath ) ), sha256( world.bytesA ) );
		// Storing the known bytes repairs the blob under its name.
		await storeBundleBlob( world.recordsRoot, world.bytesA );
		assert.equal( sha256( await readFile( blobPath ) ), sha256( world.bytesA ) );
		const restored = await restoreRegionFromStore(
			world.recordsRoot,
			"r1",
			"builder-a",
			"inputs-builder-a",
			world.targetPath
		);
		assert.ok( restored );
	} finally {
		await cleanup( world );
	}
});

test("a damaged materialization is restored from the committed blob with zero importer work", async () => {
	const world = await makeWorld();
	try {
		await commitGeneration( world, "builder-a", world.bytesA );
		await writeFile( world.targetPath, "torn bundle written by a dying process" );
		const records = await readRegionRecords( world.recordsRoot );
		assert.equal( await regionOutputStands( records.get( "r1" ), world.targetPath ), false );
		const restored = await restoreRegionFromStore(
			world.recordsRoot,
			"r1",
			"builder-a",
			"inputs-builder-a",
			world.targetPath
		);
		assert.ok( restored );
		assert.equal( sha256( await readFile( world.targetPath ) ), sha256( world.bytesA ) );
	} finally {
		await cleanup( world );
	}
});

test("concurrent workers commit independently: no record is torn, none is lost", async () => {
	const world = await makeWorld();
	try {
		// The builder's shape: many async region workers in one process
		// committing as each region finishes. Every commit lands whole.
		const commits = [];
		for ( let writer = 0; writer < 8; writer += 1 ) {
			for ( let index = 0; index < 25; index += 1 ) {
				commits.push( commitRegionRecord( world.recordsRoot, {
					id: `w${writer}-r${index}`,
					builderHash: "builder-a",
					inputDigest: "inputs",
					signature: "sig",
					sharedDigest: "shared",
					outputSha256: "0".repeat( 64 ),
					outputSize: 1,
					outputMtimeMs: 1,
					tiles: [],
					references: []
				} ) );
			}
		}
		await Promise.all( commits );
		const records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.size, 200 );
	} finally {
		await cleanup( world );
	}
});

test("a writer killed mid-checkpointing leaves only whole committed records", async () => {
	const world = await makeWorld();
	try {
		const child = await runChild(
			world,
			"checkpoint-writer.mjs",
			`
			import { commitRegionRecord } from ${JSON.stringify( LEDGER_URL )};
			for ( let index = 0; ; index += 1 ) {
				if ( index === 5 ) console.log( "READY" );
				await commitRegionRecord( ${JSON.stringify( world.recordsRoot )}, {
					id: "k" + index, builderHash: "builder-a", inputDigest: "inputs",
					signature: "sig", sharedDigest: "shared", outputSha256: "0".repeat( 64 ),
					outputSize: 1, outputMtimeMs: 1, tiles: [], references: []
				} );
			}
		`
		);
		await killChild( child );
		// Whatever prefix of the loop committed, every record present is
		// a whole one (the store opened and read without error), and the
		// history rows match them one for one.
		const records = await readRegionRecords( world.recordsRoot );
		assert.ok( records.size > 0 );
		for ( const record of records.values() ) {
			assert.equal( record.builderHash, "builder-a" );
			assert.equal(
				lookupRegionAction( world.recordsRoot, record.id, "builder-a", "inputs" ).outputSha256,
				"0".repeat( 64 )
			);
		}
	} finally {
		await cleanup( world );
	}
});

test("an interrupted shared-store publication leaves the previous store whole", async () => {
	const world = await makeWorld();
	try {
		const storePath = path.join( world.root, "public", "shared.json" );
		await writeFile( storePath, "previous shared store" );
		const child = await runChild(
			world,
			"publish-shared.mjs",
			`
			import { publishBytesAtomically } from ${
				JSON.stringify(
					pathToFileURL(
						path.join( path.dirname( fileURLToPath( LEDGER_URL ) ), "..", "shared", "atomicPublish.mjs" )
					).href
				)
			};
			const bytes = Buffer.alloc( 256 * 1024 * 1024, 65 );
			const pending = publishBytesAtomically( ${JSON.stringify( storePath )}, bytes );
			console.log( "READY" );
			await pending;
			setTimeout( () => {}, 60000 );
		`
		);
		await killChild( child );
		assert.equal( await readFile( storePath, "utf8" ), "previous shared store" );
	} finally {
		await cleanup( world );
	}
});

test("two processes materializing the same target leave exactly one whole generation", async () => {
	const world = await makeWorld();
	try {
		const atomicUrl = pathToFileURL( path.join(
			path.dirname( fileURLToPath( LEDGER_URL ) ),
			"..",
			"shared",
			"atomicPublish.mjs"
		) ).href;
		const childSource = ( fill ) => `
			import { publishBytesAtomically } from ${JSON.stringify( atomicUrl )};
			const bytes = Buffer.alloc( 1024 * 1024, ${fill} );
			for ( let round = 0; round < 25; round += 1 ) {
				await publishBytesAtomically( ${JSON.stringify( world.targetPath )}, bytes );
			}
		`;
		const children = [ 65, 66 ].map( async ( fill, index ) => {
			const childPath = path.join( world.root, `materialize-${index}.mjs` );
			await writeFile( childPath, childSource( fill ) );
			const child = spawn( process.execPath, [ childPath ], { stdio: [ "ignore", "pipe", "pipe" ] } );
			child.stderr.on( "data", ( chunk ) => process.stderr.write( chunk ) );
			await new Promise( ( resolve, reject ) => {
				child.on( "exit", ( code ) => code === 0 ? resolve() : reject( new Error( `child exited ${code}` ) ) );
			} );
		} );
		await Promise.all( children );

		// Whichever writer renamed last, the file holds one complete
		// generation - never an interleave of the two temp streams.
		const bytes = await readFile( world.targetPath );
		assert.equal( bytes.length, 1024 * 1024 );
		assert.ok( bytes.every( ( byte ) => byte === bytes[0] ) );
	} finally {
		await cleanup( world );
	}
});

test("a restore with commit withheld materializes bytes but commits no record", async () => {
	const world = await makeWorld();
	try {
		await commitGeneration( world, "builder-a", world.bytesA );
		await commitGeneration( world, "builder-b", world.bytesB );
		await writeFile( world.targetPath, "damaged" );

		// The builder validates the restored action's dependencies
		// before committing: until it does, the current record is
		// still B's, and a crash here leaves B's record standing.
		const restored = await restoreRegionFromStore(
			world.recordsRoot,
			"r1",
			"builder-a",
			"inputs-builder-a",
			world.targetPath,
			{ commit: false }
		);
		assert.equal( restored.builderHash, "builder-a" );
		assert.deepEqual( await readFile( world.targetPath ), world.bytesA );
		let records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.get( "r1" ).builderHash, "builder-b" );

		await commitRegionRecord( world.recordsRoot, restored );
		records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.get( "r1" ).builderHash, "builder-a" );
	} finally {
		await cleanup( world );
	}
});

test("shared records and sector usage round-trip under their own keys", async () => {
	const world = await makeWorld();
	try {
		assert.equal( readSharedRecord( world.recordsRoot, "render-assets" ), null );
		commitSharedRecord( world.recordsRoot, {
			kind: "render-assets",
			builderHash: "builder-a",
			inputDigest: "deps-a",
			outputSha256: "hash-a",
			references: [ { path: "/assets/x.json", sha256: "hash-a", size: 3, mtimeMs: 1 } ]
		} );
		const record = readSharedRecord( world.recordsRoot, "render-assets" );
		assert.equal( record.inputDigest, "deps-a" );
		assert.equal( record.references[0].path, "/assets/x.json" );
		assert.equal( readSharedRecord( world.recordsRoot, "object-index" ), null );

		assert.equal( readSectorUsage( world.recordsRoot, "r1" ), null );
		commitSectorUsage( world.recordsRoot, "r1", { signature: "10:20", ids: [ [ 7, 2 ], [ 9, 1 ] ] } );
		assert.deepEqual( readSectorUsage( world.recordsRoot, "r1" ), {
			signature: "10:20",
			ids: [ [ 7, 2 ], [ 9, 1 ] ]
		} );
	} finally {
		await cleanup( world );
	}
});

test("the action store carries an explicit schema version after migration", async () => {
	const world = await makeWorld();
	try {
		const { db } = openOutdoorActionStore( world.recordsRoot );
		assert.equal( db.prepare( "PRAGMA user_version" ).get().user_version, 1 );
		const tables = db.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
		).all().map( ( row ) => row.name );
		assert.deepEqual( tables, [ "history", "meta", "regions", "sectorusage", "shared" ] );
	} finally {
		await cleanup( world );
	}
});

test("the publication lock is re-entrant for its owner and refuses divergent nested roots", async () => {
	const world = await makeWorld();
	try {
		const roots = { recordsRoot: world.recordsRoot, publicRoot: path.join( world.root, "public" ) };
		const result = await withOutdoorPublicationLock( roots, async () => {
			const nested = await withOutdoorPublicationLock( roots, async () => "nested-ok" );
			await assert.rejects(
				withOutdoorPublicationLock(
					{ recordsRoot: path.join( world.root, "other-records" ), publicRoot: roots.publicRoot },
					async () => "unreachable"
				),
				/different publication roots/
			);
			return nested;
		} );
		assert.equal( result, "nested-ok" );
	} finally {
		await cleanup( world );
	}
});

test("a second process holding the publication lock excludes this one until it dies", async () => {
	const world = await makeWorld();
	const publicRoot = path.join( world.root, "public" );
	const childPath = path.join( world.root, "lock-holder.mjs" );
	await writeFile(
		childPath,
		`
		import { withOutdoorPublicationLock } from ${JSON.stringify( LEDGER_URL )};
		import { createGameTree, useBuildGameTree } from ${JSON.stringify( GAME_TREE_URL )};
		useBuildGameTree( createGameTree( { archiveRoot: null, overlays: [ ${
			JSON.stringify( GAME_FIXTURE_ROOT )
		} ] } ) );
		await withOutdoorPublicationLock(
			{ recordsRoot: ${JSON.stringify( world.recordsRoot )}, publicRoot: ${JSON.stringify( publicRoot )} },
			async () => {
				console.log( "READY" );
				await new Promise( ( resolve ) => setTimeout( resolve, 30000 ) );
			} );
	`
	);
	const child = spawn( process.execPath, [ childPath ], { stdio: [ "ignore", "pipe", "pipe" ] } );
	try {
		await new Promise( ( resolve, reject ) => {
			child.stdout.once( "data", resolve );
			child.once( "exit", () => reject( new Error( "lock holder exited early" ) ) );
		} );
		await assert.rejects(
			withOutdoorPublicationLock( { recordsRoot: world.recordsRoot, publicRoot }, async () => "unreachable" ),
			/locked|busy/i
		);
		child.kill( "SIGKILL" );
		await new Promise( ( resolve ) => child.once( "exit", resolve ) );
		// Process death releases the lock: no stale pid file to break.
		assert.equal(
			await withOutdoorPublicationLock(
				{ recordsRoot: world.recordsRoot, publicRoot },
				async () => "after-death"
			),
			"after-death"
		);
	} finally {
		child.kill( "SIGKILL" );
		await cleanup( world );
	}
});

test("a store stamped version 1 with an earlier schema is migrated by shape, not by stamp", async () => {
	const world = await makeWorld();
	try {
		// An earlier schema, falsely stamped current: regions without
		// the input columns the current code inserts. CREATE TABLE IF
		// NOT EXISTS alone would leave it broken; the migration must
		// inspect the shape and add what is missing, transactionally.
		openOutdoorActionStore( world.recordsRoot );
		closeOutdoorActionStore( world.recordsRoot );
		const legacy = new DatabaseSync( path.join( world.recordsRoot, "outdoor-actions.sqlite" ) );
		legacy.exec( `
			DROP TABLE regions;
			CREATE TABLE regions ( id TEXT PRIMARY KEY, builderHash TEXT, outputSha256 TEXT );
			INSERT INTO regions ( id, builderHash, outputSha256 ) VALUES ( 'legacy', 'builder-0', 'beef' );
			PRAGMA user_version = 1;
		` );
		legacy.close();

		await writeFile( world.targetPath, world.bytesA );
		await commitGeneration( world, "builder-a", world.bytesA );
		const records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.get( "r1" ).builderHash, "builder-a" );
		assert.equal( records.get( "legacy" ).builderHash, "builder-0", "pre-migration rows survive" );
		const reopened = openOutdoorActionStore( world.recordsRoot );
		assert.equal( reopened.db.prepare( "PRAGMA user_version" ).get().user_version, 1 );
		const columns = reopened.db.prepare( "PRAGMA table_info(regions)" ).all().map( ( row ) => row.name );
		assert.ok( columns.includes( "inputDigest" ) && columns.includes( "sharedDigest" ) );
	} finally {
		await cleanup( world );
	}
});

test("the reference digest cache never caches failure and heals across a repair", async () => {
	const world = await makeWorld();
	try {
		const publicRoot = path.join( world.root, "public" );
		const reference = "/assets/world/outdoor/fixture-texture.bin";
		const file = path.join( publicRoot, "assets", "world", "outdoor", "fixture-texture.bin" );
		await mkdir( path.dirname( file ), { recursive: true } );
		const cache = new Map();

		// Missing: fingerprinting throws, and the failure is not
		// cached - restoring the file lets the same cache succeed and
		// commit the restored bytes' fingerprint.
		await assert.rejects( fingerprintRegionReferences( [ reference ], publicRoot, cache ), /ENOENT/ );
		await writeFile( file, "texture bytes A" );
		const digests = await fingerprintRegionReferences( [ reference ], publicRoot, cache );
		assert.equal( digests[0][1], sha256( Buffer.from( "texture bytes A" ) ) );

		// The builder's repair sequence in one run: validation meets
		// the corrupted bytes and caches their hash, the build repairs
		// the file, and validation runs again. The cached corrupted
		// hash must not keep failing the region after its repair.
		const record = { references: [ reference ], referenceDigests: digests };
		const runCache = new Map();
		await writeFile( file, "texture bytes B" );
		assert.equal( await regionReferencesStand( record, publicRoot, runCache ), false );
		await writeFile( file, "texture bytes A" );
		assert.equal( await regionReferencesStand( record, publicRoot, runCache ), true );

		// And the reverse direction: a cache primed with the good
		// bytes must not keep accepting the file after it is
		// corrupted. Entries follow the file's generation (its
		// publication token), not the moment they were taken.
		assert.equal( await regionReferencesStand( record, publicRoot, cache ), true );
		await writeFile( file, "texture bytes B" );
		assert.equal( await regionReferencesStand( record, publicRoot, cache ), false );
	} finally {
		await cleanup( world );
	}
});

test("a same-size rewrite that restores the pinned mtime is corruption to a primed cache too", async () => {
	const world = await makeWorld();
	try {
		const publicRoot = path.join( world.root, "public" );
		const reference = "/assets/world/outdoor/fixture-texture.bin";
		const file = path.join( publicRoot, "assets", "world", "outdoor", "fixture-texture.bin" );
		await mkdir( path.dirname( file ), { recursive: true } );
		const cache = new Map();
		const pinned = new Date( "2020-01-02T03:04:05.000Z" );

		// AAAA on disk with its mtime pinned; the cache is primed
		// with AAAA's digest, exactly as a commit-time fingerprint
		// primes it.
		await writeFile( file, "AAAA" );
		await utimes( file, pinned, pinned );
		const digests = await fingerprintRegionReferences( [ reference ], publicRoot, cache );
		assert.equal( digests[0][1], sha256( Buffer.from( "AAAA" ) ) );
		const record = { references: [ reference ], referenceDigests: digests };
		assert.equal( await regionReferencesStand( record, publicRoot, cache ), true );

		// BBBB over it in place, same size, the pinned mtime
		// restored: inode, size, mtime (and ctime on Windows, which
		// is the creation time) are all unchanged, so no stat token
		// can tell the generations apart. Validation must settle it
		// by content - with the primed cache exactly as with a fresh
		// one.
		await writeFile( file, "BBBB" );
		await utimes( file, pinned, pinned );
		const after = await stat( file );
		assert.equal( after.size, 4 );
		assert.equal( after.mtimeMs, pinned.getTime() );
		assert.equal( await regionReferencesStand( record, publicRoot, cache ), false );
		assert.equal( await regionReferencesStand( record, publicRoot, new Map() ), false );
	} finally {
		await cleanup( world );
	}
});

test("a region record with no shared dependency identity is never committed", async () => {
	const world = await makeWorld();
	try {
		await writeFile( world.targetPath, world.bytesA );
		const record = await recordFor( world, "builder-a", world.bytesA );
		await assert.rejects(
			commitRegionRecord( world.recordsRoot, { ...record, sharedDigest: null } ),
			/no shared dependency identity/
		);
		await assert.rejects(
			commitRegionRecord( world.recordsRoot, { ...record, sharedDigest: "" } ),
			/no shared dependency identity/
		);
		assert.equal( (await readRegionRecords( world.recordsRoot )).size, 0 );
	} finally {
		await cleanup( world );
	}
});

test("a prepared context binds to its action and to the producer generation of the tree", async () => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-prepared-binding-" ) );
	const recordsRoot = path.join( root, "records" );
	const publicRoot = path.join( root, "public" );
	// The tree's one overlay root stands in for a variant's extracted
	// tree: its variant stamp is the producer generation.
	const treeRoot = path.join( root, "variant", "extracted" );
	await mkdir( treeRoot, { recursive: true } );
	const restoreTree = installGameTree( treeRoot );
	const roots = { recordsRoot, publicRoot };
	const consume = ( preparedSharedContext ) =>
		findStaleOutdoorRegions( {
			recordsRoot,
			publicRoot,
			sectors: [],
			builderHash: "parser-a",
			preparedSharedContext
		} );
	const prepare = () => prepareRegionSharedContext( recordsRoot, publicRoot, [], "parser-a" );
	try {
		// Established and consumed in one action: accepted.
		let carried = null;
		await withOutdoorPublicationLock( roots, async () => {
			carried = await prepare();
			await consume( carried );
		} );

		// Carried into a later action over the same, unchanged tree: refused.
		await withOutdoorPublicationLock( roots, async () => {
			await assert.rejects( consume( carried ), /not this action's verified generation/ );
		} );

		// The producer rewrote the tree inside the action: refused.
		await withOutdoorPublicationLock( roots, async () => {
			const context = await prepare();
			const stamp = path.join( root, "variant", ".state", "variant-stamp.json" );
			await mkdir( path.dirname( stamp ), { recursive: true } );
			await writeFile( stamp, "{}" );
			await assert.rejects( consume( context ), /not this action's verified generation/ );
		} );
	} finally {
		restoreTree();
		closeOutdoorActionStore( recordsRoot );
		await rm( root, { recursive: true, force: true } );
	}
});
