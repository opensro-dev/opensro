/*
===========================================================================

execution-facts.test.mjs - per-file facts are the same whoever extracts them

The execution graph's checker facts are cached per file and extracted in
worker threads (tools/execution/facts.mjs). That is only sound when a
file's facts do not depend on which other files one program was asked
about, and when a file's key changes exactly when its type closure does.
These tests hold both on a closed fixture project, and that the shared
store stays within its byte budget.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { executionFlow } from "../../tools/execution/flow.mjs";
import { extractFacts, factKeys, readProject } from "../../tools/execution/facts.mjs";
import { pruneStore, readStored, writeStored } from "../../tools/execution/facts-store.mjs";

const TSCONFIG = {
	compilerOptions: {
		strict: true,
		target: "ES2022",
		// No DOM: every program the tests build would parse lib.dom.d.ts again,
		// most of this file's time on the two-core CI runner.
		lib: [ "ES2022" ],
		types: [],
		module: "ESNext",
		moduleResolution: "Bundler",
		noEmit: true
	},
	include: [ "src/**/*.ts" ]
};
const FACTS_MODULE = fileURLToPath( new URL( "../../tools/execution/facts.mjs", import.meta.url ) );
const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
// Past the shared cache retention (cacheRetention.mjs, 14 days).
const PAST_RETENTION_MS = 15 * DAY_MS;
// The store's own folders; anything else at its root is a stray.
const STORE_FOLDERS = [ "keys", "facts" ];

/*
================
project

A scratch project: two resource owners with a dispose each, a loop that
disposes both through one union-typed variable (the UI's shape), and a
file that imports neither.
================
*/
function project( t ) {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), "sro-execution-facts-" ) );
	t.after( () => fs.rmSync( dir, { recursive: true, force: true } ) );
	const write = ( name, text ) => {
		const file = path.join( dir, name );
		fs.mkdirSync( path.dirname( file ), { recursive: true } );
		fs.writeFileSync( file, text );
	};
	write( "tsconfig.json", JSON.stringify( TSCONFIG ) );
	write( "src/engine/ownership.json", JSON.stringify( { bootstrap: "src/main.ts", workers: {} } ) );
	write(
		"src/a.ts",
		"export function createA() {\n\treturn { dispose() { return 1; } };\n}\n"
	);
	write(
		"src/b.ts",
		"export function createB() {\n\treturn { dispose() { return 'b'; }, extra: 2 };\n}\n"
	);
	write(
		"src/main.ts",
		'import { createA } from "./a";\nimport { createB } from "./b";\n' +
			"export function shutdown() {\n\tfor ( const owner of [ createA(), createB() ] ) owner.dispose();\n}\n"
	);
	write( "src/other.ts", "export function other() {\n\treturn 3;\n}\n" );
	return dir;
}

/*
================
a call through a union reaches every member's function

The fixture's loop disposes both owners through one union-typed variable;
the call's targets are both dispose functions.
================
*/
test("a call through a union reaches every member's function", ( t ) => {
	const dir = project( t );
	const graph = executionFlow( dir );
	const call = graph.calls.find( c => c.expression === "owner.dispose" );
	assert.ok( call, "the loop's dispose call is in the graph" );
	assert.deepEqual( call.targets, [
		"src/a.ts#module/createA/dispose",
		"src/b.ts#module/createB/dispose"
	] );
});

/*
================
a file's facts do not depend on what else one program extracts

main.ts extracted alone, with every source, and with every source in
reverse order gives the same facts: a worker's share cannot change them.
================
*/
test("a file's facts do not depend on what else one program extracts", ( t ) => {
	const dir = project( t );
	const { sources } = readProject( dir );
	const main = sources.find( file => file.endsWith( "/main.ts" ) );
	const together = extractFacts( dir, sources );
	const alone = extractFacts( dir, [ main ] );
	const reversed = extractFacts( dir, [ ...sources ].reverse() );
	const ofMain = list => list.find( facts => facts.file === "src/main.ts" );
	assert.deepEqual( alone[0], ofMain( together ) );
	assert.deepEqual( ofMain( reversed ), ofMain( together ) );
});

