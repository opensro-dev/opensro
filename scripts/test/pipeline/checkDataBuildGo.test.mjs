/*
===========================================================================

checkDataBuildGo.test.mjs - the gate that keeps the release's data key honest

check_data_build_go.mjs lists every script that runs Go (opensro-ops #597):
the data key reads the server's Go code only through the exports it
hashes, so an unlisted Go runner must fail, and so must a row that runs
nothing. goRunners is exercised on a scratch repository.

===========================================================================
*/

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { goRunners, unlistedRunners } from "../../checks/check_data_build_go.mjs";

/*
================
scratchRepository

A git repository holding the given scripts/ files, removed after the test.
================
*/
function scratchRepository( t, files ) {
	const root = mkdtempSync( path.join( os.tmpdir(), "data-build-go-" ) );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	execFileSync( "git", [ "init", "-q", root ] );
	for ( const [name, text] of Object.entries( files ) ) {
		mkdirSync( path.dirname( path.join( root, name ) ), { recursive: true } );
		writeFileSync( path.join( root, name ), text );
	}
	execFileSync( "git", [ "-C", root, "add", "." ] );
	return root;
}

test("a script that spawns go is found, in JS and in Python, and a test is not", ( t ) => {
	const root = scratchRepository( t, {
		"scripts/build/a.mjs": 'spawnSync( "go", [ "run", "./cmd/tools/x" ] );\n',
		"scripts/build/b.py": 'subprocess.run(["go", "build", "./cmd/tools/y"])\n',
		"scripts/build/c.mjs": '// mentions go but runs node\nspawnSync( "node", [ "go.mjs" ] );\n',
		"scripts/test/d.mjs": 'spawnSync( "go", [ "test" ] );\n'
	} );
	assert.deepEqual( goRunners( root ).sort(), [ "scripts/build/a.mjs", "scripts/build/b.py" ] );
});

test("a spawn quoted in a comment runs nothing; the code beside it still counts", ( t ) => {
	const root = scratchRepository( t, {
		"scripts/checks/gate.mjs": '/*\nPython argv list (subprocess.run([ "go", ...))\n*/\nconst x = 1;\n',
		"scripts/build/line.mjs": '// spawnSync( "go", [ "run" ] );\nspawnSync( "node", [ "a.mjs" ] );\n',
		"scripts/build/note.py": '# subprocess.run(["go", "build"])\nprint("no go")\n',
		"scripts/build/real.mjs": '/* banner */\nspawnSync( "go", [ "run", "./cmd/tools/x" ] );\n'
	} );
	assert.deepEqual( goRunners( root ), [ "scripts/build/real.mjs" ] );
});

test("an unlisted runner and a stale row both fail; a listed runner passes", () => {
	const listed = new Map( [ [ "scripts/build/a.mjs", "data export" ], [ "scripts/build/gone.mjs", "old" ] ] );
	assert.deepEqual( unlistedRunners( [ "scripts/build/a.mjs", "scripts/build/new.mjs" ], listed ), [
		"scripts/build/new.mjs runs go but is not listed in check_data_build_go.mjs",
		"scripts/build/gone.mjs is listed but runs no go: drop its row"
	] );
	assert.deepEqual( unlistedRunners( [ "scripts/build/a.mjs" ], new Map( [ [ "scripts/build/a.mjs", "x" ] ] ) ), [] );
});

test("this checkout lists every script that runs go", () => {
	assert.deepEqual( unlistedRunners( goRunners() ), [] );
});
