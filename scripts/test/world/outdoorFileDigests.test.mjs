/*
===========================================================================

outdoorFileDigests.test.mjs - the outdoor proof reads a file only when it moved

Temp files only (no game data). Same-size bytes written back under the
old mtime stand in for "nothing moved": while the build's cache is open
the digest is the recorded one, so the file was not read; a new mtime is
read and hashed; with no cache open every digest reads the bytes.

===========================================================================
*/
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildGameTree } from "../../lib/gameTree.mjs";
import {
	openOutdoorFileDigests,
	outdoorFileDigest,
	saveOutdoorFileDigests
} from "../../build/world/outdoorFileDigests.mjs";
import { contentDigestOfFileSet } from "../../build/world/outdoorSharedStores.mjs";
import { withGameTree } from "./gameFiles.mjs";

const sha = text => createHash( "sha256" ).update( text ).digest( "hex" );

// A whole second, which every file system stores exactly.
const PINNED_MTIME = new Date( Date.UTC( 2026, 0, 1 ) );

async function writePinned( file, text ) {
	await writeFile( file, text );
	await utimes( file, PINNED_MTIME, PINNED_MTIME );
}

test("an unmoved file is not read again; a moved one is; no cache reads every time", async t => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-digests-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const file = path.join( root, "region.bin" );
	const cachePath = path.join( root, "outdoor-file-digests.json" );
	await writePinned( file, "aaaa" );

	await openOutdoorFileDigests( cachePath );
	assert.equal( await outdoorFileDigest( file ), sha( "aaaa" ) );
	await writePinned( file, "bbbb" );
	assert.equal( await outdoorFileDigest( file ), sha( "aaaa" ), "same size and mtime: the recorded digest" );
	const later = new Date( Date.now() + 60000 );
	await utimes( file, later, later );
	assert.equal( await outdoorFileDigest( file ), sha( "bbbb" ), "a new mtime is read" );
	await saveOutdoorFileDigests();
	assert.match( await readFile( cachePath, "utf8" ), /region\.bin/ );

	await writePinned( file, "cccc" );
	assert.equal( await outdoorFileDigest( file ), sha( "cccc" ), "no cache open: the bytes" );
	await assert.rejects( outdoorFileDigest( path.join( root, "gone.bin" ) ), { code: "ENOENT" } );
});

// The shared stores' input digest names game files by their game path. A
// pass that changed nothing must not read them again either: the shared
// object store has some 22,000 (#625).
test("a shared store's unmoved game read is not read again; a moved one is", async t => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-digests-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	await withGameTree( { "Data/res/object.bsr": "aaaa" }, async () => {
		const file = buildGameTree().laidFile( "Data/res/object.bsr" );
		const reads = [ "game:Data/res/object.bsr" ];
		await writePinned( file, "aaaa" );
		await openOutdoorFileDigests( path.join( root, "outdoor-file-digests.json" ) );
		try {
			const first = await contentDigestOfFileSet( reads );
			await writePinned( file, "bbbb" );
			assert.equal( await contentDigestOfFileSet( reads ), first, "same size and mtime: the recorded digest" );
			const later = new Date( Date.now() + 60000 );
			await utimes( file, later, later );
			assert.notEqual( await contentDigestOfFileSet( reads ), first, "a new mtime is read" );
		} finally {
			await saveOutdoorFileDigests();
		}
	} );
});

// A read of one of this repository's own files (a tool script a step
// ran) keys by its repository path, so the checkout a build ran from -
// a release tree one day, a dev tree the next - is not part of the
// dependency's identity (#5569).
test("a tool script read from another checkout keys by its repository path", async t => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-checkouts-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	// A tail every checkout of this repository really holds: the bridge
	// keys another checkout's absolute path only for such a file.
	const script = path.join( "scripts", "build", "native_texture_mips.py" );
	const fromRelease = path.join( root, "rel-aaaa", script );
	const fromDev = path.join( root, "opensro", script );
	await mkdir( path.dirname( fromRelease ), { recursive: true } );
	await mkdir( path.dirname( fromDev ), { recursive: true } );
	// The bytes at each checkout differ on purpose: the digest reads
	// this checkout's file under the shared key, never the path the
	// record was written against.
	await writeFile( fromRelease, "release tool bytes" );
	await writeFile( fromDev, "dev tool bytes" );
	assert.equal(
		await contentDigestOfFileSet( [ fromRelease ] ),
		await contentDigestOfFileSet( [ fromDev ] ),
		"the same repository file keys the same from any checkout"
	);
	// A listing of a repository directory keys the same way.
	const tools = path.join( "apps", "client-next", "tools" );
	await mkdir( path.join( root, "rel-aaaa", tools ), { recursive: true } );
	await mkdir( path.join( root, "opensro", tools ), { recursive: true } );
	assert.equal(
		await contentDigestOfFileSet( [ `list:${path.join( root, "rel-aaaa", tools )}` ] ),
		await contentDigestOfFileSet( [ `list:${path.join( root, "opensro", tools )}` ] ),
		"the same repository directory lists the same from any checkout"
	);
	// A listing of a top-level repository directory keys by that one
	// segment; a same-named file never does.
	assert.equal(
		await contentDigestOfFileSet( [ `list:${path.join( root, "rel-aaaa", "scripts" )}` ] ),
		await contentDigestOfFileSet( [ `list:${path.join( root, "opensro", "scripts" )}` ] ),
		"a repository directory lists the same from any checkout"
	);
	// A tail that stands in no checkout of this repository keys
	// nothing: the entry keeps its absolute path and is refused.
	const unknown = path.join( root, "plain", "scripts", "build", "no_such_tool.py" );
	await mkdir( path.dirname( unknown ), { recursive: true } );
	await writeFile( unknown, "loose bytes" );
	await assert.rejects(
		contentDigestOfFileSet( [ unknown ] ),
		/outdoor file-set digest: key part refused - an absolute path/
	);
});

test("a file-set entry no tree names by a portable key is refused", async t => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-refusal-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const file = path.join( root, "loose.bin" );
	await writeFile( file, "bytes" );
	await assert.rejects(
		contentDigestOfFileSet( [ file ] ),
		/outdoor file-set digest: key part refused - an absolute path/
	);
});

// A read that arrived as the file a tree laid it as keys by the game
// entry it is laid from (#5204 lane D): the two spellings are one
// dependency, so a record written against either reuses.
test("a laid file digests as the game read of its entry", async t => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-digests-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	await withGameTree( { "Data/res/object.bsr": "laid bytes" }, async () => {
		const laid = buildGameTree().laidFile( "Data/res/object.bsr" );
		assert.equal(
			await contentDigestOfFileSet( [ laid ] ),
			await contentDigestOfFileSet( [ "game:Data/res/object.bsr" ] )
		);
	} );
});
