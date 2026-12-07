/*
===========================================================================

outdoorInputSetKey.test.mjs - the outdoor reuse check's whole-set key and records

#4337 item 35: findStaleOutdoorRegions hashed every region's inputs on
every build (3860 regions) even when all were reused. These tests pin
the set record that replaces that, and the rule that a matching set
record never vouches on its own: every region's record must exist
under this builder, describe the current input signature, and have an
output that stands, or the region is named. Fixture trees only - no
retail data.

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
	OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH,
	OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH
} from "../../build/world/constants.mjs";
import { publishedFile } from "../../build/world/io.mjs";
import { installGameTree, layGameFile } from "./gameFiles.mjs";
import {
	closeOutdoorActionStore,
	commitRegionRecord,
	commitSectorUsage,
	commitSharedRecord,
	fingerprintRegionReferences,
	findStaleOutdoorRegions,
	openOutdoorActionStore,
	outdoorInputSetKey,
	outdoorRegionInputDigest,
	outdoorRegionInputSignature,
	outdoorSharedScopeDigest,
	prepareRegionSharedContext,
	readRegionRecords,
	regionSharedDigest,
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
	return publishedFile( `${OUTDOOR_WORLD_REGION_ROOT_PUBLIC_PATH}/region-${sector.id}.json`, world.publicRoot );
}

/*
================
fixtureIndex

The tiny producer manifest every fixture sector consumes through
object 7: its BSR row links res/fixture.bms and res/fixture.bmt.
================
*/
function fixtureIndex( overrides = {} ) {
	return {
		format: "sro-world-object-resource-index",
		version: 1,
		bsr: [ {
			objectId: 7,
			objectFlags: 1,
			sourcePath: "res/fixture.bsr",
			meshPaths: [ "res/fixture.bms" ],
			materialPaths: [ "res/fixture.bmt" ],
			placementCount: 3
		} ],
		materialSets: [ { sourcePath: "res/fixture.bmt", materials: [] } ],
		meshFiles: [ {
			sourcePath: "res/fixture.bms",
			sha256: createHash( "sha256" ).update( "mesh generation A" ).digest( "hex" )
		} ],
		...overrides
	};
}

/*
================
writeFixtureIndex

Publish a fixture index the way its producer would: the bytes on
disk and the committed store record naming their hash, together.
The region check consumes the manifest only while the two agree.
================
*/
async function writeFixtureIndex( world, index ) {
	const file = publicPathToFile( OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH, world.publicRoot );
	await mkdir( path.dirname( file ), { recursive: true } );
	const bytes = Buffer.from( JSON.stringify( index ), "utf8" );
	await writeFile( file, bytes );
	commitSharedRecord( world.recordsRoot, {
		kind: "object-index",
		builderHash: FIXTURE_BUILDER,
		inputDigest: "fixture-object-deps",
		outputSha256: createHash( "sha256" ).update( bytes ).digest( "hex" ),
		references: []
	} );
}

