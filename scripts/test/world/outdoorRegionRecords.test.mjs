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
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	closeOutdoorActionStore,
	commitRegionRecord,
	lookupRegionAction,
	materializeBundle,
	readLegacyRegionLedger,
	readRegionRecords,
	regionOutputStands,
	restoreRegionFromStore,
	storeBundleBlob
} from "../../build/world/outdoorRegionLedger.mjs";

const LEDGER_URL = pathToFileURL( path.join( path.dirname( fileURLToPath( import.meta.url ) ), "..", "..", "build", "world", "outdoorRegionLedger.mjs" ) ).href;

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
================
*/
async function killChild( child ) {
	child.kill( "SIGKILL" );
	await new Promise( ( resolve ) => child.on( "exit", resolve ) );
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
		const child = await runChild( world, "materialize-b.mjs", `
			import { storeBundleBlob, materializeBundle } from ${JSON.stringify( LEDGER_URL )};
			const sha = await storeBundleBlob( ${JSON.stringify( world.recordsRoot )}, Buffer.from( ${JSON.stringify( world.bytesB.toString( "utf8" ) ) } ) );
			await materializeBundle( ${JSON.stringify( world.recordsRoot )}, sha, ${JSON.stringify( world.targetPath )} );
			console.log( "READY" );
			setTimeout( () => {}, 60000 );
		` );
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
		assert.equal( lookupRegionAction( world.recordsRoot, "r1", "builder-a", "inputs-builder-a" ).outputSha256, sha256( world.bytesA ) );

		const child = await runChild( world, "restore-a.mjs", `
			import { storeBundleBlob, materializeBundle } from ${JSON.stringify( LEDGER_URL )};
			const sha = await storeBundleBlob( ${JSON.stringify( world.recordsRoot )}, Buffer.from( ${JSON.stringify( world.bytesA.toString( "utf8" ) ) } ) );
			await materializeBundle( ${JSON.stringify( world.recordsRoot )}, sha, ${JSON.stringify( world.targetPath )} );
			console.log( "READY" );
			setTimeout( () => {}, 60000 );
		` );
		await killChild( child );
		// Killed between materializing A and committing A's record: the
		// current record is still B's and B's bytes were replaced.
		let records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.get( "r1" ).builderHash, "builder-b" );
		assert.equal( await regionOutputStands( records.get( "r1" ), world.targetPath ), false );

		// The return to A is a restore, not a rebuild: the blob store
		// alone brings A's exact bytes back and commits A's record.
		const restored = await restoreRegionFromStore( world.recordsRoot, "r1", "builder-a", "inputs-builder-a", world.targetPath );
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
		const restored = await restoreRegionFromStore( world.recordsRoot, "r1", "builder-a", "inputs-builder-a", world.targetPath );
		assert.ok( restored );
		assert.equal( sha256( await readFile( world.targetPath ) ), sha256( world.bytesA ) );
		// And back again, symmetrically.
		const back = await restoreRegionFromStore( world.recordsRoot, "r1", "builder-b", "inputs-builder-b", world.targetPath );
		assert.ok( back );
		assert.equal( sha256( await readFile( world.targetPath ) ), sha256( world.bytesB ) );
	} finally {
		await cleanup( world );
	}
});

test("a corrupted blob is detected, removed, and never materialized; restore reports the miss", async () => {
	const world = await makeWorld();
	try {
		await commitGeneration( world, "builder-a", world.bytesA );
		const blobPath = path.join( world.recordsRoot, "blobs", sha256( world.bytesA ) );
		await writeFile( blobPath, "corrupted blob bytes" );
		await assert.rejects( materializeBundle( world.recordsRoot, sha256( world.bytesA ), world.targetPath ), /does not hash to its name/ );
		// The corrupt blob is gone, so a later attempt rebuilds it
		// instead of tripping over it forever.
		await assert.rejects( stat( blobPath ), /ENOENT/ );
		assert.equal( await restoreRegionFromStore( world.recordsRoot, "r1", "builder-a", "inputs-builder-a", world.targetPath ), null );
		// The committed output itself was never touched by the attempt.
		assert.equal( sha256( await readFile( world.targetPath ) ), sha256( world.bytesA ) );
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
		const restored = await restoreRegionFromStore( world.recordsRoot, "r1", "builder-a", "inputs-builder-a", world.targetPath );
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
					id: `w${writer}-r${index}`, builderHash: "builder-a", inputDigest: "inputs",
					signature: "sig", sharedDigest: "shared", outputSha256: "0".repeat( 64 ),
					outputSize: 1, outputMtimeMs: 1, tiles: [], references: []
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
		const child = await runChild( world, "checkpoint-writer.mjs", `
			import { commitRegionRecord } from ${JSON.stringify( LEDGER_URL )};
			for ( let index = 0; ; index += 1 ) {
				if ( index === 5 ) console.log( "READY" );
				await commitRegionRecord( ${JSON.stringify( world.recordsRoot )}, {
					id: "k" + index, builderHash: "builder-a", inputDigest: "inputs",
					signature: "sig", sharedDigest: "shared", outputSha256: "0".repeat( 64 ),
					outputSize: 1, outputMtimeMs: 1, tiles: [], references: []
				} );
			}
		` );
		await killChild( child );
		// Whatever prefix of the loop committed, every record present is
		// a whole one (the store opened and read without error), and the
		// history rows match them one for one.
		const records = await readRegionRecords( world.recordsRoot );
		assert.ok( records.size > 0 );
		for ( const record of records.values() ) {
			assert.equal( record.builderHash, "builder-a" );
			assert.equal( lookupRegionAction( world.recordsRoot, record.id, "builder-a", "inputs" ).outputSha256, "0".repeat( 64 ) );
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
		const child = await runChild( world, "publish-shared.mjs", `
			import { publishBytesAtomically } from ${JSON.stringify( pathToFileURL( path.join( path.dirname( fileURLToPath( LEDGER_URL ) ), "..", "shared", "atomicPublish.mjs" ) ).href )};
			const bytes = Buffer.alloc( 256 * 1024 * 1024, 65 );
			const pending = publishBytesAtomically( ${JSON.stringify( storePath )}, bytes );
			console.log( "READY" );
			await pending;
			setTimeout( () => {}, 60000 );
		` );
		await killChild( child );
		assert.equal( await readFile( storePath, "utf8" ), "previous shared store" );
	} finally {
		await cleanup( world );
	}
});

test("legacy migration evidence: a readable legacy ledger is honoured, a corrupt one adopts nothing", async () => {
	const world = await makeWorld();
	try {
		const legacyPath = path.join( world.root, "legacy.json" );
		await writeFile( legacyPath, JSON.stringify( {
			version: 7,
			regions: { r1: [] },
			references: { r1: [] },
			inputs: { r1: "digest-a" },
			inputStats: { r1: "sig" }
		} ) );
		const legacy = await readLegacyRegionLedger( legacyPath );
		assert.equal( legacy.inputs.get( "r1" ), "digest-a" );

		await writeFile( legacyPath, "{ not json" );
		const corrupt = await readLegacyRegionLedger( legacyPath );
		assert.equal( corrupt.inputs.size, 0 );
	} finally {
		await cleanup( world );
	}
});