/*
================
a key changes with its type closure and only with it

An edit to b.ts re-keys main.ts, which imports it, and not other.ts.
================
*/
test("a key changes with its type closure and only with it", ( t ) => {
	const dir = project( t );
	const keyOf = name => {
		const project_ = readProject( dir );
		const keys = factKeys( dir, project_ );
		return keys.get( project_.sources.find( file => file.endsWith( `/${name}` ) ) );
	};
	const main = keyOf( "main.ts" ), other = keyOf( "other.ts" );
	fs.appendFileSync( path.join( dir, "src/b.ts" ), "// edited\n" );
	assert.notEqual( keyOf( "main.ts" ), main, "main imports b: its facts are re-extracted" );
	assert.equal( keyOf( "other.ts" ), other, "other imports nothing: its facts are kept" );
});

/*
================
extraction

One extraction child, as loadFacts starts it, over a whole fixture project.
================
*/
async function extraction( dir, store, name ) {
	const project_ = readProject( dir ), keys = factKeys( dir, project_ );
	const rows = project_.sources.map( source => ({
		source,
		key: keys.get( source ),
		name: path.relative( dir, source ).replaceAll( "\\", "/" )
	}) );
	const request = path.join( dir, `${name}-request` ), reply = path.join( dir, `${name}-reply` );
	fs.writeFileSync( request, JSON.stringify( { base: dir, store, rows } ) );
	const child = spawn( process.execPath, [ FACTS_MODULE, "--execution-facts-child", request, reply ], {
		stdio: "ignore",
		windowsHide: true
	} );
	const [code] = await once( child, "exit" );
	assert.equal( code, 0 );
	return JSON.parse( fs.readFileSync( reply, "utf8" ) );
}

/*
================
two extractions started together do the work once

The second waits for the first and answers from what it stored: each holds
several gigabytes on the real client.
================
*/
test("two extractions started together do the work once", async ( t ) => {
	const dir = project( t ), store = path.join( dir, "store" );
	const [one, two] = await Promise.all( [ extraction( dir, store, "one" ), extraction( dir, store, "two" ) ] );
	assert.deepEqual( [ one.extracted, two.extracted ].sort(), [ 0, 4 ] );
	assert.deepEqual( one.facts, two.facts );
	assert.deepEqual( one.facts, extractFacts( dir, readProject( dir ).sources ) );
});

/*
================
a global augmentation changes the key of a file that never imports it
================
*/
test("a global augmentation changes the key of a file that never imports it", ( t ) => {
	// telemetry.ts's declare global adds window.sroDebug for every file; a
	// reader outside the augmenting module's import closure must not keep
	// facts extracted against the old declaration.
	const dir = project( t );
	fs.writeFileSync(
		path.join( dir, "src/augment.ts" ),
		"export {};\ndeclare global {\n\tvar sroFixture: number | undefined;\n}\n"
	);
	fs.writeFileSync(
		path.join( dir, "src/reader.ts" ),
		"export function read() {\n\treturn globalThis.sroFixture;\n}\n"
	);
	const keyOf = name => {
		const project_ = readProject( dir );
		return factKeys( dir, project_ ).get( project_.sources.find( file => file.endsWith( `/${name}` ) ) );
	};
	const reader = keyOf( "reader.ts" );
	fs.writeFileSync(
		path.join( dir, "src/augment.ts" ),
		"export {};\ndeclare global {\n\tvar sroFixture: string | undefined;\n}\n"
	);
	assert.notEqual( keyOf( "reader.ts" ), reader, "the augmentation's change reaches the reader's key" );
});

