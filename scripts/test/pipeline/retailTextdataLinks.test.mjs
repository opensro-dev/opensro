/*
===========================================================================

retailTextdataLinks.test.mjs - a new laid textdata writes only the files
that changed

layTextdata stores each file's bytes once by sha256 and lays hard links
to them, so two layings that share a file share its bytes on disk; the
prune removes a stored object once no laid folder links it.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { layTextdata, pruneRetailTextdata, TEXTDATA_MAX_IDLE_MS } from "../../build/shared/textDataIo.mjs";

// Laid folder keys as retailTextdataDir names them (16 hex characters).
const FIRST = "1111111111111111";
const SECOND = "2222222222222222";
const SHARED = `${TEXTDATA_FOLDER}/shared.txt`;
const CHANGED = `${TEXTDATA_FOLDER}/changed.txt`;
// The store, the first laid folder and the second.
const LINKS_WHEN_SHARED = 3;

/*
================
stubTree

A game tree that reads the given bytes by game path.
================
*/
function stubTree( contents ) {
	return { read: gamePath => Buffer.from( contents[gamePath] ) };
}

/*
================
laidCache
================
*/
async function laidCache( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-retail-textdata-links-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const objects = path.join( root, "objects" );
	layTextdata(
		stubTree( { [SHARED]: "same", [CHANGED]: "first" } ),
		[ SHARED, CHANGED ],
		path.join( root, FIRST ),
		objects
	);
	layTextdata(
		stubTree( { [SHARED]: "same", [CHANGED]: "second" } ),
		[ SHARED, CHANGED ],
		path.join( root, SECOND ),
		objects
	);
	return root;
}

test("two layings share an unchanged file's bytes and keep their own changed file", async t => {
	const root = await laidCache( t );
	const shared = await stat( path.join( root, SECOND, "shared.txt" ) );
	assert.equal( shared.nlink, LINKS_WHEN_SHARED );
	assert.equal( await readFile( path.join( root, FIRST, "changed.txt" ), "utf8" ), "first" );
	assert.equal( await readFile( path.join( root, SECOND, "changed.txt" ), "utf8" ), "second" );
});

test("the prune removes the objects only an idle laid folder linked", async t => {
	const root = await laidCache( t );
	const now = Date.now() + 2 * TEXTDATA_MAX_IDLE_MS;
	const recent = new Date( now );
	await utimes( path.join( root, SECOND ), recent, recent );
	assert.deepEqual( await pruneRetailTextdata( { root, now } ), [ FIRST ] );
	const shared = await stat( path.join( root, SECOND, "shared.txt" ) );
	assert.equal( shared.nlink, LINKS_WHEN_SHARED - 1 );
	assert.equal( await readFile( path.join( root, SECOND, "changed.txt" ), "utf8" ), "second" );
	assert.equal( await readFile( path.join( root, SECOND, "shared.txt" ), "utf8" ), "same" );
});
