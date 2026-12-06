/*
===========================================================================

wasteReport.test.mjs - a rerun that writes the same bytes names its price

The waste report (scripts/build/graph/wasteReport.mjs, #5568): a graph
action or a lane that runs again and writes byte-identical output is
reported with its seconds and the key part that moved - an input file, a
code file, the params, a read. A first run, and a rerun whose bytes
differ, stay silent.

Temp trees stand in for the build (no game data). The suite opens its
publications in a temp generated root set before the ledger module
loads, so a run leaves no marker in a real tree.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// The ledger resolves the generated root when its module loads, so the
// test points it at a temp folder before importing the build modules:
// a run writes its dirty marker there, never into a real tree (#5451).
const generatedRoot = await mkdtemp( path.join( os.tmpdir(), "sro-waste-report-generated-" ) );
process.env.SRO_GENERATED_ROOT = generatedRoot;
const { openFileHashCache } = await import( "../../build/shared/fileHashCache.mjs" );
const { runGraph } = await import( "../../build/graph/graph.mjs" );
const { openStore } = await import( "../../build/graph/store.mjs" );
const { collectGraphWaste, formatWasteLines, movedActionParts } = await import(
	"../../build/graph/wasteReport.mjs"
);
const { createLaneMemo } = await import( "../../build/shared/laneMemo.mjs" );
const { abandonPublication, beginPublication, claimPublicPaths } = await import(
	"../../build/shared/publicationLedger.mjs"
);

test.after( () => rm( generatedRoot, { recursive: true, force: true } ) );

const OUTPUT = "/assets/waste-report-test/out.json";

/*
================
graphFixture

A temp tree with src/ (inputs), out/ (outputs), store/ and a hash cache;
code hashes come from a map the test edits.
================
*/
async function graphFixture( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-waste-report-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const code = new Map( [ [ path.resolve( root, "tool.mjs" ), "code-1" ] ] );
	const open = async () =>
		openStore( {
			root: path.join( root, "store" ),
			hashCache: await openFileHashCache( path.join( root, "hash-cache.json" ) ),
			codeHashOf: async entry => code.get( entry )
		} );
	await writeFile( path.join( root, "a.txt" ), "alpha" );
	return { root, code, open, src: root, out: path.join( root, "out" ) };
}

/*
================
upper

An action that writes its input upper-cased; runs counts its runs.
================
*/
function upper( f, runs, overrides = {} ) {
	return {
		name: "upper",
		inputRoot: f.src,
		inputs: [ "a.txt" ],
		outputRoot: f.out,
		outputs: [ "A.txt" ],
		code: [ path.join( f.root, "tool.mjs" ) ],
		run: async ( { outputRoot } ) => {
			runs.push( "upper" );
			const text = await readFile( path.join( f.src, "a.txt" ), "utf8" );
			await writeFile( path.join( outputRoot, "A.txt" ), text.toUpperCase() );
		},
		...overrides
	};
}

async function build( f, specs ) {
	const store = await f.open();
	try {
		return await runGraph( specs, { store, jobs: 4, env: {} } );
	} finally {
		await store.shutdown();
	}
}

test("a graph rerun that writes the same bytes names the part that moved", async t => {
	const f = await graphFixture( t );
	const storeRoot = path.join( f.root, "store" );
	const runs = [];
	await build( f, [ upper( f, runs ) ] );
	assert.deepEqual( await collectGraphWaste( storeRoot, 0 ), [], "a first run replaces nothing" );

	// The input's bytes move, its upper-case does not: the rerun is waste
	// and the row names the input.
	await writeFile( path.join( f.root, "a.txt" ), "Alpha" );
	const inputSince = Date.now();
	await build( f, [ upper( f, runs ) ] );
	const inputRows = await collectGraphWaste( storeRoot, inputSince );
	assert.equal( inputRows.length, 1 );
	assert.equal( inputRows[0].step, "upper" );
	assert.deepEqual( inputRows[0].moved, [ "input a.txt" ] );
	assert.ok( inputRows[0].seconds >= 0 );

	// The output's bytes move too: no waste, no row.
	await writeFile( path.join( f.root, "a.txt" ), "beta" );
	const bytesSince = Date.now();
	await build( f, [ upper( f, runs ) ] );
	assert.deepEqual( await collectGraphWaste( storeRoot, bytesSince ), [] );

	// The code moves and the bytes do not: the row names the code file.
	f.code.set( path.join( f.root, "tool.mjs" ), "code-2" );
	const codeSince = Date.now();
	await build( f, [ upper( f, runs ) ] );
	const codeRows = await collectGraphWaste( storeRoot, codeSince );
	assert.equal( codeRows.length, 1 );
	assert.match( codeRows[0].moved.join( ", " ), /code file .*tool\.mjs/ );

	// The params move and the bytes do not: the row names the params.
	const paramsSince = Date.now();
	await build( f, [ upper( f, runs, { params: { tier: 2 } } ) ] );
	const paramRows = await collectGraphWaste( storeRoot, paramsSince );
	assert.equal( paramRows.length, 1 );
	assert.deepEqual( paramRows[0].moved, [ "params" ] );
});

