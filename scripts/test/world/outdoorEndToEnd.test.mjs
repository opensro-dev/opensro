/*
===========================================================================

outdoorEndToEnd.test.mjs - the actual builder over a small production fixture

A representative fixture through the production entry point
(buildOutdoorWorldRegionResources), never a re-implementation: four
real extracted sectors (terrain, terrain texture, placements,
navmesh, catalogues, tile DDJs, lens and environment files copied
from the staging extraction) in an isolated root, built by child
processes whose game tree and roots (SRO_GAME_ROOT /
SRO_GENERATED_ROOT) are the fixture's alone. Every action runs under
a five-second external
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
import {
	discoverOutdoorWorldSectors,
	outdoorRegionBundleFile
} from "../../build/world/buildOutdoorWorldRegionResources.mjs";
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
// The publication ledger's owner of the outdoor plane (outdoorBuildRun.mjs).
const OUTDOOR_OWNER = "outdoor-world";
// The object-bearing fixture sector: few placements of few kinds, so its
// resource closure stays small.
const PLACEMENTS_AT_MOST = 8;
const OBJECT_KINDS_AT_MOST = 3;
// Where a material's converted staging image may sit.
const CONVERTED_SUFFIXES = [ ".png", ".ddj.png" ];
const IMAGE_TREES = [ "Data_extracted", "Map_extracted" ];
const ACTION_BUDGET_MS = 5000;
const MAPO2_PLACEMENT_BYTES = 30;
// A uid no retail placement in the fixture sectors uses.
const DUPLICATE_PLACEMENT_UID = 0x7ff1;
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
	const source = {
		sourceExtracted,
		catalog: await readJmxMapTileCatalog( path.join( sourceExtracted, "Map_extracted", "tile2d.ifo" ) ),
		objectInfo: await readJmxMapObjectInfo( path.join( sourceExtracted, "Map_extracted", "object.ifo" ) )
	};
	const found = { chosen: [], objectBearing: null };
	for ( const sector of await discoverOutdoorWorldSectors() ) {
		if ( found.chosen.length === ZERO_PLACEMENT_COUNT && found.objectBearing ) break;
		await considerSector( sector, found, source );
	}
	return found;
}

/*
================
stagingSectorFile

A discovered sector's file in a staging extraction root, by its
coordinates: discovery names game paths now, the fixture copies from
disk.
================
*/
function stagingSectorFile( extracted, sector, suffix ) {
	return path.join( extracted, "Map_extracted", String( sector.sectorY ), `${sector.sectorX}${suffix}` );
}

/*
================
completeTileNames

The DDJ file names of every terrain tile a sector uses, or null when a
tile is not in the catalogue or its file is not on disk.
================
*/
async function completeTileNames( sector, source ) {
	const terrainPath = stagingSectorFile( source.sourceExtracted, sector, ".m" );
	const terrain = parseJmxMapTerrain( await readFile( terrainPath ), terrainPath );
	const tileIds = [ ...new Set( terrain.blocks.flatMap( ( block ) => block.textureIds ) ) ];
	const ddjNames = tileIds.map( ( id ) => source.catalog.entriesById[String( id )]?.ddjFileName );
	if ( ddjNames.some( ( name ) => !name ) ) return null;
	const present = await Promise.all(
		ddjNames.map( ( name ) =>
			exists( path.join( source.sourceExtracted, "Map_extracted", "tile2d", path.basename( name ) ) )
		)
	);
	return present.every( Boolean ) ? ddjNames : null;
}

/*
================
objectsResolve

Whether a sector's placed objects are few kinds and every one's source
file is on disk.
================
*/
async function objectsResolve( objectIds, source ) {
	if ( objectIds.length > OBJECT_KINDS_AT_MOST ) return false;
	for ( const objectId of objectIds ) {
		const entry = source.objectInfo.entriesById[String( objectId )];
		const file = entry &&
			path.join( source.sourceExtracted, "Data_extracted", ...entry.sourcePath.split( /[\\/]/ ) );
		if ( !file || !(await exists( file )) ) return false;
	}
	return true;
}