/*
================
scratchStore

An empty facts store, removed when the test ends.
================
*/
function scratchStore( t ) {
	const store = fs.mkdtempSync( path.join( os.tmpdir(), "facts-store-" ) );
	t.after( () => fs.rmSync( store, { recursive: true, force: true } ) );
	return store;
}

/*
================
age

Marks every file of the store under a key or a digest as last used ms ago.
================
*/
function age( store, ms, ...names ) {
	const when = new Date( Date.now() - ms );
	const files = STORE_FOLDERS.flatMap( folder =>
		fs.readdirSync( path.join( store, folder ) ).map( name => ({ folder, name }) )
	);
	for ( const { folder, name } of files.filter( entry => names.some( n => entry.name.startsWith( n ) ) ) ) {
		fs.utimesSync( path.join( store, folder, name ), when, when );
	}
}

/*
================
storedKeys
================
*/
function storedKeys( store ) {
	return fs.readdirSync( path.join( store, "keys" ) ).sort();
}

/*
================
identical facts under two keys are stored once

An edit anywhere in a file's type closure gives it a new key, while its
facts usually stay the same bytes (2026-12-02: 359 of 1,605 stored entries
were byte copies). Both keys read the facts; one facts file holds them.
================
*/
test("identical facts under two keys are stored once", ( t ) => {
	const store = scratchStore( t );
	const facts = { file: "src/a.ts", edges: [ "N:src/a.ts:0:4:1" ] };
	writeStored( store, "before-edit", facts );
	writeStored( store, "after-edit", facts );
	assert.deepEqual( readStored( store, "before-edit", "src/a.ts" ), facts );
	assert.deepEqual( readStored( store, "after-edit", "src/a.ts" ), facts );
	assert.equal( fs.readdirSync( path.join( store, "facts" ) ).length, 1 );
	assert.equal( readStored( store, "after-edit", "src/b.ts" ), null, "facts answer only for their own file" );
});

/*
================
a graph store reads without a file

execution/flow.mjs keeps the client's execution graphs in the same kind of
store; a graph names no file, so a read without one answers by key alone,
and two keys with one graph still hold one copy.
================
*/
test("an entry read without a file answers by key, stored once", ( t ) => {
	const store = scratchStore( t );
	const graph = { functions: [], calls: [] };
	writeStored( store, "tree-a", graph );
	writeStored( store, "tree-b", graph );
	assert.deepEqual( readStored( store, "tree-a" ), graph );
	assert.deepEqual( readStored( store, "tree-b" ), graph );
	assert.equal( readStored( store, "tree-c" ), null );
	assert.equal( fs.readdirSync( path.join( store, "facts" ) ).length, 1 );
});

/*
================
the store evicts the least recently used entries past its byte budget

Five keys with distinct facts, used one to five hours ago, and a budget
of three facts files: this run's own key (the oldest) stays, the two least
recently used of the rest go with their facts, and the store ends at or
under the budget. Only the age rule ran before the cap, so a week of
edits reached 14.8 GB.
================
*/
test("the store evicts the least recently used entries past its byte budget", ( t ) => {
	const store = scratchStore( t );
	for ( let hours = 1; hours <= 5; hours++ ) {
		writeStored( store, `k${hours}`, { file: `src/f${hours}.ts`, pad: "x".repeat( 100 ) } );
		age( store, hours * HOUR_MS, `k${hours}` );
	}
	const factsBytes = fs.statSync(
		path.join( store, "facts", fs.readdirSync( path.join( store, "facts" ) )[0] )
	).size;
	pruneStore( store, new Set( [ "k5" ] ), 3 * factsBytes );
	assert.deepEqual( storedKeys( store ), [ "k1", "k2", "k5" ] );
	assert.equal( fs.readdirSync( path.join( store, "facts" ) ).length, 3 );
	assert.equal( readStored( store, "k5", "src/f5.ts" ).file, "src/f5.ts" );
});

