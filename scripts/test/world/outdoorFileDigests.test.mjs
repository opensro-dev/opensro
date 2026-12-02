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
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	openOutdoorFileDigests,
	outdoorFileDigest,
	saveOutdoorFileDigests
} from "../../build/world/outdoorFileDigests.mjs";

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
