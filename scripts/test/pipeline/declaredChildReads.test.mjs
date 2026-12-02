/*
===========================================================================

declaredChildReads.test.mjs - a child process whose reads are declared

A complete read scope turns opaque when a step starts a child process,
since the child reads what the fs hooks cannot see, and its lane is then
keyed on the whole data root. A step that names what its child reads
runs under runDeclared: the named paths join the scope's reads and the
scope stays complete. A graph action declares its inputs and code, so a
lane whose action started a converter stays read-keyed (#5204 item 11).

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runGraph } from "../../build/graph/graph.mjs";
import { LISTED, runDeclared, trackReads } from "../../build/graph/reads.mjs";
import { keyOf, openStore } from "../../build/graph/store.mjs";
import { defineAction } from "../../build/graph/action.mjs";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";

/*
================
startChild

Starts a child process that reads nothing the scope could see.
================
*/
function startChild() {
	spawnSync( process.execPath, [ "-e", "" ] );
}

/*
================
tempRoot
================
*/
async function tempRoot( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-declared-reads-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return root;
}

test("a declared child leaves the scope complete and its declared paths are reads", async ( t ) => {
	const root = await tempRoot( t );
	const input = path.join( root, "input.png" );
	const { reads, opaque } = await trackReads(
		() => runDeclared( startChild, { reads: [ input ], listings: [ root ] } ),
		{ complete: true }
	);
	assert.equal( opaque, undefined );
	assert.ok( reads.has( input ) );
	assert.ok( reads.has( LISTED + root ) );
});

test("an undeclared child, or one whose step cannot vouch for it, still makes the scope opaque", async () => {
	const undeclared = await trackReads( async () => startChild(), { complete: true } );
	assert.match( undeclared.opaque ?? "", /child process/ );
	const passed = await trackReads( () => runDeclared( startChild, { contain: false } ), { complete: true } );
	assert.match( passed.opaque ?? "", /child process/ );
});

test("a graph action that starts a child keeps its lane read-keyed on the action's inputs and code", async ( t ) => {
	const root = await tempRoot( t );
	const tool = path.join( root, "tool.mjs" );
	await writeFile( path.join( root, "a.txt" ), "alpha" );
	const store = await openStore( {
		root: path.join( root, "store" ),
		hashCache: await openFileHashCache( path.join( root, "hash-cache.json" ) ),
		codeHashOf: async () => "code-1"
	} );
	const action = {
		name: "convert",
		inputRoot: root,
		inputs: [ "a.txt" ],
		outputRoot: path.join( root, "out" ),
		outputs: [ "A.txt" ],
		code: [ tool ],
		run: async ( { outputRoot } ) => {
			startChild();
			const text = await readFile( path.join( root, "a.txt" ), "utf8" );
			await writeFile( path.join( outputRoot, "A.txt" ), text.toUpperCase() );
		}
	};
	try {
		const { reads, opaque } = await trackReads( () => runGraph( [ action ], { store, jobs: 1, env: {} } ), {
			complete: true
		} );
		assert.equal( opaque, undefined, "the action's declaration accounts for its child" );
		assert.ok( reads.has( path.join( root, "a.txt" ) ), "the action's input is a read of the lane" );
		assert.ok( reads.has( tool ), "the action's code is a read of the lane" );
	} finally {
		await store.shutdown();
	}
});

test("the installed Python toolchain moves the key of an action whose code runs Python, and only that", async ( t ) => {
	const root = await tempRoot( t );
	await writeFile( path.join( root, "a.txt" ), "alpha" );
	let toolchain = "python 3.13.0 Pillow==13.0.0";
	const keyUnder = async ( closure ) => {
		const store = await openStore( {
			root: path.join( root, "store" ),
			hashCache: await openFileHashCache( path.join( root, "hash-cache.json" ) ),
			codeHashOf: async () => "code-1",
			codeFilesOf: async () => closure,
			toolchainOf: async () => toolchain
		} );
		const action = {
			name: "convert",
			inputRoot: root,
			inputs: [ "a.txt" ],
			code: [ closure[0] ],
			env: [],
			outputs: [ "A.txt" ]
		};
		try {
			return await keyOf( store, defineAction( { ...action, outputRoot: root, run: async () => {} } ), {} );
		} finally {
			await store.shutdown();
		}
	};
	const python = [ path.join( root, "tool.mjs" ), path.join( root, "convert.py" ) ];
	const plain = [ path.join( root, "tool.mjs" ) ];
	const before = { python: await keyUnder( python ), plain: await keyUnder( plain ) };
	toolchain = "python 3.13.0 Pillow==13.1.0";
	assert.notEqual( await keyUnder( python ), before.python, "a Pillow upgrade reruns the Python action" );
	assert.equal( await keyUnder( plain ), before.plain, "an action with no Python keeps its key" );
});
