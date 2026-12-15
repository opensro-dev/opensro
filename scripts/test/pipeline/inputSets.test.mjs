/*
===========================================================================

inputSets.test.mjs - the named input sets gates and release steps key on

The checked-in sets are what the client check and the Go server gate read,
so their names must resolve, and a missing or misformatted set must refuse
rather than fingerprint nothing (a gate keyed on nothing would always be
"up to date"). run_if_changed with no listed inputs reads the set of its
own name, and CI's job selector (changed_gates.mjs) runs a gate when a
changed file is in its set.

===========================================================================
*/

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { changedGates } from "../../checks/changed_gates.mjs";
import { snapshot } from "../../checks/checkStamps.mjs";
import { INPUT_SETS_FORMAT, inputSet, inputSetTouched } from "../../lib/inputSets.mjs";

const repository = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", "..", ".." );
// run_if_changed.mjs exports main(); runMain.mjs runs it as the tasks do.
const runMain = path.join( repository, "scripts", "lib", "runMain.mjs" );
const wrapper = path.join( repository, "scripts", "checks", "run_if_changed.mjs" );

test("the gates' sets resolve to what they read", () => {
	assert.ok( inputSet( "client" ).includes( "apps/client-next" ) );
	assert.ok( inputSet( "server" ).includes( "apps/server" ) );
	assert.ok( inputSet( "server" ).includes( "@go,version" ) );
});

test("the data set is the build's code without its test sources (opensro-ops #598)", () => {
	const files = snapshot( inputSet( "data" ).filter( ( input ) => !/^[@!]/.test( input ) ) ).map( ( [file] ) =>
		file
	);
	const tests = files.filter( ( file ) =>
		/(_test\.go|\.test\.mjs)$|^scripts\/test\/python\/test_[^/]*\.py$/.test( file )
	);
	assert.deepEqual( tests, [] );
	assert.ok( !files.includes( "scripts/build/server/parallelGzip.mjs" ) );
	assert.ok( !files.includes( "scripts/build/server/projectionMemo.mjs" ) );
	assert.ok( !files.includes( "scripts/build/server/serverGameDataArchive.mjs" ) );
	assert.ok( files.includes( "scripts/build/server/structureZones.mjs" ) );
	// What the data steps run is in, a test helper a build imports included.
	for (
		const read of [
			"scripts/variant/variant_stamp.py",
			"scripts/tasks/registry.mjs",
			"apps/server/config/shard-settings.json",
			"apps/server/go.mod",
			"apps/client-next/tests/helpers/native-source-loader.mjs"
		]
	) {
		assert.ok( files.some( ( file ) => file === read || file.startsWith( `${read}/` ) ), read );
	}
});

test("the data set reads the server's Go code through its exports, not its sources (opensro-ops #597)", () => {
	const inputs = inputSet( "data" );
	const files = snapshot( inputs.filter( ( input ) => !/^[@!]/.test( input ) ) ).map( ( [file] ) => file );
	assert.deepEqual( files.filter( ( file ) => file.endsWith( ".go" ) ), [] );
	assert.ok( inputs.includes( "@node,scripts/build/shared/serverDataKey.mjs" ) );
});

test("operator READMEs change the server freeze without rebuilding variant assets", () => {
	const files = set =>
		snapshot( inputSet( set ).filter( input => !/^[@!]/.test( input ) ) ).map( ( [file] ) => file );
	const data = files( "data" );
	const server = files( "server" );
	const doc = "apps/server/cmd/operations/sro-return-guild-pet/README.md";
	assert.ok( server.includes( doc ) );
	assert.ok( !data.includes( doc ) );
	assert.ok( data.includes( "apps/server/internal/game/combat/README.md" ) );
	assert.ok( data.includes( "apps/server/config/shard-settings.json" ) );
});

test("an exclusion pathspec never narrows which changes reach a gate", () => {
	const inputs = [ "apps/server", ":(exclude,glob)**/*_test.go" ];
	assert.equal( inputSetTouched( inputs, [ "apps/server/a_test.go" ] ), true );
	assert.equal( inputSetTouched( inputs, [ ":(exclude,glob)**/*_test.go" ] ), false );
});

test("an unknown set or another format is refused", t => {
	const scratch = mkdtempSync( path.join( os.tmpdir(), "input-sets-" ) );
	t.after( () => rmSync( scratch, { recursive: true, force: true } ) );
	const file = path.join( scratch, "sets.json" );
	writeFileSync( file, JSON.stringify( { format: INPUT_SETS_FORMAT, sets: { client: [ "a" ], empty: [] } } ) );
	assert.deepEqual( inputSet( "client", file ), [ "a" ] );
	assert.throws( () => inputSet( "missing", file ), /names no input set "missing"/ );
	assert.throws( () => inputSet( "empty", file ), /names no input set "empty"/ );
	writeFileSync( file, JSON.stringify( { format: "other", sets: { client: [ "a" ] } } ) );
	assert.throws( () => inputSet( "client", file ), /is not a opensro-input-sets-v1 document/ );
});

test("run_if_changed with no listed inputs needs a set of its name", () => {
	const name = `input-sets-test-${process.pid}`;
	const result = spawnSync( process.execPath, [ runMain, wrapper, name, "--", process.execPath, "-e", "" ], {
		cwd: repository,
		encoding: "utf8",
		env: { ...process.env, SRO_CHECK_FORCE: "1" }
	} );
	assert.notEqual( result.status, 0 );
	assert.match( result.stderr, new RegExp( `names no input set "${name}"` ) );
});

test("a changed file inside a set's path reaches that gate, and nothing else does", () => {
	const inputs = [ "apps/client-next", "scripts/lib", "@node,--version", "!.generated/x.json" ];
	assert.equal( inputSetTouched( inputs, [ "scripts/lib/publishedAsset.mjs" ] ), true );
	assert.equal( inputSetTouched( inputs, [ "apps/client-next" ] ), true );
	// A sibling sharing the prefix is not under the path.
	assert.equal( inputSetTouched( inputs, [ "apps/client-nextgen/a.ts" ] ), false );
	// Commands and ignored inputs are never a changed file.
	assert.equal( inputSetTouched( inputs, [ "@node,--version", ".generated/x.json" ] ), false );
});

test("CI runs the client jobs for the scripts the client tests import (the gap #5038 found)", () => {
	assert.deepEqual( changedGates( [ "scripts/lib/publishedAsset.mjs" ] ), { client: true, server: false } );
	assert.deepEqual( changedGates( [ "scripts/build/world/paths.mjs" ] ), { client: true, server: true } );
	assert.deepEqual( changedGates( [ "apps/server/main.go" ] ), { client: false, server: true } );
	assert.deepEqual( changedGates( [ "docs/README.md" ] ), { client: false, server: false } );
	// The workflows, the task runner and the lockfile reach every gate.
	for ( const shared of [ ".github/workflows/check.yml", "scripts/tasks/checks.mjs", "pnpm-lock.yaml" ] ) {
		assert.deepEqual( changedGates( [ shared ] ), { client: true, server: true }, shared );
	}
});