/*
================
considerSector

Takes a sector into the fixture when it is one the fixture still needs:
a sector with no placements while fewer than ZERO_PLACEMENT_COUNT are
chosen, or the first small object-bearing one.
================
*/
async function considerSector( sector, found, source ) {
	const o2Path = stagingSectorFile( source.sourceExtracted, sector, ".o2" );
	const o2 = await readFile( o2Path );
	const placements = parseJmxMapObjectPlacementO2( o2, o2Path ).placements;
	if ( placements.length === 0 ) {
		await considerEmptySector( sector, found, source );
		return;
	}
	if ( found.objectBearing || placements.length > PLACEMENTS_AT_MOST ) return;
	const objectIds = [ ...new Set( placements.map( ( placement ) => placement.objectId ) ) ];
	if ( !(await objectsResolve( objectIds, source )) ) return;
	const ddjNames = await completeTileNames( sector, source );
	if ( ddjNames ) found.objectBearing = { sector, ddjNames, objectIds };
}

/*
================
considerEmptySector
================
*/
async function considerEmptySector( sector, found, source ) {
	if ( found.chosen.length >= ZERO_PLACEMENT_COUNT ) return;
	const ddjNames = await completeTileNames( sector, source );
	if ( ddjNames ) found.chosen.push( { sector, ddjNames } );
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
		queue.push( ...(await namedResources( from, relative )) );
	}
	for ( const relative of copied.filter( ( name ) => name.toLowerCase().endsWith( ".ddj" ) ) ) {
		await copyConvertedImages( fixtureRoot, source, relative );
	}
	return true;
}

/*
================
namedResources

What a copied resource names, as the production parsers read it: a
BSR's mesh and material-set paths, a material set's textures.
================
*/
async function namedResources( from, relative ) {
	const lower = relative.toLowerCase();
	if ( lower.endsWith( ".bsr" ) ) {
		const resource = parseJmxResourceBsr( await readFile( from ), relative );
		return [ ...(resource.meshPaths ?? []), ...(resource.materialPaths ?? []) ];
	}
	if ( !lower.endsWith( ".bmt" ) ) return [];
	const set = parseJmxBmtMaterialSet( await readFile( from ), relative );
	return set.materials.map( ( material ) => resolveBmtTexturePath( relative, material.textureName ) ).filter(
		Boolean
	);
}

/*
================
copyConvertedImages

The converted staging image of a copied DDJ, when the material ships
through the converted path instead of a block container.
================
*/
async function copyConvertedImages( fixtureRoot, source, relative ) {
	const places = CONVERTED_SUFFIXES.flatMap( ( suffix ) =>
		IMAGE_TREES.map( ( tree ) => [ tree, relative.replace( /\.ddj$/i, suffix ).split( "/" ) ] )
	);
	for ( const [tree, parts] of places ) {
		const imageFrom = path.join( source.images, tree, ...parts );
		if ( !(await exists( imageFrom )) ) continue;
		const imageTo = path.join( fixtureRoot, "generated", "intermediate", "images", tree, ...parts );
		await mkdir( path.dirname( imageTo ), { recursive: true } );
		await copyFile( imageFrom, imageTo );
	}
}