/*
================
makeFixtureWorld

A three-sector world in a temp tree: each sector's four input files
in a fixture game tree (gameFiles.mjs), the shared inputs the region
check reads, a records root of its own, and a written bundle per
sector. Nothing here touches the retail extraction.
================
*/
async function makeFixtureWorld() {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-setkey-" ) );
	const publicRoot = path.join( root, "public" );
	layGameFile( root, "Map/object.ifo", "objects" );
	layGameFile( root, "Map/tile2d.ifo", "tiles" );
	layGameFile( root, "Map/layerobject.json", "{}" );
	const sharedRenderFile = publicPathToFile( OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, publicRoot );
	await mkdir( path.dirname( sharedRenderFile ), { recursive: true } );
	await writeFile( sharedRenderFile, "{}" );
	// A real (tiny) object index: every fixture sector places object 7,
	// whose BSR row links to one mesh and one material set, so each
	// region's consumed shared subset follows those links.
	await writeFixtureIndex( { publicRoot, recordsRoot: path.join( root, "records" ) }, fixtureIndex() );
	const sectors = [];
	for ( const id of [ "r1", "r2", "r3" ] ) {
		const mapBasePath = `Map/sector-${id}`;
		for ( const suffix of [ "m", "t", "o2" ] ) {
			layGameFile( root, `${mapBasePath}.${suffix}`, `${id}.${suffix} bytes` );
		}
		const navmeshPath = `${mapBasePath}.nvm`;
		layGameFile( root, navmeshPath, `${id} navmesh` );
		sectors.push( { id, mapBasePath, navmeshPath } );
	}
	const restoreTree = installGameTree( root );
	const world = { root, publicRoot, sectors, recordsRoot: path.join( root, "records" ), restoreTree };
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
sectorFile

The file under a fixture root a sector's game path names.
================
*/
function sectorFile( world, sector, suffix = "" ) {
	return path.join( world.root, ...`${sector.mapBasePath}${suffix}`.split( "/" ) );
}

/*
================
primeFixtureRecords

Commit the records a full build would: every sector's digest, stat
signature and output stat under FIXTURE_BUILDER, then the set record
over them.
================
*/
async function primeFixtureRecords( world, builderHash = FIXTURE_BUILDER ) {
	// The render store's committed identity: the region context
	// consumes producer records, never whole-file hashes it recomputes.
	commitSharedRecord( world.recordsRoot, {
		kind: "render-assets",
		builderHash,
		inputDigest: "fixture-render-deps",
		outputSha256: createHash( "sha256" ).update( "{}" ).digest( "hex" ),
		references: []
	} );
	// Every sector places object 7 (usage rows), so each region's
	// consumed shared subset is the per-region digest over object 7's
	// index row and the mesh/material it links to; the set record's
	// scope keys those subsets together, nothing world-global.
	for ( const sector of world.sectors ) {
		// The usage row under the signature the collector would write:
		// the builder identity over the .o2 file's content hash. The
		// shared context verifies rows against exactly that.
		const o2Hash = createHash( "sha256" ).update( await readFile( sectorFile( world, sector, ".o2" ) ) ).digest(
			"hex"
		);
		commitSectorUsage( world.recordsRoot, sector.id, { signature: `${builderHash}:${o2Hash}`, ids: [ [ 7, 1 ] ] } );
	}
	const sharedContext = await prepareRegionSharedContext(
		world.recordsRoot,
		world.publicRoot,
		world.sectors,
		builderHash
	);
	const signatures = new Map();
	let regionShared = null;
	for ( const sector of world.sectors ) {
		const signature = await outdoorRegionInputSignature( sector );
		signatures.set( sector.id, signature );
		regionShared = regionSharedDigest( sharedContext, sector.id );
		const info = await stat( bundlePath( world, sector ) );
		const bytes = await readFile( bundlePath( world, sector ) );
		await commitRegionRecord( world.recordsRoot, {
			id: sector.id,
			builderHash,
			inputDigest: await outdoorRegionInputDigest( sector, regionShared ),
			signature,
			sharedDigest: regionShared,
			outputSha256: createHash( "sha256" ).update( bytes ).digest( "hex" ),
			outputSize: info.size,
			outputMtimeMs: info.mtimeMs,
			tiles: [],
			references: []
		} );
	}
	const sharedScope = outdoorSharedScopeDigest( sharedContext, world.sectors.map( ( sector ) => sector.id ) );
	await writeOutdoorSetRecord( world.recordsRoot, {
		builderHash,
		sharedDigest: sharedScope,
		setKey: outdoorInputSetKey( builderHash, sharedScope, signatures )
	} );
	return regionShared;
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
	world.restoreTree();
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
		await writeFile( sectorFile( world, moved, ".m" ), "r2.m bytes, rewritten longer" );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r2" ] );
		assert.equal( counter.calls, 1 );
	} finally {
		await cleanup( world );
	}
});

test("a consumed object row moving re-hashes every region that places it", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		// Object 7's index row (its geometry source) changes: every
		// fixture region places object 7, so every region's consumed
		// shared subset moved.
		await writeFixtureIndex(
			world,
			fixtureIndex( {
				bsr: [ {
					objectId: 7,
					objectFlags: 1,
					sourcePath: "res/fixture-renumbered.bsr",
					meshPaths: [ "res/fixture.bms" ],
					materialPaths: [ "res/fixture.bmt" ],
					placementCount: 3
				} ]
			} )
		);

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r1", "r2", "r3" ] );
		assert.equal( counter.calls, 3 );
	} finally {
		await cleanup( world );
	}
});

test("a mesh hash moving through a BSR row's link re-hashes the regions placing it", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		// foo.bsr -> foo.bms by link, not by name: the mesh's content
		// identity in the index moves, the BSR row itself is untouched.
		await writeFixtureIndex(
			world,
			fixtureIndex( {
				meshFiles: [ {
					sourcePath: "res/fixture.bms",
					sha256: createHash( "sha256" ).update( "mesh generation B" ).digest( "hex" )
				} ]
			} )
		);

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r1", "r2", "r3" ] );
		assert.equal( counter.calls, 3 );
	} finally {
		await cleanup( world );
	}
});

test("an unrelated placement-count change and an object.ifo edit name no region", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		// Object 7 is placed once more in some other sector (its global
		// placement count moves) and the catalogue is edited: no
		// region's consumed subset includes either, so no region is
		// stale. The shared-store gate owns the index's freshness; the
		// region check owns only what each bundle consumed.
		await writeFixtureIndex(
			world,
			fixtureIndex( {
				bsr: [ {
					objectId: 7,
					objectFlags: 1,
					sourcePath: "res/fixture.bsr",
					meshPaths: [ "res/fixture.bms" ],
					materialPaths: [ "res/fixture.bmt" ],
					placementCount: 99
				} ]
			} )
		);
		await writeFile( path.join( world.root, "Map", "object.ifo" ), "objects, renumbered" );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [] );
	} finally {
		await cleanup( world );
	}
});

