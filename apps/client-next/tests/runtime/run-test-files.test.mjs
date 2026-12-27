/*
===========================================================================

run-test-files.test.mjs - a test file that never ends is stopped, and the
files after it still run (tools/lib/run-test-files.mjs)

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTestFiles } from "../../tools/lib/run-test-files.mjs";

// Past the start of a Node process on a busy runner; the endless file takes
// all of it.
const LIMIT_MS = 4000;
const PASSES = `import { test } from "node:test"; test( "passes", () => {} );`;

test("an endless file is stopped, a failing one named, and the rest still run", async t => {
	const folder = fs.mkdtempSync( path.join( os.tmpdir(), "run-test-files-" ) );
	t.after( () => fs.rmSync( folder, { recursive: true, force: true } ) );
	const file = ( name, source ) => {
		const at = path.join( folder, name );
		fs.writeFileSync( at, source );
		return at;
	};
	const ran = path.join( folder, "ran" );
	const failed = await runTestFiles( [
		file( "endless.mjs", PASSES + " setInterval( () => {}, 1000 );" ),
		file( "fails.mjs", `import { test } from "node:test"; test( "fails", () => { throw Error( "no" ); } );` ),
		file( "last.mjs", PASSES + ` import fs from "node:fs"; fs.writeFileSync( ${JSON.stringify( ran )}, "" );` )
	], LIMIT_MS );
	assert.deepEqual( failed.map( row => row.name ), [ "endless.mjs", "fails.mjs" ] );
	assert.match( failed[0].reason, /^stopped after 4 s/ );
	assert.equal( failed[1].reason, "exit code 1" );
	assert.ok( fs.existsSync( ran ), "the file after them ran" );
});
