/*
===========================================================================

outdoorInputSetKey.test.mjs - the outdoor reuse check's whole-set key and records

#4337 item 35: findStaleOutdoorRegions hashed every region's inputs on
every build (3860 regions) even when all were reused. These tests pin
the set record and directory probe that replace that, and the rule
that a matching set record never vouches on its own: every region's
record must exist under this builder and its output must stand, or
the region is named. Fixture trees only - no retail data.

===========================================================================
*/
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { publicPathToFile } from "../../build/shared/assetPaths.mjs";
import {
	OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
	OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH
} from "../../build/world/constants.mjs";
import {
	closeOutdoorActionStore,
	commitRegionRecord,
	findStaleOutdoorRegions,
	openOutdoorActionStore,
	outdoorInputDirectories,
	outdoorInputSetKey,
	outdoorRegionInputDigest,
	outdoorRegionInputSignature,
	outdoorSharedInputDigest,
	probeDirectoryStats,
	readRegionRecords,
	writeOutdoorSetRecord
} from "../../build/world/outdoorRegionLedger.mjs";

const FIXTURE_BUILDER = "fixture-builder-a";
const OTHER_BUILDER = "fixture-builder-b";

/*
================
bundlePath

The public bundle file a fixture sector's record describes.
================
*/
function bundlePath( world, sector ) {
	return publicPathToFile( `/assets/world/outdoor/regions/region-${sector.id}.json`, world.publicRoot );
}

/*
================
makeFixtureWorld

A three-sector world in a temp tree: each sector's four input files
under Map_extracted, the shared inputs outdoorSharedInputDigest reads,
a records root of its own, and a written bundle per sector. Nothing
here touches the retail extraction.
================
*/
async function makeFixtureWorld() {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-setkey-" ) );
	const extractedRoot = path.join( root, "extracted" );
	const mapRoot = path.join( extractedRoot, "Map_extracted" );
	const publicRoot = path.join( root, "public" );
	await mkdir( mapRoot, { recursive: true } );
	await writeFile( path.join( mapRoot, "object.ifo" ), "objects" );
	await writeFile( path.join( mapRoot, "tile2d.ifo" ), "tiles" );
	await writeFile( path.join( mapRoot, "layerobject.json" ), "{}" );
	for ( const publicPath of [ OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH, OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH ] ) {
		const file = publicPathToFile( publicPath, publicRoot );
		await mkdir( path.dirname( file ), { recursive: true } );
		await writeFile( file, "{}" );
	}
	const sectors = [];
	for ( const id of [ "r1", "r2", "r3" ] ) {
		const mapBasePath = path.join( mapRoot, `sector-${id}` );
		for ( const suffix of [ ".m", ".t", ".o2" ] ) {
			await writeFile( `${mapBasePath}${suffix}`, `${id}${suffix} bytes` );
		}
		const navmeshPath = `${mapBasePath}.nvm`;
		await writeFile( navmeshPath, `${id} navmesh` );
		sectors.push( { id, mapBasePath, navmeshPath } );
	}
	const world = { root, extractedRoot, publicRoot, sectors, recordsRoot: path.join( root, "records" ) };
	await mkdir( world.recordsRoot, { recursive: true } );
	for ( const sector of sectors ) {
		const file = bundlePath( world, sector );
		await mkdir( path.dirname( file ), { recursive: true } );
		await writeFile( file, `${sector.id} bundle bytes` );
	}
	return world;
}

/*
================
primeFixtureRecords

Commit the records a full build would: every sector's digest, stat
signature and output stat under FIXTURE_BUILDER, then the set record
over them, directories included.
================
*/
async function primeFixtureRecords( world, builderHash = FIXTURE_BUILDER ) {
	const sharedDigest = await outdoorSharedInputDigest( world.extractedRoot, world.publicRoot );
	const signatures = new Map();
	for ( const sector of world.sectors ) {
		const signature = await outdoorRegionInputSignature( sector );
		signatures.set( sector.id, signature );
		const info = await stat( bundlePath( world, sector ) );
		const bytes = await readFile( bundlePath( world, sector ) );
		await commitRegionRecord( world.recordsRoot, {
			id: sector.id,
			builderHash,
			inputDigest: await outdoorRegionInputDigest( sector, sharedDigest ),
			signature,
			sharedDigest,
			outputSha256: createHash( "sha256" ).update( bytes ).digest( "hex" ),
			outputSize: info.size,
			outputMtimeMs: info.mtimeMs,
			tiles: [],
			references: []
		} );
	}
	await writeOutdoorSetRecord( world.recordsRoot, {
		builderHash,
		sharedDigest,
		setKey: outdoorInputSetKey( builderHash, sharedDigest, signatures ),
		directories: await probeDirectoryStats( outdoorInputDirectories( world.sectors ) )
	} );
	return sharedDigest;
}

/*
================
countingDigest

The regionDigest seam findStaleOutdoorRegions takes, counting each call:
the per-region work the whole-set key exists to skip.
================
*/
function countingDigest( counter ) {
	return async ( sector, sharedDigest ) => {
		counter.calls += 1;
		return outdoorRegionInputDigest( sector, sharedDigest );
	};
}

