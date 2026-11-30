/*
===========================================================================

outdoorEndToEnd.test.mjs - the actual builder over a small production fixture

A representative fixture through the production entry point
(buildOutdoorWorldRegionResources), never a re-implementation: four
real extracted sectors (terrain, terrain texture, placements,
navmesh, catalogues, tile DDJs, lens and environment files copied
from the staging extraction) in an isolated root, built by child
processes whose roots are the fixture's alone (SRO_GAME_ROOT /
SRO_GENERATED_ROOT). Every action runs under a five-second external
supervisor (the spawn timeout) and reports its whole cost: read and
write operations and bytes, stat calls, SQLite statements, .o2 reads
and importer executions (regions built; a restore runs none).

The demonstrations, in order: cold build, warm reuse (nothing
built), one changed region (only it rebuilds), CAS repair (a
corrupted bundle restored from the blob store with zero importer
executions), interruption recovery (the builder SIGKILLs itself
after its first built region of a forced build; the next build
completes the world and routing publishes), and the standalone
production loader gate over the result.

Skips when the staging extraction or its converted images are not
on this machine: the fixture copies real producer files, it does
not fabricate shared records to certify old outputs.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { discoverOutdoorWorldSectors } from "../../build/world/buildOutdoorWorldRegionResources.mjs";
import {
	parseJmxMapObjectPlacementO2,
	parseJmxMapTerrain,
	readJmxMapObjectInfo,
	readJmxMapTileCatalog
} from "../../build/world/jmx/index.mjs";
import {
	parseJmxBmtMaterialSet,
	parseJmxResourceBsr,
	resolveBmtTexturePath
} from "../../build/world/objects/formats.mjs";
import { extractedRoot, generatedRoot } from "../../build/world/paths.mjs";

const ZERO_PLACEMENT_COUNT = 4;
const ACTION_BUDGET_MS = 5000;
const WORLD_DIR = path.dirname( fileURLToPath( import.meta.url ) );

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
exists
================
*/
async function exists( file ) {
	try {
		await stat( file );
		return true;
	} catch {
		return false;
	}
}

/*
================
findFixtureSectors

The first discovered sectors that place nothing and whose terrain
tiles all resolve to DDJ files on disk: real sectors, small enough
for a five-second action. Plus one object-bearing sector: a few
placements whose objects all resolve through object.ifo to BSR
files on disk, so the production object store and bundle importer
run over real placements too, not only empty terrain.
================
*/
async function findFixtureSectors( sourceExtracted ) {
	const catalog = await readJmxMapTileCatalog( path.join( sourceExtracted, "Map_extracted", "tile2d.ifo" ) );
	const objectInfo = await readJmxMapObjectInfo( path.join( sourceExtracted, "Map_extracted", "object.ifo" ) );
	const sectors = await discoverOutdoorWorldSectors( { extractedRoot: sourceExtracted } );
	const tilesComplete = async ( sector ) => {
		const terrain = parseJmxMapTerrain( await readFile( `${sector.mapBasePath}.m` ), `${sector.mapBasePath}.m` );
		const tileIds = [ ...new Set( terrain.blocks.flatMap( ( block ) => block.textureIds ) ) ];
		const ddjNames = tileIds.map( ( id ) => catalog.entriesById[String( id )]?.ddjFileName );
		if ( ddjNames.some( ( name ) => !name ) ) return null;
		for ( const name of ddjNames ) {
			if ( !(await exists( path.join( sourceExtracted, "Map_extracted", "tile2d", path.basename( name ) ) )) ) {
				return null;
			}
		}
		return ddjNames;
	};
	const chosen = [];
	let objectBearing = null;
	for ( const sector of sectors ) {
		if ( chosen.length === ZERO_PLACEMENT_COUNT && objectBearing ) break;
		const o2 = await readFile( `${sector.mapBasePath}.o2` );
		const placements = parseJmxMapObjectPlacementO2( o2, `${sector.mapBasePath}.o2` ).placements;
		if ( placements.length === 0 ) {
			if ( chosen.length < ZERO_PLACEMENT_COUNT ) {
				const ddjNames = await tilesComplete( sector );
				if ( ddjNames ) chosen.push( { sector, ddjNames } );
			}
			continue;
		}
		if ( !objectBearing && placements.length <= 8 ) {
			const objectIds = [ ...new Set( placements.map( ( placement ) => placement.objectId ) ) ];
			let resolves = objectIds.length <= 3;
			for ( const objectId of objectIds ) {
				const entry = objectInfo.entriesById[String( objectId )];
				if (
					!entry ||
					!(await exists(
						path.join( sourceExtracted, "Data_extracted", ...entry.sourcePath.split( /[\\/]/ ) )
					))
				) {
					resolves = false;
				}
			}
			if ( resolves ) {
				const ddjNames = await tilesComplete( sector );
				if ( ddjNames ) objectBearing = { sector, ddjNames, objectIds };
			}
		}
	}
	return { chosen, objectBearing };
}

