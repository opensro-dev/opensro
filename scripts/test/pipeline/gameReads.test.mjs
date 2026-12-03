/*
===========================================================================

gameReads.test.mjs - a step is keyed by the game entries it read

A read through the game tree is recorded as a game read (reads.mjs
GAME_READ) under its canonical name, never as the archive file around
it. The action store and the lane memo's read digests (readDigests.mjs)
then reuse the step while every entry it read gives the same bytes, and
rerun it when an overlay changes one.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHash } from "node:crypto";

import { runGraph } from "../../build/graph/graph.mjs";
import { readDigest } from "../../build/graph/readDigests.mjs";
import { GAME_READ, LISTED, replayReads, trackReads } from "../../build/graph/reads.mjs";
import { openStore } from "../../build/graph/store.mjs";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";
import { buildGameTree, createGameTree, useBuildGameTree } from "../../lib/gameTree.mjs";
import { sampleArchive } from "./pk2Fixture.mjs";

const MISSING = "missing";

/*
================
fixture

A temp root holding sampleArchive() as Media.pk2, an overlay folder, a
store and a hash cache. use( overlay ) makes the build read the archive,
under the overlay when asked.
================
*/
function fixture( t ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "sro-game-reads-" ) );
	writeFileSync( path.join( root, "Media.pk2" ), sampleArchive() );
	const overlay = path.join( root, "overlay" );
	mkdirSync( path.join( overlay, "Media", "nested" ), { recursive: true } );
	const trees = [];
	const previous = useBuildGameTree( null );
	const use = ( withOverlay = false ) => {
		const tree = createGameTree( { archiveRoot: root, overlays: withOverlay ? [ overlay ] : [] } );
		trees.push( tree );
		useBuildGameTree( tree );
		return tree;
	};
	t.after( () => {
		useBuildGameTree( previous );
		trees.forEach( tree => tree.close() );
		rmSync( root, { recursive: true, force: true } );
	} );
	const open = async () =>
		openStore( {
			root: path.join( root, "store" ),
			hashCache: await openFileHashCache( path.join( root, "hash-cache.json" ) ),
			codeHashOf: async () => "code-1"
		} );
	return { root, overlay, out: path.join( root, "out" ), use, open };
}

/*
================
readerAction

A step that reads one game file through the build's tree and writes it
out; it names no discover roots.
================
*/
function readerAction( f, runs ) {
	return {
		name: "reader",
		outputRoot: f.out,
		outputs: [ "deep.out" ],
		code: [ path.join( f.root, "tool.mjs" ) ],
		run: async ( { outputRoot } ) => {
			runs.push( "reader" );
			const bytes = buildGameTree().read( "MEDIA/Nested/Deep.bin" );
			await mkdir( outputRoot, { recursive: true } );
			await writeFile( path.join( outputRoot, "deep.out" ), bytes );
		}
	};
}

/*
================
build
================
*/
async function build( f, runs ) {
	const store = await f.open();
	try {
		await runGraph( [ readerAction( f, runs ) ], { store, jobs: 1, env: {} } );
	} finally {
		await store.shutdown();
	}
}

/*
================
sha256
================
*/
function sha256( text ) {
	return createHash( "sha256" ).update( text ).digest( "hex" );
}

test("a read through the tree is a game read, not a read of the archive", async t => {
	const f = fixture( t );
	const tree = f.use();
	const { reads } = await trackReads( () => {
		tree.read( "Media/Readme.TXT" );
		tree.exists( "media/gone.txt" );
		tree.files( "Media/NESTED" );
	}, { complete: true } );
	assert.deepEqual( [ ...reads ].sort(), [
		`${GAME_READ}Media/gone.txt`,
		`${GAME_READ}Media/readme.txt`,
		`${GAME_READ}${LISTED}Media/nested`
	] );
});

test("a game read's digest is the bytes its layer gives, or missing", async t => {
	const f = fixture( t );
	f.use();
	assert.equal( await readDigest( `${GAME_READ}Media/readme.txt`, null ), sha256( "hello" ) );
	assert.equal( await readDigest( `${GAME_READ}Media/gone.txt`, null ), MISSING );
	writeFileSync( path.join( f.overlay, "Media", "Readme.txt" ), "laid over" );
	f.use( true );
	assert.equal( await readDigest( `${GAME_READ}Media/readme.txt`, null ), sha256( "laid over" ) );
});

test("a step is reused while its game entries hold, and reruns when an overlay changes one", async t => {
	const f = fixture( t );
	const runs = [];
	f.use();
	await build( f, runs );
	await build( f, runs );
	assert.deepEqual( runs, [ "reader" ], "the entry it read is unchanged" );
	writeFileSync( path.join( f.overlay, "Media", "nested", "deep.bin" ), "changed" );
	f.use( true );
	await build( f, runs );
	assert.deepEqual( runs, [ "reader", "reader" ] );
});

test("a replayed read keeps its kind: a game read is not resolved as a file", async t => {
	const f = fixture( t );
	f.use();
	const { reads: shared } = await trackReads( () => {
		buildGameTree().read( "Media/readme.txt" );
		buildGameTree().files( "Media/nested" );
	}, { complete: true } );
	const { reads: replayed } = await trackReads( () => replayReads( shared ), { complete: true } );
	assert.deepEqual( [ ...replayed ].sort(), [ ...shared ].sort() );
});