/*
================
checkFixture

findStaleOutdoorRegions over the fixture world with a counting digest.
================
*/
function checkFixture( world, counter, builderHash = FIXTURE_BUILDER ) {
	return findStaleOutdoorRegions( {
		extractedRoot: world.extractedRoot,
		publicRoot: world.publicRoot,
		sectors: world.sectors,
		jobs: 1,
		recordsRoot: world.recordsRoot,
		builderHash,
		regionDigest: countingDigest( counter )
	} );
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

test("an unchanged input set is vouched with no per-region digest call", async () => {
	const world = await makeFixtureWorld();
	try {
		const sharedDigest = await primeFixtureRecords( world );
		const records = await readRegionRecords( world.recordsRoot );
		assert.equal( records.size, world.sectors.length );
		assert.equal( records.get( "r1" ).sharedDigest, sharedDigest );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [] );
		assert.equal( counter.calls, 0 );
	} finally {
		await cleanup( world );
	}
});

test("one moved region is the only region re-hashed and the only one named stale", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		const moved = world.sectors[1];
		await writeFile( `${moved.mapBasePath}.m`, "r2.m bytes, rewritten longer" );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r2" ] );
		assert.equal( counter.calls, 1 );
	} finally {
		await cleanup( world );
	}
});

test("a shared input moving re-hashes every region under the new shared digest", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		await writeFile( path.join( world.extractedRoot, "Map_extracted", "object.ifo" ), "objects, renumbered" );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r1", "r2", "r3" ] );
		assert.equal( counter.calls, 3 );
	} finally {
		await cleanup( world );
	}
});

test("a content change preserving size and mtime keeps the recorded digest standing", async () => {
	const world = await makeFixtureWorld();
	try {
		// The documented stat trust (fileHashCache.mjs): bytes rewritten at
		// the same size and mtime are invisible to the signature probe, and
		// no writer in this pipeline produces them. The mtime is pinned to a
		// whole second first so the probe sees it exactly as primed.
		const sector = world.sectors[0];
		const file = `${sector.mapBasePath}.m`;
		const pinned = new Date( "2026-01-01T00:00:00.000Z" );
		await utimes( file, pinned, pinned );
		await primeFixtureRecords( world );
		await writeFile( file, "r1.m bytex" );
		await utimes( file, pinned, pinned );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [] );
		assert.equal( counter.calls, 0 );
	} finally {
		await cleanup( world );
	}
});

test("a region recorded under another builder is stale alone; its neighbours stand", async () => {
	const world = await makeFixtureWorld();
	try {
		// A run under other code recorded r2 (as an interrupted
		// changed-code run would leave it), then the code reverted. Only
		// r2 is stale; no region is re-hashed for the builder check.
		await primeFixtureRecords( world );
		const records = await readRegionRecords( world.recordsRoot );
		await commitRegionRecord( world.recordsRoot, { ...records.get( "r2" ), builderHash: OTHER_BUILDER } );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r2" ] );
		assert.equal( counter.calls, 0 );
	} finally {
		await cleanup( world );
	}
});

test("a corrupted output is stale even while the set record matches", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		// Same size, new bytes, new mtime: the stat check must fall to
		// content and name the region, set record notwithstanding.
		const file = bundlePath( world, world.sectors[1] );
		await writeFile( file, "r2 bundle bytex" );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r2" ] );
	} finally {
		await cleanup( world );
	}
});

test("a missing region record is stale even while the set record matches", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		openOutdoorActionStore( world.recordsRoot ).db.prepare( "DELETE FROM regions WHERE id = ?" ).run( "r2" );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r2" ] );
	} finally {
		await cleanup( world );
	}
});

test("mixed generations beside a surviving set record: the foreign regions are named", async () => {
	const world = await makeFixtureWorld();
	try {
		// A full build under A, then an interrupted build under B that
		// committed r1's record and overwrote r2's bundle without
		// committing it, then back to A with A's set record intact.
		await primeFixtureRecords( world );
		const records = await readRegionRecords( world.recordsRoot );
		await commitRegionRecord( world.recordsRoot, { ...records.get( "r1" ), builderHash: OTHER_BUILDER } );
		await writeFile( bundlePath( world, world.sectors[1] ), "r2 bundle bytes from the interrupted build" );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r1", "r2" ] );
	} finally {
		await cleanup( world );
	}
});

test("two records roots are fully isolated stores", async () => {
	const world = await makeFixtureWorld();
	const otherRoot = path.join( world.root, "other-records" );
	try {
		await primeFixtureRecords( world );
		assert.equal( (await readRegionRecords( world.recordsRoot )).size, 3 );
		assert.equal( (await readRegionRecords( otherRoot )).size, 0 );
		await access( path.join( world.recordsRoot, "outdoor-actions.sqlite" ) );
	} finally {
		closeOutdoorActionStore( otherRoot );
		await cleanup( world );
	}
});