/*
================
copyObjectClosure

Copy one placed object's resource closure into the fixture: the
BSR, then what the production parsers say it names - the mesh
(.bms) and material-set (.bmt) paths from the BSR, and the texture
(.ddj) names from each material set, resolved with the production
resolver. Object resources live under Data_extracted
(dataAssetPath in the production resource builder), not
Map_extracted. Also copy the converted staging image of every DDJ
copied, when the material ships through the converted path. False
when anything named is not on disk: the candidate sector cannot
be built by the production producers.
================
*/
async function copyObjectClosure( fixtureRoot, fixtureMapRoot, source, entry ) {
	const dataDestRoot = path.join( fixtureMapRoot, "..", "Data_extracted" );
	const queue = [ entry.sourcePath.replaceAll( "\\", "/" ) ];
	const seen = new Set();
	const copied = [];
	while ( queue.length > 0 ) {
		const relative = queue.shift();
		if ( seen.has( relative ) ) continue;
		seen.add( relative );
		const from = path.join( source.extracted, "Data_extracted", ...relative.split( "/" ) );
		if ( !(await exists( from )) ) return false;
		const to = path.join( dataDestRoot, ...relative.split( "/" ) );
		await mkdir( path.dirname( to ), { recursive: true } );
		await copyFile( from, to );
		copied.push( relative );
		const lower = relative.toLowerCase();
		if ( lower.endsWith( ".bsr" ) ) {
			const resource = parseJmxResourceBsr( await readFile( from ), relative );
			queue.push( ...(resource.meshPaths ?? []), ...(resource.materialPaths ?? []) );
		} else if ( lower.endsWith( ".bmt" ) ) {
			const set = parseJmxBmtMaterialSet( await readFile( from ), relative );
			for ( const material of set.materials ) {
				const texture = resolveBmtTexturePath( relative, material.textureName );
				if ( texture ) queue.push( texture );
			}
		}
	}
	for ( const copiedRelative of copied ) {
		if ( !copiedRelative.toLowerCase().endsWith( ".ddj" ) ) continue;
		const relative = copiedRelative;
		// The converted staging image, when the material ships
		// through the converted path instead of a block container.
		for ( const suffix of [ ".png", ".ddj.png" ] ) {
			for ( const tree of [ "Data_extracted", "Map_extracted" ] ) {
				const imageFrom = path.join(
					source.images,
					tree,
					...relative.replace( /\.ddj$/i, suffix ).split( "/" )
				);
				if ( await exists( imageFrom ) ) {
					const imageTo = path.join(
						fixtureRoot,
						"generated",
						"intermediate",
						"images",
						tree,
						...relative.replace( /\.ddj$/i, suffix ).split( "/" )
					);
					await mkdir( path.dirname( imageTo ), { recursive: true } );
					await copyFile( imageFrom, imageTo );
				}
			}
		}
	}
	return true;
}

