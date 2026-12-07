/*
===========================================================================

runTemp.test.mjs - a run's temp goes with the run; a killed run's goes
with the next one

The run folder is checked through real child processes (a clean exit
removes it, a killed process leaves it for the next sweep); the sweep's
rules run against a scratch "system temp" with an injected clock and
process table.

===========================================================================
*/

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
	appendScratchLine,
	defaultRunRoot,
	isRunScratchFile,
	RUN_TEMP_ENV,
	runScratchFolder,
	sweepRunTemp
} from "../../lib/runTemp.mjs";

const RUN_TEMP_MODULE = pathToFileURL(
	path.join( path.dirname( fileURLToPath( import.meta.url ) ), "..", "..", "lib", "runTemp.mjs" )
).href;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = Date.UTC( 2026, 11, 1 );

/*
================
scratchTemp

A stand-in for the system temp, removed after the test.
================
*/
function scratchTemp( t ) {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "run-temp-test-" ) );
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) );
	return root;
}

/*
================
folder

A folder whose modification time is ageMs before NOW, with an owner
record when owner is given.
================
*/
function folder( root, relative, ageMs, owner = undefined ) {
	const full = path.join( root, relative );
	fs.mkdirSync( full, { recursive: true } );
	if ( owner ) fs.writeFileSync( path.join( full, "owner.json" ), JSON.stringify( owner ) );
	const when = new Date( NOW - ageMs );
	fs.utimesSync( full, when, when );
	return full;
}

/*
================
runChild

Runs a module body in a fresh Node with no parent run, so it opens its
own run folder under systemTemp's run-temp (the run root, injected).
================
*/
function runChild( body, systemTemp ) {
	const env = { ...process.env };
	delete env[RUN_TEMP_ENV];
	const source = `import { openRunTemp } from ${JSON.stringify( RUN_TEMP_MODULE )};\n${body}`;
	return spawnSync( process.execPath, [ "--input-type=module", "-e", source, systemTemp ], {
		env,
		encoding: "utf8",
		timeout: 60_000
	} );
}

test("a run's temp folder holds what it makes in the temp and is gone when it exits", ( t ) => {
	const systemTemp = scratchTemp( t );
	const child = runChild(
		`import fs from "node:fs"; import os from "node:os"; import path from "node:path";
		const folder = openRunTemp( { systemTemp: process.argv[1], runRoot: process.argv[1] + "/run-temp" } );
		const made = fs.mkdtempSync( path.join( os.tmpdir(), "sro-made-" ) );
		console.log( JSON.stringify( { folder, made, temp: process.env.TEMP, tmpdir: process.env.TMPDIR } ) );`,
		systemTemp
	);
	assert.equal( child.status, 0, child.stderr );
	const report = JSON.parse( child.stdout.trim() );
	assert.equal( path.dirname( report.folder ), path.join( systemTemp, "run-temp" ) );
	assert.equal( report.temp, report.folder );
	assert.equal( report.tmpdir, report.folder );
	assert.equal( path.dirname( report.made ), report.folder, "mkdtemp landed in the run's folder" );
	assert.equal( fs.existsSync( report.folder ), false, "the run's folder went with the run" );
});

test("a nested run keeps its parent's folder", ( t ) => {
	const systemTemp = scratchTemp( t );
	const child = runChild(
		`const outer = openRunTemp( { systemTemp: process.argv[1], runRoot: process.argv[1] + "/run-temp" } );
		const inner = openRunTemp( { systemTemp: process.argv[1], runRoot: process.argv[1] + "/run-temp" } );
		console.log( JSON.stringify( { outer, inner, temp: process.env.TEMP } ) );`,
		systemTemp
	);
	assert.equal( child.status, 0, child.stderr );
	const report = JSON.parse( child.stdout.trim() );
	assert.equal( report.inner, null );
	assert.equal( report.temp, report.outer );
});

test("a killed run's folder stays until the next run sweeps it", ( t ) => {
	const systemTemp = scratchTemp( t );
	const child = runChild(
		`const folder = openRunTemp( { systemTemp: process.argv[1], runRoot: process.argv[1] + "/run-temp" } );
		console.log( folder );
		process.kill( process.pid, "SIGKILL" );`,
		systemTemp
	);
	const left = child.stdout.trim();
	assert.ok( fs.existsSync( left ), "a killed run cannot clean up" );
	const removed = sweepRunTemp( { systemTemp, runRoot: path.join( systemTemp, "run-temp" ) } );
	assert.deepEqual( removed, [ left ] );
	assert.equal( fs.existsSync( left ), false );
});

