/*
===========================================================================

actionStoreLinks.test.mjs - a linked action's output is the stored object

A linked action (action.link) shares one file between the store and the
tree. runGraph removes each declared output before a run, so a writer
that writes in place never writes through that link into the stored
object; and a hit replaces a target that is still a copy with the link,
so a tree laid down before the action linked stops holding two copies
(#5087).

===========================================================================
*/
import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";
import { runGraph } from "../../build/graph/graph.mjs";
import { objectPath, openStore } from "../../build/graph/store.mjs";

/*
================
fixture

A store and an action that writes its input upper-cased in place
(writeFileSync on the output path), asking for links.
================
*/
async function fixture( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-store-links-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	await writeFile( path.join( root, "a.txt" ), "alpha" );
	const store = await openStore( {
		root: path.join( root, "store" ),
		hashCache: await openFileHashCache( path.join( root, "hash-cache.json" ) ),
		codeHashOf: async () => "code-1"
	} );
	t.after( () => store.shutdown() );
	const action = {
		name: "upper",
		inputRoot: root,
		inputs: [ "a.txt" ],
		outputRoot: path.join( root, "out" ),
		outputs: [ "A.txt" ],
		code: [ path.join( root, "tool.mjs" ) ],
		link: true,
		run: async ( { outputRoot } ) => {
			const text = await readFile( path.join( root, "a.txt" ), "utf8" );
			writeFileSync( path.join( outputRoot, "A.txt" ), text.toUpperCase() );
		}
	};
	return { root, store, action, output: path.join( root, "out", "A.txt" ) };
}

/*
================
sameFile
================
*/
async function sameFile( one, other ) {
	const [a, b] = await Promise.all( [ stat( one, { bigint: true } ), stat( other, { bigint: true } ) ] );
	return a.dev === b.dev && a.ino === b.ino;
}

test("a linked output is one file with its stored object", async t => {
	const f = await fixture( t );
	await runGraph( [ f.action ], { store: f.store, jobs: 1, env: {} } );
	const object = objectPath(
		f.store,
		(await import( "node:crypto" )).createHash( "sha256" ).update( "ALPHA" ).digest( "hex" )
	);
	assert.ok( await sameFile( f.output, object ), "the tree's file is the store's object" );
});

test("a rerun that writes in place never writes through into the stored object", async t => {
	const f = await fixture( t );
	await runGraph( [ f.action ], { store: f.store, jobs: 1, env: {} } );
	const crypto = await import( "node:crypto" );
	const first = objectPath( f.store, crypto.createHash( "sha256" ).update( "ALPHA" ).digest( "hex" ) );
	await writeFile( path.join( f.root, "a.txt" ), "bravo" );

	await runGraph( [ f.action ], { store: f.store, jobs: 1, env: {} } );

	assert.equal( await readFile( first, "utf8" ), "ALPHA", "the first object keeps its bytes" );
	assert.equal( await readFile( f.output, "utf8" ), "BRAVO" );
});

test("a hit replaces a copied target with the link", async t => {
	const f = await fixture( t );
	await runGraph( [ f.action ], { store: f.store, jobs: 1, env: {} } );
	const object = objectPath(
		f.store,
		(await import( "node:crypto" )).createHash( "sha256" ).update( "ALPHA" ).digest( "hex" )
	);
	await rm( f.output );
	await copyFile( object, f.output );
	assert.equal( await sameFile( f.output, object ), false );

	const results = await runGraph( [ f.action ], { store: f.store, jobs: 1, env: {} } );

	assert.equal( results.upper.hit, true );
	assert.ok( await sameFile( f.output, object ), "the copy became the link" );
	assert.equal( await readFile( f.output, "utf8" ), "ALPHA" );
});

test("a miss whose bytes the store already holds leaves the output linked, not a copy", async t => {
	const f = await fixture( t );
	await runGraph( [ f.action ], { store: f.store, jobs: 1, env: {} } );
	const object = objectPath(
		f.store,
		(await import( "node:crypto" )).createHash( "sha256" ).update( "ALPHA" ).digest( "hex" )
	);
	const { mtimeMs } = await stat( object );

	// A new key (a parameter moved) that writes the same bytes: a rerun.
	const results = await runGraph( [ { ...f.action, params: { revision: 2 } } ], {
		store: f.store,
		jobs: 1,
		env: {}
	} );

	assert.equal( results.upper.hit, false );
	assert.ok( await sameFile( f.output, object ), "the rerun's file became the object" );
	assert.equal( (await stat( object )).mtimeMs, mtimeMs, "the object's mtime, the record's trust check, stays" );
});
