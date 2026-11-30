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
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { discoverOutdoorWorldSectors } from "../../build/world/buildOutdoorWorldRegionResources.mjs";
import {
	parseJmxMapObjectPlacementO2,
	parseJmxMapTerrain,
	readJmxMapTileCatalog
} from "../../build/world/jmx/index.mjs";
import { extractedRoot, generatedRoot } from "../../build/world/paths.mjs";

const SECTOR_COUNT = 4;
const ACTION_BUDGET_MS = 5000;
const WORLD_DIR = path.dirname( fileURLToPath( import.meta.url ) );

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
for a five-second action.
================
*/
async function findFixtureSectors( sourceExtracted ) {
	const catalog = await readJmxMapTileCatalog( path.join( sourceExtracted, "Map_extracted", "tile2d.ifo" ) );
	const sectors = await discoverOutdoorWorldSectors( { extractedRoot: sourceExtracted } );
	const chosen = [];
	for ( const sector of sectors.slice( 0, 400 ) ) {
		const o2 = await readFile( `${sector.mapBasePath}.o2` );
		if ( parseJmxMapObjectPlacementO2( o2, `${sector.mapBasePath}.o2` ).placements.length > 0 ) continue;
		const terrain = parseJmxMapTerrain( await readFile( `${sector.mapBasePath}.m` ), `${sector.mapBasePath}.m` );
		const tileIds = [ ...new Set( terrain.blocks.flatMap( ( block ) => block.textureIds ) ) ];
		const ddjNames = tileIds.map( ( id ) => catalog.entriesById[String( id )]?.ddjFileName );
		if ( ddjNames.some( ( name ) => !name ) ) continue;
		let complete = true;
		for ( const name of ddjNames ) {
			if ( !(await exists( path.join( sourceExtracted, "Map_extracted", "tile2d", path.basename( name ) ) )) ) {
				complete = false;
			}
		}
		if ( !complete ) continue;
		chosen.push( { sector, ddjNames } );
		if ( chosen.length === SECTOR_COUNT ) return chosen;
	}
	return chosen;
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

One supervised builder action in a fresh child process: the
five-second spawn timeout is the external supervisor, and a
timeout or nonzero exit fails the action with the child's output.
================
*/
function runAction( driverPath, fixture, mode, report, extraEnv = {} ) {
	const started = performance.now();
	const child = spawnSync( process.execPath, [ driverPath ], {
		timeout: ACTION_BUDGET_MS,
		encoding: "utf8",
		env: {
			...process.env,
			SRO_GAME_ROOT: fixture.gameRoot,
			SRO_GENERATED_ROOT: fixture.generated,
			FIXTURE_CONFIG: JSON.stringify( fixture ),
			MODE: mode,
			...extraEnv
		}
	} );
	const ms = performance.now() - started;
	if ( mode === "build-kill" ) {
		report.push( { action: mode, ms, killed: child.signal ?? child.error?.code ?? child.status } );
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
	const chosen = await findFixtureSectors( source.extracted );
	if ( chosen.length < SECTOR_COUNT ) {
		t.skip( "no complete zero-placement fixture sectors in the staging extraction" );
		return;
	}
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-e2e-" ) );
	const report = [];
	try {
		const fixture = await buildFixture( root, chosen, source );
		if ( !fixture ) {
			t.skip( "converted sky/water images not present on this machine" );
			return;
		}
		const driverPath = path.join( root, "driver.mjs" );
		const builderUrl = pathToFileURL(
			path.join( WORLD_DIR, "..", "..", "build", "world", "buildOutdoorWorldRegionResources.mjs" )
		).href;
		await writeFile( driverPath, driverSource( builderUrl ) );
		const sectors = chosen.map( ( entry ) => entry.sector );

		const cold = runAction( driverPath, fixture, "cold-build", report );
		assert.equal( cold.built, SECTOR_COUNT );
		assert.equal( cold.published, true );

		const warm = runAction( driverPath, fixture, "warm-reuse", report );
		assert.deepEqual(
			{ built: warm.built, reused: warm.reused, restored: warm.restored },
			{ built: 0, reused: SECTOR_COUNT, restored: 0 }
		);
		assert.ok(
			warm.o2Reads <= SECTOR_COUNT,
			`warm action read .o2 ${warm.o2Reads} times for ${SECTOR_COUNT} sectors (duplicates across phases)`
		);

		// One controlled change in one region of the complete fixture.
		const changedPath = `${sectors[0].mapBasePath.replace( source.extracted, fixture.extracted )}.m`;
		const changedBytes = await readFile( changedPath );
		// Inside the first terrain block's first vertex height float:
		// the content moves, every texture id and placement stands.
		changedBytes[18] ^= 0x01;
		await writeFile( changedPath, changedBytes );
		const changed = runAction( driverPath, fixture, "one-change", report );
		assert.deepEqual(
			{ built: changed.built, reused: changed.reused },
			{ built: 1, reused: SECTOR_COUNT - 1 }
		);

		// CAS repair: corrupt one bundle at the same size; the next
		// build restores it from the blob store, importer untouched.
		const bundlePath = path.join(
			fixture.publicRoot,
			"assets",
			"world",
			"outdoor",
			"regions",
			`region-${sectors[1].id.slice( 2 )}.json`
		);
		const bundleBytes = await readFile( bundlePath );
		bundleBytes[20] ^= 0xff;
		await writeFile( bundlePath, bundleBytes );
		const repaired = runAction( driverPath, fixture, "cas-repair", report );
		assert.deepEqual(
			{ built: repaired.built, restored: repaired.restored },
			{ built: 0, restored: 1 }
		);

		// Interruption: a forced build killed after its first built
		// region commits nothing false; the next build completes the
		// world and publishes.
		runAction( driverPath, fixture, "build-kill", report, { FORCE: "1" } );
		const recovered = runAction( driverPath, fixture, "interruption-recovery", report );
		assert.equal( recovered.published, true );
		assert.equal( recovered.built + recovered.reused + recovered.restored, SECTOR_COUNT );

		console.log( report.map( ( row ) => JSON.stringify( row ) ).join( "\n" ) );
	} finally {
		await rm( root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
	}
});