/*
================
idle keys leave the store, and facts with them unless shared

A key no run has used for longer than the shared cache retention
(cacheRetention.mjs, 14 days) goes, with facts no other key names; facts
another live key shares stay.
================
*/
test("idle keys leave the store, and facts with them unless shared", ( t ) => {
	const store = scratchStore( t );
	const shared = { file: "src/s.ts", pad: "shared" };
	writeStored( store, "idle-alone", { file: "src/i.ts", pad: "idle" } );
	writeStored( store, "idle-shared", shared );
	writeStored( store, "recent", shared );
	age( store, PAST_RETENTION_MS, "idle-" );
	pruneStore( store, new Set() );
	assert.deepEqual( storedKeys( store ), [ "recent" ] );
	assert.deepEqual( readStored( store, "recent", "src/s.ts" ), shared );
	assert.equal( fs.readdirSync( path.join( store, "facts" ) ).length, 1 );
});

/*
================
unknown root entries and idle temporary files leave the store

A store from before version 4 kept flat <key>.json files at its root. No
reader reads the root (readStored reads keys/ and facts/), so an unknown
root entry is dead on arrival and goes at once, fresh or not; an older
checkout sharing the store sees a cache miss, never wrong facts. A
writer's temporary file is different: a fresh one may be a write in
flight or a running extraction's request, so temporary files go only
once idle past the retention, like an unused key (#5067).
================
*/
test("unknown root entries and idle temporary files leave the store", ( t ) => {
	const store = scratchStore( t );
	const facts = { file: "src/a.ts", pad: "live" };
	writeStored( store, "live", facts );
	const strays = [ "flat-key.json", "keys/live.123.abc.tmp", "facts/0123.json.456.def.tmp", "old-dir" ];
	fs.mkdirSync( path.join( store, "old-dir" ) );
	for ( const name of strays.filter( name => name !== "old-dir" ) ) fs.writeFileSync( path.join( store, name ), "x" );
	fs.writeFileSync( path.join( store, "fresh.json" ), "x" );
	fs.writeFileSync( path.join( store, "keys", "live.789.tmp" ), "x" );
	const when = new Date( Date.now() - PAST_RETENTION_MS );
	for ( const name of strays ) fs.utimesSync( path.join( store, name ), when, when );
	pruneStore( store, new Set( [ "live" ] ) );
	assert.deepEqual( fs.readdirSync( store ).sort(), [ "facts", "keys" ] );
	assert.deepEqual( fs.readdirSync( path.join( store, "keys" ) ).sort(), [ "live", "live.789.tmp" ] );
	assert.deepEqual( readStored( store, "live", "src/a.ts" ), facts );
	assert.equal( fs.readdirSync( path.join( store, "facts" ) ).length, 1 );
});

/*
================
kept temporary files count against the byte budget

A temporary file that stays (a write in flight) still occupies the
store, so the budget counts it: here the two facts alone fit the budget,
the facts plus the temporary do not, and the least recently used key
goes (#5067).
================
*/
test("kept temporary files count against the byte budget", ( t ) => {
	const store = scratchStore( t );
	writeStored( store, "used", { file: "src/u.ts", pad: "x".repeat( 100 ) } );
	writeStored( store, "extra", { file: "src/e.ts", pad: "x".repeat( 100 ) } );
	age( store, HOUR_MS, "extra" );
	const factsBytes = fs.readdirSync( path.join( store, "facts" ) )
		.reduce( ( sum, name ) => sum + fs.statSync( path.join( store, "facts", name ) ).size, 0 );
	const stray = path.join( store, "request-1.tmp" );
	fs.writeFileSync( stray, "x".repeat( 50 ) );
	pruneStore( store, new Set( [ "used" ] ), factsBytes + 49 );
	assert.deepEqual( storedKeys( store ), [ "used" ] );
	assert.equal( fs.readdirSync( path.join( store, "facts" ) ).length, 1 );
	assert.ok( fs.existsSync( stray ), "the fresh temporary itself stays" );
});