test("moved parts name inputs, code files, the toolchain, params and reads", () => {
	const before = {
		parts: {
			inputs: [ [ "a.txt", "1" ] ],
			code: [ [ "/x/tool.mjs", "c1" ] ],
			codeFiles: [ [ "scripts/tool.mjs", "f1" ] ],
			params: null,
			toolchain: null
		},
		discovered: [ [ "game", "data/a.txt", "d1" ] ]
	};
	const after = {
		parts: {
			inputs: [ [ "a.txt", "2" ] ],
			code: [ [ "/x/tool.mjs", "c2" ] ],
			codeFiles: [ [ "scripts/tool.mjs", "f2" ] ],
			params: { tier: 2 },
			toolchain: "t2"
		},
		discovered: [ [ "game", "data/a.txt", "d2" ] ]
	};
	assert.deepEqual( movedActionParts( before, after ), [
		"input a.txt",
		"code file scripts/tool.mjs",
		"python toolchain",
		"params",
		"read game/data/a.txt"
	] );
	assert.deepEqual( movedActionParts( { parts: null, discovered: null }, after ), [] );
	assert.deepEqual( movedActionParts( before, before ), [] );
});

test("the report lines total the wasted seconds", () => {
	assert.deepEqual( formatWasteLines( [] ), [ "Wasted reruns: none (0.0s)" ] );
	const lines = formatWasteLines( [
		{ step: "variant-import", seconds: 23.04, moved: [ "code file scripts/build/release_data.py" ] },
		{ step: "lane npc", seconds: 1.5, moved: [ "read data/npc.txt" ] }
	] );
	assert.match( lines[0], /24\.5s total/ );
	assert.match( lines[1], /variant-import: 23\.0s - moved: code file scripts\/build\/release_data\.py/ );
	assert.match( lines[2], /lane npc: 1\.5s - moved: read data\/npc\.txt/ );
});

/*
================
laneFixture

A temp public root holding the lane's one output, a code module and a
memo root, with a publication open over them.
================
*/
async function laneFixture( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-waste-report-lane-" ) );
	const publicRoot = path.join( root, "public" ), memoRoot = path.join( root, "memo" );
	const output = path.join( publicRoot, OUTPUT.slice( 1 ) );
	const module = path.join( root, "step.mjs" );
	await mkdir( path.dirname( output ), { recursive: true } );
	await writeFile( output, "{}" );
	await writeFile( module, "export const step = 1;\n" );
	const memo = () =>
		createLaneMemo( {
			upstream: { data: { extracted: "a" }, startup: "s" },
			publicRoot,
			memoRoot,
			log: () => {}
		} );
	beginPublication( "waste-report-test", { complete: false } );
	t.after( async () => {
		abandonPublication();
		await rm( root, { recursive: true, force: true } );
	} );
	return { memo, module, output, memoRoot };
}

/*
================
seedsOf

A lane's code as its memo keys it: the one export of a fixture module.
================
*/
function seedsOf( module ) {
	return [ { file: module, names: [ path.basename( module, ".mjs" ) ] } ];
}

/*
================
produce

A lane run that claims its output and returns a plain result.
================
*/
function produce( counter ) {
	return async () => {
		counter.runs++;
		claimPublicPaths( [ OUTPUT ] );
		return { count: 3 };
	};
}

test("a lane that runs again over the same bytes reports the code file that moved", async t => {
	const { memo, module, output } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produce( counter ) );
	await first.commit();
	assert.deepEqual( first.wasted, [] );

	await writeFile( module, "export const step = 2;\n" );
	const second = memo();
	await second.lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2 );
	assert.equal( second.wasted.length, 1 );
	assert.equal( second.wasted[0].step, "lane lane" );
	assert.ok( second.wasted[0].seconds >= 0 );
	assert.match( second.wasted[0].moved.join( ", " ), /code file .*step\.mjs/ );
	await second.commit();

	// The code moves again, but the lane's bytes move with it: no row.
	await writeFile( module, "export const step = 3;\n" );
	await writeFile( output, '{"changed":true}' );
	const third = memo();
	await third.lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 3 );
	assert.deepEqual( third.wasted, [] );
});

test("a lane record from before code files names none of them on its first rerun", async t => {
	const { memo, module, memoRoot } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produce( counter ) );
	await first.commit();

	// The record as a build from before codeFiles wrote it: digests of
	// the outputs and result, but no file digests for the code.
	const recordFile = path.join( memoRoot, "lane.json" );
	const record = JSON.parse( await readFile( recordFile, "utf8" ) );
	delete record.parts.codeFiles;
	await writeFile( recordFile, JSON.stringify( record ) );

	await writeFile( module, "export const step = 2;\n" );
	const second = memo();
	await second.lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2 );
	assert.deepEqual( second.wasted, [], "no file can be named, so no row overstates the move" );
});