test("the sweep takes dead, ancient and unowned run folders and spares live ones", ( t ) => {
	const systemTemp = scratchTemp( t );
	const runRoot = path.join( systemTemp, "run-temp" );
	const live = folder( systemTemp, "run-temp/live", HOUR_MS, { pid: 11, startedMs: NOW - HOUR_MS } );
	const dead = folder( systemTemp, "run-temp/dead", HOUR_MS, { pid: 12, startedMs: NOW - HOUR_MS } );
	const ancient = folder( systemTemp, "run-temp/ancient", 3 * DAY_MS, { pid: 11, startedMs: NOW - 3 * DAY_MS } );
	const unownedOld = folder( systemTemp, "run-temp/unowned-old", 2 * HOUR_MS );
	const unownedNew = folder( systemTemp, "run-temp/unowned-new", 10 * 60 * 1000 );
	// The system temp's old run root drains under the same rule.
	const legacyDead = folder( systemTemp, "sro-runs/dead", HOUR_MS, { pid: 12, startedMs: NOW - HOUR_MS } );
	const legacyLive = folder( systemTemp, "sro-runs/live", HOUR_MS, { pid: 11, startedMs: NOW - HOUR_MS } );
	const removed = sweepRunTemp( { systemTemp, runRoot, now: NOW, isAlive: ( pid ) => pid === 11 } );
	assert.deepEqual( removed.sort(), [ ancient, dead, unownedOld, legacyDead ].sort() );
	assert.ok( fs.existsSync( legacyLive ) );
	assert.ok( fs.existsSync( live ) );
	assert.ok( fs.existsSync( unownedNew ), "a run that has not written its record yet keeps its folder" );
});

test("the sweep takes week-old mkdtemp leftovers and nothing of another shape", ( t ) => {
	const systemTemp = scratchTemp( t );
	const old = 8 * DAY_MS;
	const nodeShape = folder( systemTemp, "sro-test-inputs-rFcT69", old );
	const pythonShape = folder( systemTemp, "sro-convert-05uobx_s", old );
	const young = folder( systemTemp, "sro-convert-0d03buz2", 2 * DAY_MS );
	const handMade = folder( systemTemp, "sro-live-data", old );
	const sevenCharacters = folder( systemTemp, "sro-catalogue-manual2", old );
	const notOurs = folder( systemTemp, "vscode-stable-abcdef", old );
	const removed = sweepRunTemp( {
		systemTemp,
		runRoot: path.join( systemTemp, "run-temp" ),
		now: NOW,
		isAlive: () => true
	} );
	assert.deepEqual( removed.sort(), [ nodeShape, pythonShape ].sort() );
	for ( const kept of [ young, handMade, sevenCharacters, notOurs ] ) {
		assert.ok( fs.existsSync( kept ), `${path.basename( kept )} is kept` );
	}
});

test("the run root is the system temp's sro-runs unless the workstation names one", () => {
	const systemTemp = path.resolve( os.tmpdir(), "system" );
	assert.equal( defaultRunRoot( {}, systemTemp ), path.join( systemTemp, "sro-runs" ) );
	const named = path.resolve( os.tmpdir(), "project", "build", "temp", "run-temp" );
	assert.equal( defaultRunRoot( { SRO_RUN_TEMP_ROOT: named }, systemTemp ), named );
});

test("a run root inside a checkout or a relative one is refused", () => {
	const checkout = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", "..", ".." );
	assert.throws(
		() => defaultRunRoot( { SRO_RUN_TEMP_ROOT: path.join( checkout, ".state", "run-temp" ) } ),
		/outside every checkout/
	);
	assert.throws( () => defaultRunRoot( { SRO_RUN_TEMP_ROOT: "temp/run-temp" } ), /absolute/ );
});

test("a scratch folder takes the swept shape and its sink appends line by line", () => {
	const folder = runScratchFolder( "sro-heard-" );
	try {
		assert.match( path.basename( folder ), /^sro-heard-[A-Za-z0-9]{6}$/ );
		const sink = path.join( folder, "heard.txt" );
		appendScratchLine( sink, "flag SRO_A\tnode" );
		appendScratchLine( sink, "flag SRO_B\tnode" );
		assert.equal( fs.readFileSync( sink, "utf8" ), "flag SRO_A\tnode\nflag SRO_B\tnode\n" );
	} finally {
		fs.rmSync( folder, { recursive: true, force: true } );
	}
});

test("a file under a run scratch folder is named by the folder's shape (#5569)", () => {
	assert.equal(
		isRunScratchFile(
			path.join( "H:", "temp", "sro-runs", "46796-mx9feg4u", "sro-lens-out-SzrTKy", "lens1.texture" )
		),
		true
	);
	assert.equal( isRunScratchFile( path.join( "D:", "Temp", "sro-heard-rByOAK", "heard.txt" ) ), true );
	assert.equal(
		isRunScratchFile( path.join( "D:", "Temp", "sro-lens-out-SzrTKy" ) ),
		true,
		"the folder itself, listed"
	);
	assert.equal(
		isRunScratchFile( path.join( "H:", "game", "sro-lens-out", "lens1.texture" ) ),
		false,
		"no random part"
	);
	assert.equal( isRunScratchFile( path.join( "H:", "game", "res", "lens1.texture" ) ), false );
	assert.equal( isRunScratchFile( "game:Map/res/fixture.bsr" ), false, "portable keys are not paths" );
});

test("a scratch append outside a run scratch folder, or a prefix the sweep cannot see, is refused", () => {
	assert.throws( () => runScratchFolder( "heard-" ), /not an sro-<words>- prefix/ );
	const outside = path.join( os.tmpdir(), "not-scratch", "heard.txt" );
	assert.throws( () => appendScratchLine( outside, "flag SRO_A\tnode" ), /not in a run scratch folder/ );
	assert.equal( fs.existsSync( outside ), false );
});
