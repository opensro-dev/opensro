/*
===========================================================================

stateLayout.test.mjs - every .state entry in one of five role folders

The table names each entry once; statePath places it, keeps an unmoved
entry at its old flat place, and refuses a name the table does not list;
migrate moves the flat entries and leaves an entry already placed alone;
the gate refuses a .state path built by hand.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findStatePaths } from "../../checks/check_generated_root.mjs";
import { migrateStateRoot, STATE_ENTRIES, STATE_ROLES, statePath } from "../../lib/stateLayout.mjs";

const MAX_ROLE_FOLDERS = 5;

/*
================
scratchState
================
*/
function scratchState( t ) {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), "state-layout-" ) );
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) );
	return root;
}

test("the table has at most five role folders and every entry names one of them", () => {
	assert.ok( STATE_ROLES.length <= MAX_ROLE_FOLDERS, STATE_ROLES.join( ", " ) );
	for ( const [name, role] of Object.entries( STATE_ENTRIES ) ) {
		assert.ok( STATE_ROLES.includes( role ), `${name} -> ${role}` );
	}
});

test("an entry lands in its role folder; the locks entry is the role folder itself", t => {
	const root = scratchState( t );
	assert.equal( statePath( root, "lane-memo", "a.json" ), path.join( root, "cache", "lane-memo", "a.json" ) );
	assert.equal( statePath( root, "revtool" ), path.join( root, "re", "revtool" ) );
	assert.equal( statePath( root, "locks", "x.lock" ), path.join( root, "locks", "x.lock" ) );
});

test("the server exports key records land in their one cache folder", t => {
	// npcModelRoster.mjs cachedServerExportsKey keeps one record per server
	// root; a name built from the root's hash was refused at the end of every
	// asset build, after the packs were written.
	const root = scratchState( t );
	assert.equal(
		statePath( root, "server-exports-key", "62cdd6e99011.json" ),
		path.join( root, "cache", "server-exports-key", "62cdd6e99011.json" )
	);
});

test("an unlisted name is refused with the fix", t => {
	assert.throws( () => statePath( scratchState( t ), "brand-new-cache" ), /state-layout\.json/ );
});

test("an unmoved entry is used at its flat place until migrate moves it", t => {
	const root = scratchState( t );
	fs.mkdirSync( path.join( root, "revtool" ) );
	fs.writeFileSync( path.join( root, "revtool", "revtool.db" ), "labels" );
	assert.equal( statePath( root, "revtool", "revtool.db" ), path.join( root, "revtool", "revtool.db" ) );

	assert.deepEqual( migrateStateRoot( root ), [ "revtool" ] );
	assert.equal( fs.readFileSync( statePath( root, "revtool", "revtool.db" ), "utf8" ), "labels" );
	assert.equal( statePath( root, "revtool" ), path.join( root, "re", "revtool" ) );
	assert.equal( fs.existsSync( path.join( root, "revtool" ) ), false );
});

test("migrate leaves a flat copy alone when the placed entry already exists, and skips unlisted names", t => {
	const root = scratchState( t );
	fs.mkdirSync( path.join( root, "cache", "lane-memo" ), { recursive: true } );
	fs.mkdirSync( path.join( root, "lane-memo" ) );
	fs.mkdirSync( path.join( root, "someone-elses" ) );
	assert.deepEqual( migrateStateRoot( root ), [] );
	assert.equal( statePath( root, "lane-memo" ), path.join( root, "cache", "lane-memo" ) );
	assert.ok( fs.existsSync( path.join( root, "someone-elses" ) ) );
});

test("the gate refuses a .state path built by hand and ignores prose and the server tree", () => {
	for (
		const line of [
			'const MEMO_ROOT = path.join( rebuildRoot, ".state", "lane-memo" );',
			'default=REPO_ROOT / ".state" / "pets" / "extracted"',
			'await mkdir( "../../.state/water", { recursive: true } );'
		]
	) assert.equal( findStatePaths( line ).length, 1, line );
	for (
		const line of [
			"// kept under .state/check-stamps",
			'const token = path.join( process.cwd(), "../server/.state/cluster/token" );',
			'const memo = buildStatePath( "lane-memo" );'
		]
	) assert.deepEqual( findStatePaths( line ), [], line );
});
