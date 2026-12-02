/*
===========================================================================

packBaselineFingerprint.test.mjs - the pack baseline counts by its bytes

Temp files stand in for the release's live manifest (no game data). The
road rewrites that file on every run, so the resource build's fingerprint
must see the same bytes under a new mtime as unchanged, and new bytes as a
change.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";
import { hashRoots, packBaselineRoot } from "../../build/shared/resourceBuildFingerprint.mjs";

test("a rewrite with the same bytes keeps the fingerprint; new bytes move it", async t => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-pack-baseline-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const baseline = path.join( root, "live-manifest.json" );
	const fingerprint = async () =>
		hashRoots( [ packBaselineRoot( baseline ) ], await openFileHashCache( path.join( root, "hashes.json" ) ) );
	await writeFile( baseline, '{"packs":[1]}' );
	const first = await fingerprint();
	await writeFile( baseline, '{"packs":[1]}' );
	const later = new Date( Date.now() + 60000 );
	await utimes( baseline, later, later );
	assert.equal( await fingerprint(), first, "the same bytes under a new mtime" );
	// A real write moves the mtime too; the hash cache keys on (size, mtime).
	await writeFile( baseline, '{"packs":[2]}' );
	const latest = new Date( Date.now() + 120000 );
	await utimes( baseline, latest, latest );
	assert.notEqual( await fingerprint(), first, "new bytes" );
});
