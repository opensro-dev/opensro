/*
===========================================================================

test-cache-files.test.mjs - the client test cache's retention

A key unused for two weeks goes, and so does the temporary a killed run
left between its write and its rename; a live record and a fresh
temporary stay.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pruneRecordFiles } from "../../tools/lib/test-cache-files.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC( 2026, 11, 2 );

/*
================
writeAged
================
*/
function writeAged( dir, name, days ) {
	const file = path.join( dir, name );
	fs.writeFileSync( file, "{}" );
	const time = new Date( NOW - days * DAY_MS );
	fs.utimesSync( file, time, time );
}

test("the prune drops idle keys and orphaned temporaries, never live files", () => {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), "test-cache-files-" ) );
	try {
		writeAged( dir, "index-0000000000000001.json", 1 );
		writeAged( dir, "index-0000000000000002.json", 20 );
		writeAged( dir, "index-0000000000000003.json.22968", 5 );
		writeAged( dir, "index-0000000000000004.json.31000", 0 );
		writeAged( dir, "notes.txt", 90 );
		pruneRecordFiles( dir, NOW, { SRO_TEST_CACHE_DIR: dir } );
		assert.deepEqual( fs.readdirSync( dir ).sort(), [
			"index-0000000000000001.json",
			"index-0000000000000004.json.31000",
			"notes.txt"
		] );
	} finally {
		fs.rmSync( dir, { recursive: true, force: true } );
	}
});