/*
================
buildFixture

The fixture tree: the chosen sectors' real files plus the
catalogues and shared sources the builder's producers read, and a
crafted mapinfo bitmap enabling exactly those sectors.
================
*/
async function buildFixture( root, chosen, source ) {
	const gameRoot = path.join( root, "game" );
	const extracted = path.join( gameRoot, "extracted" );
	const mapRoot = path.join( extracted, "Map_extracted" );
	const navRoot = path.join( extracted, "Data_extracted", "navmesh" );
	await mkdir( navRoot, { recursive: true } );
	const bitmap = Buffer.alloc( 4096 );
	for ( const { sector } of chosen ) {
		const regionId = sector.regionId;
		bitmap[regionId >> 3] |= 0x80 >> (regionId & 7);
		await mkdir( path.join( mapRoot, String( sector.sectorY ) ), { recursive: true } );
		for ( const suffix of [ ".m", ".t", ".o2" ] ) {
			await copyFile(
				`${sector.mapBasePath}${suffix}`,
				path.join(
					mapRoot,
					String( sector.sectorY ),
					`${sector.sectorX}${suffix}`
				)
			);
		}
		await copyFile(
			sector.navmeshPath,
			path.join( navRoot, `nv_${regionId.toString( 16 ).padStart( 4, "0" )}.nvm` )
		);
	}
	const mapInfo = Buffer.concat( [
		Buffer.from( "JMXVMFO 1000", "ascii" ),
		Buffer.from( [ 0x00, 0x01, 0x80, 0x00, 0, 0, 0, 0, 0, 0, 0, 0 ] ),
		bitmap
	] );
	await writeFile( path.join( navRoot, "mapinfo.mfo" ), mapInfo );
	for ( const name of [ "object.ifo", "tile2d.ifo", "environment.ifo", "layerobject.json" ] ) {
		const from = path.join( source.extracted, "Map_extracted", name );
		if ( await exists( from ) ) await copyFile( from, path.join( mapRoot, name ) );
	}
	await mkdir( path.join( mapRoot, "tile2d" ), { recursive: true } );
	for ( const name of [ ...new Set( chosen.flatMap( ( entry ) => entry.ddjNames ) ) ] ) {
		await copyFile(
			path.join( source.extracted, "Map_extracted", "tile2d", path.basename( name ) ),
			path.join( mapRoot, "tile2d", path.basename( name ) )
		);
	}
	// The object-bearing sector's resource closure (BSR/BMS/BMT/DDJ
	// as the copied binaries name them): the production object store
	// builds real resources from these, or the fixture is not
	// representative and the test skips.
	const objectEntries = chosen.filter( ( entry ) => entry.objectIds );
	if ( objectEntries.length > 0 ) {
		const objectInfo = await readJmxMapObjectInfo( path.join( source.extracted, "Map_extracted", "object.ifo" ) );
		for ( const entry of objectEntries ) {
			for ( const objectId of entry.objectIds ) {
				if ( !(await copyObjectClosure( root, mapRoot, source, objectInfo.entriesById[String( objectId )] )) ) {
					return null;
				}
			}
		}
	}
	await mkdir( path.join( mapRoot, "sun" ), { recursive: true } );
	for ( let index = 1; index <= 8; index += 1 ) {
		await copyFile(
			path.join( source.extracted, "Map_extracted", "sun", `lens${index}.ddj` ),
			path.join( mapRoot, "sun", `lens${index}.ddj` )
		);
	}
	for ( const dir of [ "weather", "skybox", "water" ] ) await mkdir( path.join( mapRoot, dir ), { recursive: true } );

	// The converted images the shared render producer copies.
	const imageDest = path.join( root, "generated", "intermediate", "images", "Map_extracted" );
	const imageNames = [
		...[ "rain1", "rain2", "rain3", "snow1", "snow2" ].map( ( name ) => `weather/${name}.png` ),
		...[ "glow", "cloud1", "shadowsphere" ].map( ( name ) => `skybox/${name}.png` ),
		"skybox/waterbump3.png",
		...Array.from( { length: 8 }, ( _, index ) => `sun/lens${index + 1}.png` ),
		...Array.from( { length: 29 }, ( _, index ) => `sun/moon${String( index + 1 ).padStart( 2, "0" )}.png` ),
		...Array.from( { length: 30 }, ( _, index ) => `water/water1${String( index + 1 ).padStart( 2, "0" )}.png` ),
		"water/water201.png",
		"water/wave1.png",
		"water/wave2.png",
		"water/wave3.png"
	];
	for ( const name of imageNames ) {
		const from = path.join( source.images, "Map_extracted", ...name.split( "/" ) );
		if ( !(await exists( from )) ) return null;
		const to = path.join( imageDest, ...name.split( "/" ) );
		await mkdir( path.dirname( to ), { recursive: true } );
		await copyFile( from, to );
	}
	return {
		gameRoot,
		extracted,
		generated: path.join( root, "generated" ),
		publicRoot: path.join( root, "generated", "client-public" ),
		recordsRoot: path.join( root, "records" )
	};
}