/*
================
copyObjectClosures

copyObjectClosure for every placed object of the fixture; false when
one cannot be built by the production producers.
================
*/
async function copyObjectClosures( root, mapRoot, source, objectIds ) {
	const objectInfo = await readJmxMapObjectInfo( path.join( source.extracted, "Map_extracted", "object.ifo" ) );
	for ( const objectId of objectIds ) {
		if ( !(await copyObjectClosure( root, mapRoot, source, objectInfo.entriesById[String( objectId )] )) ) {
			return false;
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
				stagingSectorFile( source.extracted, sector, suffix ),
				path.join(
					mapRoot,
					String( sector.sectorY ),
					`${sector.sectorX}${suffix}`
				)
			);
		}
		await copyFile(
			path.join(
				source.extracted,
				"Data_extracted",
				"navmesh",
				`nv_${regionId.toString( 16 ).padStart( 4, "0" )}.nvm`
			),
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
	const objectIds = chosen.flatMap( ( entry ) => entry.objectIds ?? [] );
	if ( objectIds.length > 0 && !(await copyObjectClosures( root, mapRoot, source, objectIds )) ) return null;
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
duplicateFirstPlacement

The same .o2 with its first placement placed twice: the copy sits one
unit along x with its own uid, in the same block and LOD group, whose
count grows by one. Every other byte is unchanged.
================
*/
function duplicateFirstPlacement( buffer ) {
	const first = parseJmxMapObjectPlacementO2( buffer ).placements[0];
	assert.ok( first, "the object-bearing fixture sector has no placement" );
	const countOffset = first.recordOffset - 2 - first.blockPlacementIndex * MAPO2_PLACEMENT_BYTES;
	const copy = Buffer.from( buffer.subarray( first.recordOffset, first.recordOffset + MAPO2_PLACEMENT_BYTES ) );
	copy.writeFloatLE( copy.readFloatLE( 4 ) + 1, 4 );
	copy.writeInt16LE( DUPLICATE_PLACEMENT_UID, 22 );
	const head = Buffer.from( buffer.subarray( 0, first.recordOffset + MAPO2_PLACEMENT_BYTES ) );
	head.writeUInt16LE( head.readUInt16LE( countOffset ) + 1, countOffset );
	return Buffer.concat( [ head, copy, buffer.subarray( first.recordOffset + MAPO2_PLACEMENT_BYTES ) ] );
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
function driverSource( { builderUrl, ledgerUrl, runUrl, gameTreeUrl } ) {
	return `
import fs from "node:fs";
import path from "node:path";
const wallStart = performance.now();
const cpuStart = process.cpuUsage();
let reads = 0, readBytes = 0, writes = 0, writeBytes = 0, stats = 0, listings = 0, o2Reads = 0;
// Time spent inside filesystem calls, summed over calls (concurrent
// calls overlap, so it can exceed wall time): the I/O share of an
// action, reported beside wall and CPU time instead of guessed.
let ioMs = 0;
// Reads split by the configured root they fall under; the fixture's
// own roots, never a path rebuilt from a guess.
const fixtureConfig = JSON.parse(process.env.FIXTURE_CONFIG);
const treeRoots = [
	["map", path.join(fixtureConfig.extracted, "Map_extracted")],
	["data", path.join(fixtureConfig.extracted, "Data_extracted")],
	["public", fixtureConfig.publicRoot],
	["records", fixtureConfig.recordsRoot]
].map(([name, root]) => [name, path.resolve(root).toLowerCase() + path.sep]);
const readsByTree = { map: 0, data: 0, public: 0, records: 0, other: 0 };
const treeOf = (file) => {
	const named = path.resolve(String(file)).toLowerCase();
	for (const [name, root] of treeRoots) if (named.startsWith(root)) return name;
	return "other";
};
// DRIVER_TRACE=1 lists every write and every read outside the
// fixture's roots on stderr: where an action's I/O went, by name.
const trace = process.env.DRIVER_TRACE === "1";
const countRead = (file, bytes) => {
	if (trace && treeOf(file) === "other") process.stderr.write("READ " + String(file) + "\\n");
	reads += 1;
	readBytes += bytes;
	readsByTree[treeOf(file)] += 1;
	if (String(file).endsWith(".o2")) o2Reads += 1;
};
const timedAsync = (original, after) => async (...a) => {
	const started = performance.now();
	try {
		const result = await original(...a);
		after?.(a, result);
		return result;
	} finally {
		ioMs += performance.now() - started;
	}
};
const timedSync = (original, after) => (...a) => {
	const started = performance.now();
	try {
		const result = original(...a);
		after?.(a, result);
		return result;
	} finally {
		ioMs += performance.now() - started;
	}
};
const byteLength = (data) => data?.byteLength ?? Buffer.byteLength(String(data ?? ""));
fs.promises.readFile = timedAsync(fs.promises.readFile, (a, r) => countRead(a[0], byteLength(r)));
fs.readFileSync = timedSync(fs.readFileSync, (a, r) => countRead(a[0], byteLength(r)));
// Writes into the shared object store (object meshes, object textures,
// the object index): a change that is only world usage must write none.
let objectStoreWrites = 0;
const countWrite = (file, data) => {
	if (trace) process.stderr.write("WRITE " + String(file) + "\\n");
	writes += 1;
	writeBytes += byteLength(data);
	const named = String(file).replace(/\\\\/g, "/");
	if (/\\/assets\\/world\\/outdoor\\/object[-_]/.test(named) || named.includes("/outdoor/object-resources.json")) {
		objectStoreWrites += 1;
	}
};
fs.promises.writeFile = timedAsync(fs.promises.writeFile, (a) => countWrite(a[0], a[1]));
fs.writeFileSync = timedSync(fs.writeFileSync, (a) => countWrite(a[0], a[1]));
fs.promises.stat = timedAsync(fs.promises.stat, () => { stats += 1; });
fs.statSync = timedSync(fs.statSync, () => { stats += 1; });
fs.promises.readdir = timedAsync(fs.promises.readdir, () => { listings += 1; });
fs.readdirSync = timedSync(fs.readdirSync, () => { listings += 1; });
const { syncBuiltinESMExports } = await import("node:module");
syncBuiltinESMExports();
// SQLite: statements prepared and statements executed are different
// costs; a cached prepared statement run a thousand times is a
// thousand executions, one preparation.
let dbPrepares = 0, dbExecutions = 0;
const { DatabaseSync, StatementSync } = await import("node:sqlite");
{
	const prepare = DatabaseSync.prototype.prepare;
	DatabaseSync.prototype.prepare = function (...a) { dbPrepares += 1; return prepare.apply(this, a); };
	const exec = DatabaseSync.prototype.exec;
	DatabaseSync.prototype.exec = function (...a) { dbExecutions += 1; return exec.apply(this, a); };
	for (const method of ["run", "get", "all", "iterate"]) {
		const original = StatementSync.prototype[method];
		StatementSync.prototype[method] = function (...a) { dbExecutions += 1; return original.apply(this, a); };
	}
}
const builder = await import(${JSON.stringify( builderUrl )});
const ledger = await import(${JSON.stringify( ledgerUrl )});
const outdoorRun = await import(${JSON.stringify( runUrl )});
const cfg = JSON.parse(process.env.FIXTURE_CONFIG);
// The builder reads the game tree: the fixture's extracted tree over
// no archives, the shape its game root holds on disk.
const gameTree = await import(${JSON.stringify( gameTreeUrl )});
gameTree.useBuildGameTree( gameTree.createGameTree( {
	archiveRoot: null,
	overlays: [ { root: cfg.extracted, folderOf: gameTree.EXTRACTED_LAYOUT } ]
} ) );
let killed = false;
const builtIds = [];
// The outdoor entry's own run (outdoorBuildRun.mjs): a vouched publication
// opened in the fixture's ledger (SRO_GENERATED_ROOT), the builder, the
// commit. The image pass is the fixture's already converted images.
const steps = {
	convertImages: async () => ({ status: 0 }),
	build: (options) => builder.buildOutdoorWorldRegionResources(options),
	beginPublication: ledger.beginPublication,
	commitPublication: ledger.commitPublication
};
const result = await outdoorRun.runOutdoorBuild({
	regionIds: [],
	extractedRoot: cfg.extracted,
	gameRoot: cfg.gameRoot,
	recordsRoot: cfg.recordsRoot,
	publicRoot: cfg.publicRoot,
	jobs: Number(process.env.JOBS ?? 4),
	updateCatalog: false,
	force: process.env.FORCE === "1",
	onProgress: (progress) => {
		if (progress.status === "built") builtIds.push(String(progress.regionId));
		if (process.env.MODE === "build-kill" && progress.status === "built" && !killed) {
			killed = true;
			// The checkpoint proof, flushed to disk before the kill:
			// the parent verifies this file exists, names the region
			// that was just built, and that no RESULT line followed.
			fs.writeFileSync(process.env.CHECKPOINT_FILE, String(progress.regionId));
			process.kill(process.pid, "SIGKILL");
		}
	}
}, steps);
console.log("RESULT " + JSON.stringify({
	built: result.built, reused: result.reused, restored: result.restored, builtIds,
	published: result.published,
	rebuiltBecause: result.rebuiltBecause, phases: Object.keys(result.phaseSeconds),
	wallMs: Math.round(performance.now() - wallStart),
	cpuMs: Math.round((process.cpuUsage(cpuStart).user + process.cpuUsage(cpuStart).system) / 1000),
	ioMs: Math.round(ioMs),
	reads, readsByTree, readBytes, writes, writeBytes, objectStoreWrites, stats, listings, o2Reads, dbPrepares, dbExecutions
}));
`;
}

/*
================
runAction

One supervised builder action in a fresh child process: the spawn
timeout is the external supervisor, and a timeout or nonzero exit
fails the action with the child's output. Every incremental action
(warm reuse, one change, CAS repair, the interrupted build and its
recovery) runs under the five-second smoke budget, which is never
raised. A cold build is not an incremental smoke: it is a benchmark,
reported as its own row (kind "cold") and supervised only by a hang
guard that says nothing about speed.
================
*/
const COLD_HANG_GUARD_MS = 120000;
const COLD_ACTIONS = new Set( [ "cold-build", "reference-rebuild" ] );

async function runAction( driverPath, fixture, mode, report, extraEnv = {} ) {
	const started = performance.now();
	const checkpointFile = path.join( fixture.generated, "..", "kill-checkpoint.txt" );
	const cold = COLD_ACTIONS.has( mode );
	const child = spawnSync( process.execPath, [ driverPath ], {
		timeout: cold ? COLD_HANG_GUARD_MS : ACTION_BUDGET_MS,
		encoding: "utf8",
		env: {
			...process.env,
			// The child's paths roots are the fixture's own: readers the
			// lane has not moved yet (the object builder) resolve their
			// files against them, and the read tracker keys listings by
			// them - a root outside the fixture records the listing of
			// every shared ancestor (D:\, D:\Temp) as an input and the
			// shared stores then never match their own records.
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
		report.push( { action: mode, kind: "smoke", ms, killedAtRegion: checkpointRegion } );
		return { killedAtRegion: checkpointRegion };
	}
	assert.equal(
		child.status,
		0,
		`${mode}: child failed (${child.error?.code ?? child.signal}): ${child.stderr?.slice( -1500 )}`
	);
	const line = (child.stdout ?? "").split( "\n" ).find( ( entry ) => entry.startsWith( "RESULT " ) );
	assert.ok( line, `${mode}: no RESULT line: ${(child.stdout ?? "").slice( -500 )} ${child.stderr?.slice( -500 )}` );
	const result = JSON.parse( line.slice( "RESULT ".length ) );
	report.push( { action: mode, kind: cold ? "cold" : "smoke", ms, ...result } );
	return result;
}

/*
================
hashedBundles

The sha256 of each sector's published bundle, by sector id.
================
*/
async function hashedBundles( sectors, bundlePathFor ) {
	const hashes = {};
	for ( const sector of sectors ) hashes[sector.id] = sha256( await readFile( bundlePathFor( sector ) ) );
	return hashes;
}

/*
================
buildModuleUrl

A build module's file URL, for the driver to import.
================
*/
function buildModuleUrl( ...parts ) {
	return pathToFileURL( path.join( WORLD_DIR, "..", "..", "build", ...parts ) ).href;
}

/*
================
claimedBundle

A region's bundle as the ledger claims it: the public path of the file
the builder publishes (outdoorRegionBundleFile), not its .json name.
================
*/
function claimedBundle( fixture, regionId ) {
	const file = outdoorRegionBundleFile( regionId, fixture.publicRoot );
	return "/" + path.relative( fixture.publicRoot, file ).split( path.sep ).join( "/" );
}

/*
================
ledgerState

The fixture ledger's word on the outdoor owner: whether its unfinished
marker stands, and the public paths its committed record claims.
================
*/
async function ledgerState( fixture ) {
	const root = path.join( fixture.generated, "publication-ledger" );
	const dirty = await exists( path.join( root, `${OUTDOOR_OWNER}.dirty` ) );
	const text = await readFile( path.join( root, `${OUTDOOR_OWNER}.json` ), "utf8" ).catch( () => null );
	return { dirty, claims: text === null ? [] : JSON.parse( text ).files ?? [] };
}

/*
================
removeFixture

Removes a test's fixture tree, unless SRO_E2E_KEEP asks to look at it.
================
*/
async function removeFixture( root ) {
	if ( process.env.SRO_E2E_KEEP ) {
		console.log( `fixture kept at ${root}` );
		return;
	}
	await rm( root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } );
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
	t.after( () => removeFixture( root ) );
	const fixture = await buildFixture( root, entries, source );
	if ( !fixture ) {
		t.skip( "fixture sources (object closure or converted images) not present on this machine" );
		return;
	}
	const driverPath = path.join( root, "driver.mjs" );
	const builderUrl = pathToFileURL(
		path.join( WORLD_DIR, "..", "..", "build", "world", "buildOutdoorWorldRegionResources.mjs" )
	).href;
	const gameTreeUrl = pathToFileURL(
		path.join( WORLD_DIR, "..", "..", "lib", "gameTree.mjs" )
	).href;
	await writeFile(
		driverPath,
		driverSource( {
			builderUrl,
			ledgerUrl: buildModuleUrl( "shared", "publicationLedger.mjs" ),
			runUrl: buildModuleUrl( "world", "outdoorBuildRun.mjs" ),
			gameTreeUrl
		} )
	);
	const sectors = entries.map( ( entry ) => entry.sector );
	const bundlePathFor = ( sector ) => outdoorRegionBundleFile( sector.id, fixture.publicRoot );
	const bundleHashes = () => hashedBundles( sectors, bundlePathFor );

	const cold = await runAction( driverPath, fixture, "cold-build", report );
	assert.equal( cold.built, sectorCount );
	assert.equal( cold.published, true );
	// The pass says why it generated what it generated, and where its time went.
	assert.deepEqual(
		cold.rebuiltBecause.map( ( row ) => [ row.reason, row.count ] ),
		[ [ "no record", sectorCount ] ]
	);
	assert.deepEqual( cold.phases, [ "shared stores", "shared context", "regions", "kept check", "routing" ] );

	const warm = await runAction( driverPath, fixture, "warm-reuse", report );
	assert.deepEqual(
		{ built: warm.built, reused: warm.reused, restored: warm.restored },
		{ built: 0, reused: sectorCount, restored: 0 }
	);
	assert.deepEqual( warm.rebuiltBecause, [], "a pass that generates nothing has no reason to give" );
	assert.ok(
		warm.o2Reads <= sectorCount,
		`warm action read .o2 ${warm.o2Reads} times for ${sectorCount} sectors (duplicates across phases)`
	);

	// One controlled change in one region of the complete fixture.
	const changedPath = stagingSectorFile( fixture.extracted, sectors[0], ".m" );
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
	assert.deepEqual(
		changed.rebuiltBecause,
		[ { reason: "its map files changed", count: 1, example: String( sectors[0].id ) } ],
		"the one rebuilt region names what moved"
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

	// Interruption with real work: three regions' inputs change,
	// an incremental build (one job, so exactly one region commits)
	// is killed right after its first region's record commits. The
	// next build must keep that finished region and execute only
	// the two changed regions that never finished; the result must
	// equal a clean rebuild byte for byte.
	const killTargets = sectors.slice( 0, 3 ).map( ( sector ) => sector.id );
	for ( const sector of sectors.slice( 0, 3 ) ) {
		const terrainPath = stagingSectorFile( fixture.extracted, sector, ".m" );
		const terrainBytes = await readFile( terrainPath );
		// Another height byte than the one-change edit, so no
		// region returns to bytes an earlier action committed.
		terrainBytes[26] ^= 0x01;
		await writeFile( terrainPath, terrainBytes );
	}
	const { killedAtRegion } = await runAction( driverPath, fixture, "build-kill", report, { JOBS: "1" } );
	assert.ok( killTargets.includes( killedAtRegion ), `the kill landed on unchanged region ${killedAtRegion}` );
	assert.equal( (await ledgerState( fixture )).dirty, true, "the killed run left the ledger's unfinished marker" );
	// The resume goes through the same vouched publication: the ledger
	// takes the regions the killed run finished on their builder records,
	// so the commit is not refused and nothing is forced to rebuild.
	const recovered = await runAction( driverPath, fixture, "interruption-recovery", report );
	assert.equal( recovered.published, true );
	const committed = await ledgerState( fixture );
	assert.equal( committed.dirty, false, "the resumed run committed the publication" );
	assert.ok(
		committed.claims.includes( claimedBundle( fixture, killedAtRegion ) ),
		"the region the killed run finished is claimed by the committed record"
	);
	assert.deepEqual(
		[ ...recovered.builtIds ].sort(),
		killTargets.filter( ( id ) => id !== killedAtRegion ).sort(),
		"recovery must execute exactly the changed regions the killed build did not finish"
	);
	assert.equal( recovered.restored, 0 );
	assert.equal( recovered.reused, sectorCount - recovered.built, "the finished region is kept, not rebuilt" );
	const recoveredHashes = await bundleHashes();
	assert.notEqual(
		recoveredHashes[killedAtRegion],
		referenceHashes[killedAtRegion],
		"the change reached the bundle"
	);

	// The byte-for-byte proof: a clean forced rebuild of the same
	// inputs (a cold benchmark row, not a smoke) writes exactly the
	// bytes the interrupted-then-recovered sequence left.
	await runAction( driverPath, fixture, "reference-rebuild", report, { FORCE: "1" } );
	assert.deepEqual(
		await bundleHashes(),
		recoveredHashes,
		"recovered bundle bytes must equal a clean rebuild's bytes"
	);

	// A placement-count change: the object-bearing sector gains a
	// second copy of an object it already places. Its region must
	// rebuild (its bundle lists the placement); the shared object
	// store must not - no mesh, texture or index is written.
	const bearing = sectors[sectors.length - 1];
	const o2Path = stagingSectorFile( fixture.extracted, bearing, ".o2" );
	await writeFile( o2Path, duplicateFirstPlacement( await readFile( o2Path ) ) );
	const counted = await runAction( driverPath, fixture, "placement-count", report );
	assert.deepEqual( counted.builtIds, [ bearing.id ], "only the sector whose placements moved rebuilds" );
	assert.equal( counted.objectStoreWrites, 0, "a placement count rebuilt shared object resources" );

	console.log( report.map( ( row ) => JSON.stringify( row ) ).join( "\n" ) );
});