test("a content change preserving size and mtime is corruption and names its region", async () => {
	const world = await makeFixtureWorld();
	try {
		// Bytes rewritten at the same size and mtime: stat cannot see
		// it, so content must. Accepting it would certify a bundle
		// built from bytes that no longer exist.
		const sector = world.sectors[0];
		const file = sectorFile( world, sector, ".m" );
		const pinned = new Date( "2026-01-01T00:00:00.000Z" );
		await utimes( file, pinned, pinned );
		await primeFixtureRecords( world );
		await writeFile( file, "r1.m bytex" );
		await utimes( file, pinned, pinned );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r1" ] );
		assert.equal( counter.calls, 1 );
	} finally {
		await cleanup( world );
	}
});

test("a corrupted reference is stale in the fallback branch too, after an unrelated count change", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		// r1's bundle references a texture output; commit that
		// reference with its content digest, as a build does.
		const texturePath = "/assets/world/outdoor/fixture-texture.bin";
		const textureFile = publicPathToFile( texturePath, world.publicRoot );
		await mkdir( path.dirname( textureFile ), { recursive: true } );
		await writeFile( textureFile, "texture bytes A" );
		const records = await readRegionRecords( world.recordsRoot );
		await commitRegionRecord( world.recordsRoot, {
			...records.get( "r1" ),
			references: [ texturePath ],
			referenceDigests: await fingerprintRegionReferences( [ texturePath ], world.publicRoot )
		} );
		// An unrelated placement count moves (no region's subset
		// includes it) and the set record is gone, so the fallback
		// branch answers - and must check references exactly as the
		// matching branch does.
		await writeFixtureIndex(
			world,
			fixtureIndex( {
				bsr: [ {
					objectId: 7,
					objectFlags: 1,
					sourcePath: "res/fixture.bsr",
					meshPaths: [ "res/fixture.bms" ],
					materialPaths: [ "res/fixture.bmt" ],
					placementCount: 99
				} ]
			} )
		);
		openOutdoorActionStore( world.recordsRoot ).db.prepare( "DELETE FROM meta WHERE key = ?" ).run( "set" );
		await writeFile( textureFile, "texture bytes B" );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r1" ] );
		assert.equal( counter.calls, 0 );
	} finally {
		await cleanup( world );
	}
});

test("a corrupted shared render file names every region, however current its record looks", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		// The render store's record still stores the digest of the
		// good bytes; the file itself no longer holds them. The
		// validator must verify the file against the record, never
		// trust the stored digest, so no region has a shared identity.
		const renderFile = publicPathToFile( OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, world.publicRoot );
		await writeFile( renderFile, '{"corrupted":true}' );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r1", "r2", "r3" ] );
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

test("a partial build's record never validates the restored set (A -> partial B -> A)", async () => {
	const world = await makeFixtureWorld();
	try {
		// Pin every input mtime to a whole second first, so the A
		// generation's signatures can be reproduced exactly after the
		// excursion to B.
		const pinned = new Date( "2026-01-01T00:00:00.000Z" );
		for ( const sector of world.sectors ) {
			for ( const suffix of [ ".m", ".t", ".o2", ".nvm" ] ) {
				await utimes( sectorFile( world, sector, suffix ), pinned, pinned );
			}
		}
		const sharedDigest = await primeFixtureRecords( world );

		// Partial build B: r2's terrain input changes, r2 alone is
		// rebuilt and committed under the same builder; a partial run
		// writes no set record, so the set record still describes A.
		const sector = world.sectors[1];
		const terrainFile = sectorFile( world, sector, ".m" );
		const originalBytes = await readFile( terrainFile );
		await writeFile( terrainFile, "r2.m bytes from build B, longer" );
		const bundleFile = bundlePath( world, sector );
		await writeFile( bundleFile, "r2 bundle bytes from build B" );
		const info = await stat( bundleFile );
		const records = await readRegionRecords( world.recordsRoot );
		await commitRegionRecord( world.recordsRoot, {
			...records.get( "r2" ),
			inputDigest: await outdoorRegionInputDigest( sector, sharedDigest ),
			signature: await outdoorRegionInputSignature( sector ),
			outputSha256: createHash( "sha256" ).update( await readFile( bundleFile ) ).digest( "hex" ),
			outputSize: info.size,
			outputMtimeMs: info.mtimeMs
		} );

		// Inputs return to A, byte- and stat-exact: the set key matches
		// A's set record again. The whole-set branch must still name r2:
		// its record describes B's signature, not A's.
		await writeFile( terrainFile, originalBytes );
		await utimes( terrainFile, pinned, pinned );

		const counter = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counter ), [ "r2" ] );
		assert.equal( counter.calls, 0 );
	} finally {
		await cleanup( world );
	}
});

test("same-builder input changes A -> B -> A name the region, then clear it", async () => {
	const world = await makeFixtureWorld();
	try {
		await primeFixtureRecords( world );
		const sector = world.sectors[1];
		const terrainFile = sectorFile( world, sector, ".m" );
		const originalBytes = await readFile( terrainFile );

		await writeFile( terrainFile, "r2.m bytes, generation B" );
		const counterB = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counterB ), [ "r2" ] );

		// Back to A's bytes (new mtime: the digest path, not the
		// signature shortcut, proves the region current again).
		await writeFile( terrainFile, originalBytes );
		const counterA = { calls: 0 };
		assert.deepEqual( await checkFixture( world, counterA ), [] );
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