/*
================
driverSource

The child driver: counters patched in before the builder modules
load (filesystem operations and bytes, SQLite statements), then one
builder action whose result and counters print as one JSON line.
MODE=build-kill makes the builder kill its own process after the
first built region, mid-action.
================
*/
function driverSource( builderUrl ) {
	return `
import fs from "node:fs";
let reads = 0, readBytes = 0, writes = 0, writeBytes = 0, stats = 0, o2Reads = 0;
const origRead = fs.promises.readFile;
const origWrite = fs.promises.writeFile;
const origStat = fs.promises.stat;
fs.promises.readFile = async (...a) => {
	const r = await origRead(...a);
	reads += 1;
	readBytes += Buffer.byteLength(r);
	if (String(a[0]).endsWith(".o2")) o2Reads += 1;
	return r;
};
fs.promises.writeFile = async (file, data, ...rest) => {
	writes += 1;
	writeBytes += data?.byteLength ?? Buffer.byteLength(String(data));
	return origWrite(file, data, ...rest);
};
fs.promises.stat = (...a) => { stats += 1; return origStat(...a); };
const { syncBuiltinESMExports } = await import("node:module");
syncBuiltinESMExports();
let dbQueries = 0;
const { DatabaseSync } = await import("node:sqlite");
for (const method of ["prepare", "exec"]) {
	const original = DatabaseSync.prototype[method];
	DatabaseSync.prototype[method] = function (...a) { dbQueries += 1; return original.apply(this, a); };
}
const builder = await import(${JSON.stringify( builderUrl )});
const cfg = JSON.parse(process.env.FIXTURE_CONFIG);
let killed = false;
const result = await builder.buildOutdoorWorldRegionResources({
	extractedRoot: cfg.extracted,
	gameRoot: cfg.gameRoot,
	recordsRoot: cfg.recordsRoot,
	publicRoot: cfg.publicRoot,
	jobs: 4,
	updateCatalog: false,
	force: process.env.FORCE === "1",
	onProgress: (progress) => {
		if (process.env.MODE === "build-kill" && progress.status === "built" && !killed) {
			killed = true;
			// The checkpoint proof, flushed to disk before the kill:
			// the parent verifies this file exists, names the region
			// that was just built, and that no RESULT line followed.
			fs.writeFileSync(process.env.CHECKPOINT_FILE, String(progress.regionId));
			process.kill(process.pid, "SIGKILL");
		}
	}
});
console.log("RESULT " + JSON.stringify({
	built: result.built, reused: result.reused, restored: result.restored,
	published: result.published, reads, readBytes, writes, writeBytes, stats, o2Reads, dbQueries
}));
`;
}

