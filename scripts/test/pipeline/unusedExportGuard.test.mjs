/*
===========================================================================

unusedExportGuard.test.mjs - an unused export in a shared module reruns nothing

The guard over the real pipeline, not a fixture: #4596 added one constant
and two helpers no step called to world/constants.mjs and world/io.mjs,
and r204n reran 17 variant steps (about 1000 s) and three asset lanes on
an otherwise unchanged tree, because the code keys took shared modules
whole. Every resource lane is keyed here as the build keys it, by what
its function reaches (resourceLanes.mjs laneSeeds, codeStamp.mjs
exportsCodeHash), and every build script that still runs as a program
(isMainScript) as the release graph keys it (codeHash); then every
module their closures share gains an export nothing reads, and no key
may move. A new script, lane or shared module is covered the day it
lands.

The closures are copied once into a temporary tree, so the checkout is
never written.

===========================================================================
*/
import assert from "node:assert/strict";
import { appendFile, cp, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as resourceLanes from "../../build/resourceLanes.mjs";
import { closureEntries, codeClosure, codeHash, exportsCodeHash } from "../../build/shared/codeStamp.mjs";
import { listFiles } from "../../lib/fsUtils.mjs";

const repository = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../../.." );
const BUILD_ROOT = path.join( repository, "scripts", "build" );
const RUNNABLE = /\bisMainScript\s*\(/;
// The module the lanes live in, and how a lane function is told from its
// other exports.
const LANES_MODULE = path.join( BUILD_ROOT, "resourceLanes.mjs" );
const LANE_NAME = /Lane$/;
// The build's eight lanes and at least two programs.
const KEYS_AT_LEAST = 10;
const UNUSED_EXPORT =
	"\nexport const GUARD_UNUSED_EXPORT = 1;\nexport function guardUnusedHelper() {\n\treturn 1;\n}\n";

/*
================
keyedEntries

Every build module a key is taken from whole: the lanes' module (its
closure is what the lanes can reach) and every build script that runs
as a program.
================
*/
async function keyedEntries() {
	const entries = new Set( [ LANES_MODULE ] );
	for ( const file of await listFiles( BUILD_ROOT, { extensions: [ ".mjs" ] } ) ) {
		if ( RUNNABLE.test( await readFile( file, "utf8" ) ) ) entries.add( file );
	}
	return [ ...entries ].sort();
}

/*
================
copiedClosures

Copies every file the entries can run into the temporary tree and
returns them.
================
*/
async function copiedClosures( entries, inside ) {
	const files = new Set();
	for ( const entry of entries ) {
		for ( const file of await codeClosure( entry, repository ) ) files.add( file );
	}
	for ( const file of files ) await cp( file, inside( file ) );
	return files;
}

/*
================
wholePrograms

The files a key reaches whole: each entry, and every Node script a
Python helper in its closure runs. Programs, not shared code.
================
*/
async function wholePrograms( entries ) {
	const programs = new Set();
	for ( const entry of entries ) {
		for ( const program of await closureEntries( entry, repository ) ) programs.add( program );
	}
	return programs;
}

/*
================
laneKeys

Each lane's key over a tree, by lane function name: what the function
reaches, as the build's memo takes it (laneMemo.mjs laneParts).
================
*/
async function laneKeys( inside, root ) {
	const keys = {};
	for ( const lane of Object.values( resourceLanes ).filter( value => LANE_NAME.test( value?.name ?? "" ) ) ) {
		const seeds = resourceLanes.laneSeeds( lane ).map( seed => ({ ...seed, file: inside( seed.file ) }) );
		keys[lane.name] = await exportsCodeHash( seeds, root );
	}
	return keys;
}

/*
================
programKeys

Each program's key over a tree, by repository path (codeStamp.mjs
codeHash).
================
*/
async function programKeys( programs, inside, root ) {
	const keys = {};
	for ( const program of programs ) {
		keys[path.relative( repository, program )] = await codeHash( inside( program ), root );
	}
	return keys;
}

test(
	"an unused export in every shared module moves no lane's and no build script's code key",
	{ timeout: 300000 },
	async t => {
		const entries = await keyedEntries();
		const programs = entries.filter( entry => entry !== LANES_MODULE );
		const temporary = await mkdtemp( path.join( os.tmpdir(), "sro-unused-export-" ) );
		t.after( () => rm( temporary, { recursive: true, force: true } ) );
		const inside = file => path.join( temporary, path.relative( repository, file ) );
		const shared = new Set(
			[ ...await copiedClosures( entries, inside ) ].filter( file => file.endsWith( ".mjs" ) )
		);
		for ( const program of await wholePrograms( programs ) ) shared.delete( program );
		// The lanes' own module is shared code to each lane: an export a lane
		// never names must not move that lane.
		shared.add( LANES_MODULE );
		const keys = async () => ({
			...await programKeys( programs, inside, temporary ),
			...await laneKeys( inside, temporary )
		});
		const before = await keys();
		assert.ok( Object.keys( before ).length >= KEYS_AT_LEAST, `found only ${Object.keys( before ).length} keys` );
		assert.ok( shared.size > 0 );
		for ( const file of shared ) await appendFile( inside( file ), UNUSED_EXPORT );
		const after = await keys();
		const moved = Object.keys( before ).filter( key => after[key] !== before[key] );
		assert.deepEqual( moved, [], `an unused export moved these keys: ${moved.join( ", " )}` );
	}
);