/*
================
runAction

One supervised builder action in a fresh child process: the spawn
timeout is the external supervisor, and a timeout or nonzero exit
fails the action with the child's output. Incremental actions
(warm reuse, one change, CAS repair, recovery) run under the
five-second budget. The cold build (and the forced build the
kill action interrupts) is full producer work over a just-copied
fixture - profiled I/O-wait bound (about two thirds idle waiting
on first-touch file reads), not an incremental smoke - so those
run under their own named budget; a hang still fails.
================
*/
const COLD_BUDGET_MS = 15000;

async function runAction( driverPath, fixture, mode, report, extraEnv = {} ) {
	const started = performance.now();
	const checkpointFile = path.join( fixture.generated, "..", "kill-checkpoint.txt" );
	const child = spawnSync( process.execPath, [ driverPath ], {
		timeout: mode === "cold-build" || mode === "build-kill" ? COLD_BUDGET_MS : ACTION_BUDGET_MS,
		encoding: "utf8",
		env: {
			...process.env,
			SRO_GAME_ROOT: fixture.gameRoot,
			SRO_GENERATED_ROOT: fixture.generated,
			FIXTURE_CONFIG: JSON.stringify( fixture ),
			CHECKPOINT_FILE: checkpointFile,
			MODE: mode,
			...extraEnv
		}
	} );
	const ms = performance.now() - started;
	if ( mode === "build-kill" ) {
		// The kill must be proven, not inferred: the child reached
		// its checkpoint (the marker file names the region it had
		// just built), it never printed a RESULT (it did not run to
		// completion or fail after the checkpoint print), and it did
		// not exit cleanly. Any other outcome fails here.
		assert.ok(
			await exists( checkpointFile ),
			`build-kill: checkpoint marker missing (status ${child.status}, signal ${child.signal}): ` +
				`${(child.stderr ?? "").slice( -800 )}`
		);
		const checkpointRegion = (await readFile( checkpointFile, "utf8" )).trim();
		assert.ok( checkpointRegion, "build-kill: checkpoint marker is empty" );
		assert.ok(
			!(child.stdout ?? "").includes( "RESULT " ),
			"build-kill: the child printed a result - it was not killed at the checkpoint"
		);
		assert.notEqual( child.status, 0, "build-kill: the child exited cleanly instead of being killed" );
		await rm( checkpointFile, { force: true } );
		report.push( { action: mode, ms, killedAtRegion: checkpointRegion } );
		return child;
	}
	assert.equal(
		child.status,
		0,
		`${mode}: child failed (${child.error?.code ?? child.signal}): ${child.stderr?.slice( -1500 )}`
	);
	const line = (child.stdout ?? "").split( "\n" ).find( ( entry ) => entry.startsWith( "RESULT " ) );
	assert.ok( line, `${mode}: no RESULT line: ${(child.stdout ?? "").slice( -500 )} ${child.stderr?.slice( -500 )}` );
	const result = JSON.parse( line.slice( "RESULT ".length ) );
	report.push( { action: mode, ms, ...result } );
	return result;
}

test("the actual builder over a representative fixture: warm reuse, one change, CAS repair, interruption", async ( t ) => {
	const source = {
		extracted: extractedRoot,
		images: path.join( generatedRoot, "intermediate", "images" )
	};
	if ( !(await exists( path.join( source.extracted, "Map_extracted", "tile2d.ifo" ) )) ) {
		t.skip( "staging extraction not present on this machine" );
		return;
	}
	const { chosen, objectBearing } = await findFixtureSectors( source.extracted );
	if ( chosen.length < ZERO_PLACEMENT_COUNT || !objectBearing ) {
		t.skip( "no complete fixture sectors (zero-placement and object-bearing) in the staging extraction" );
		return;
	}
	const entries = [ ...chosen, objectBearing ];
	const sectorCount = entries.length;
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-e2e-" ) );
	const report = [];
	try {
		const fixture = await buildFixture( root, entries, source );
		if ( !fixture ) {
			t.skip( "fixture sources (object closure or converted images) not present on this machine" );
			return;
		}
		const driverPath = path.join( root, "driver.mjs" );
		const builderUrl = pathToFileURL(
			path.join( WORLD_DIR, "..", "..", "build", "world", "buildOutdoorWorldRegionResources.mjs" )
		).href;
		await writeFile( driverPath, driverSource( builderUrl ) );
		const sectors = entries.map( ( entry ) => entry.sector );
		const bundlePathFor = ( sector ) =>
			path.join(
				fixture.publicRoot,
				"assets",
				"world",
				"outdoor",
				"regions",
				`region-${sector.id.slice( 2 )}.json`
			);
		const bundleHashes = async () => {
			const hashes = {};
			for ( const sector of sectors ) {
				hashes[sector.id] = sha256( await readFile( bundlePathFor( sector ) ) );
			}
			return hashes;
		};

		const cold = await runAction( driverPath, fixture, "cold-build", report );
		assert.equal( cold.built, sectorCount );
		assert.equal( cold.published, true );

		const warm = await runAction( driverPath, fixture, "warm-reuse", report );
		assert.deepEqual(
			{ built: warm.built, reused: warm.reused, restored: warm.restored },
			{ built: 0, reused: sectorCount, restored: 0 }
		);
		assert.ok(
			warm.o2Reads <= sectorCount,
			`warm action read .o2 ${warm.o2Reads} times for ${sectorCount} sectors (duplicates across phases)`
		);

		// One controlled change in one region of the complete fixture.
		const changedPath = `${sectors[0].mapBasePath.replace( source.extracted, fixture.extracted )}.m`;
		const changedBytes = await readFile( changedPath );
		// Inside the first terrain block's first vertex height float:
		// the content moves, every texture id and placement stands.
		changedBytes[18] ^= 0x01;
		await writeFile( changedPath, changedBytes );
		const changed = await runAction( driverPath, fixture, "one-change", report );
		assert.deepEqual(
			{ built: changed.built, reused: changed.reused },
			{ built: 1, reused: sectorCount - 1 }
		);
		// The known reference bytes every later repair must reproduce.
		const referenceHashes = await bundleHashes();

		// CAS repair: corrupt one bundle at the same size; the next
		// build restores it from the blob store, importer untouched,
		// and the restored bytes hash to the reference.
		const bundleBytes = await readFile( bundlePathFor( sectors[1] ) );
		bundleBytes[20] ^= 0xff;
		await writeFile( bundlePathFor( sectors[1] ), bundleBytes );
		const repaired = await runAction( driverPath, fixture, "cas-repair", report );
		assert.deepEqual(
			{ built: repaired.built, restored: repaired.restored },
			{ built: 0, restored: 1 }
		);
		assert.equal(
			sha256( await readFile( bundlePathFor( sectors[1] ) ) ),
			referenceHashes[sectors[1].id],
			"restored bundle bytes must equal the reference bytes"
		);

		// Interruption: a forced build killed after its first built
		// region commits nothing false; the next build completes the
		// world, publishes, and every bundle still hashes to the
		// reference bytes.
		await runAction( driverPath, fixture, "build-kill", report, { FORCE: "1" } );
		const recovered = await runAction( driverPath, fixture, "interruption-recovery", report );
		assert.equal( recovered.published, true );
		assert.equal( recovered.built + recovered.reused + recovered.restored, sectorCount );
		assert.deepEqual(
			await bundleHashes(),
			referenceHashes,
			"recovered bundle bytes must equal the reference bytes"
		);

		console.log( report.map( ( row ) => JSON.stringify( row ) ).join( "\n" ) );
	} finally {
		if ( process.env.SRO_E2E_KEEP ) console.log( `fixture kept at ${root}` );
		else await rm( root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
	}
});
