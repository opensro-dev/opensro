/*
===========================================================================

buildSettingsGate.test.mjs - check:build-settings keeps the one door shut

The gate (scripts/checks/check_build_settings.mjs) refuses a raw read of
a setting's name, a read of a name with no row, a read by a computed
name outside a declared reader, a reader called where no step hears it,
and a row that is incomplete or unused. These cases feed it source text,
so they hold the matcher itself: read sites count, through a constant of
any file and through a reader's helper calls and lists; data strings
that only look like a name never do, an assignment is no read, and prose
is prose.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import {
	codeLines,
	declaredReads,
	findEarlyReads,
	findEnvReads,
	findOpenPools,
	isProductSource,
	readProblems,
	rowProblems,
	runProblems,
	sharedConstants
} from "../../checks/check_build_settings.mjs";

// The table the cases hold reads to: two settings, one run variable and
// one declared reader with a helper and a list.
const READER = "scripts/lib/lock.mjs";
const TABLE = {
	settings: new Set( [ "SRO_PETS", "SRO_VSRO_ROOT" ] ),
	run: new Set( [ "SRO_BUILD_JOBS" ] ),
	readers: new Set( [ READER ] ),
	runRows: [ [ "SRO_BUILD_JOBS", "speed" ] ],
	readerRows: [ [ READER, { why: "the lock's numbers", calls: [ "numberFromEnv" ], lists: [ "LOCK_NAMES" ] } ] ]
};

/*
================
rawNames

The setting names one text reads around the owner.
================
*/
function rawNames( text ) {
	return readProblems( "scripts/a.py", findEnvReads( text ), TABLE ).raw.map( hit => hit.name );
}

/*
================
problemsOf

The names (null for a computed one) each kind of problem holds for one
file's text.
================
*/
function problemsOf( file, text, shared = new Map() ) {
	const problems = readProblems( file, findEnvReads( text, shared ), TABLE );
	return Object.fromEntries(
		Object.entries( problems ).map( ( [kind, hits] ) => [ kind, hits.map( hit => hit.name ) ] )
	);
}

test("every raw read site of a setting is refused, in either language", () => {
	assert.deepEqual( rawNames( 'x = os.environ.get("SRO_PETS")\n' ), [ "SRO_PETS" ] );
	assert.deepEqual( rawNames( 'x = os.environ["SRO_PETS"]\n' ), [ "SRO_PETS" ] );
	assert.deepEqual( rawNames( 'x = os.getenv("SRO_PETS")\n' ), [ "SRO_PETS" ] );
	assert.deepEqual( rawNames( "const x = process.env.SRO_PETS;\n" ), [ "SRO_PETS" ] );
	assert.deepEqual( rawNames( 'const x = env["SRO_VSRO_ROOT"];\n' ), [ "SRO_VSRO_ROOT" ] );
});

test("a read through a constant, of this file or another module, is a read of its name", () => {
	const text = 'PETS_ENV = "SRO_PETS"\n\n\ndef pets():\n\treturn os.environ.get(PETS_ENV)\n';
	assert.deepEqual( findEnvReads( text ).map( hit => [ hit.line, hit.name ] ), [ [ 5, "SRO_PETS" ] ] );
	const shared = sharedConstants( new Map( [ [ "scripts/variant/settle.py", 'VERIFY_ENV = "SRO_PETS"\n' ] ] ) );
	assert.deepEqual( problemsOf( "scripts/a.py", "x = os.environ.get(settle.VERIFY_ENV)\n", shared ).raw, [
		"SRO_PETS"
	] );
	// Two files binding one constant differently cannot say which: computed.
	const split = sharedConstants(
		new Map( [ [ "a.py", 'X_ENV = "SRO_PETS"\n' ], [ "b.py", 'X_ENV = "SRO_BUILD_JOBS"\n' ] ] )
	);
	assert.deepEqual( problemsOf( "scripts/c.py", "x = os.environ.get(a.X_ENV)\n", split ).computed, [ null ] );
});

test("a name with no row is refused; a run variable is read where it is used", () => {
	assert.deepEqual( problemsOf( "scripts/a.py", 'x = os.environ.get("SRO_NEW_KNOB")\n' ).unrowed, [
		"SRO_NEW_KNOB"
	] );
	assert.deepEqual( problemsOf( "scripts/a.mjs", "const x = process.env.SRO_NEW_KNOB;\n" ).unrowed, [
		"SRO_NEW_KNOB"
	] );
	assert.deepEqual( problemsOf( "scripts/a.py", 'if "SRO_NEW_KNOB" in os.environ:\n' ).unrowed, [ "SRO_NEW_KNOB" ] );
	const run = problemsOf( "scripts/a.py", 'x = os.environ.get("SRO_BUILD_JOBS")\n' );
	assert.deepEqual( [ run.raw, run.unrowed, run.computed ], [ [], [], [] ] );
	// The toolchain's own variables are no SRO_* name.
	assert.deepEqual( problemsOf( "scripts/a.mjs", 'const x = process.env["PROGRAMFILES(X86)"];\n' ).unrowed, [] );
});

test("a computed name is refused outside a declared reader", () => {
	const text = 'const x = process.env[name];\nconst y = os.environ.get(f"SRO_{kind}")\n';
	assert.deepEqual( problemsOf( "scripts/a.mjs", text ).computed, [ null, null ] );
	assert.deepEqual( problemsOf( READER, text ).computed, [] );
});

test("a reader's helper calls and lists read the names they give, in any product file", () => {
	const files = new Map( [
		[
			READER,
			'const LOCK_NAMES = [ "SRO_LOCK_DIR", "SRO_BUILD_JOBS" ];\nexport function numberFromEnv( name ) {\n\treturn process.env[name];\n}\n'
		],
		[
			"scripts/b.mjs",
			'const A = numberFromEnv( "SRO_LOCK_STALE_MS" );\n// numberFromEnv( "SRO_IN_PROSE" )\nconst B = numberFromEnv( name );\n'
		]
	] );
	const declared = declaredReads( files, TABLE, sharedConstants( files ) );
	assert.deepEqual( declared.get( "scripts/b.mjs" ).map( hit => [ hit.line, hit.name ] ), [ [
		1,
		"SRO_LOCK_STALE_MS"
	], [ 3, null ] ] );
	assert.deepEqual( declared.get( READER ).map( hit => hit.name ), [ "SRO_LOCK_DIR", "SRO_BUILD_JOBS" ] );
	// The helper's definition is no call; a call that names nothing is computed where it is made.
	assert.deepEqual(
		readProblems( "scripts/b.mjs", declared.get( "scripts/b.mjs" ), TABLE ).unrowed.map( hit => hit.name ),
		[ "SRO_LOCK_STALE_MS" ]
	);
	assert.deepEqual( readProblems( "scripts/b.mjs", declared.get( "scripts/b.mjs" ), TABLE ).computed.length, 1 );
});

test("a run or reader row is reasoned, read, and never a setting too", () => {
	const table = {
		...TABLE,
		runRows: [ [ "SRO_BUILD_JOBS", "speed" ], [ "SRO_PETS", "?" ], [ "SRO_GONE", "" ] ],
		readerRows: [ [ READER, { why: "the lock" } ], [ "scripts/quiet.mjs", { why: "" } ] ]
	};
	const reads = new Map( [
		[ "scripts/a.py", [ { name: "SRO_BUILD_JOBS" }, { name: "SRO_PETS" } ] ],
		[ READER, [ { name: null } ] ],
		[ "scripts/quiet.mjs", [] ],
		[ "scripts/list.mjs", [ { name: null, list: "EMPTY", text: "[]" } ] ]
	] );
	assert.deepEqual( runProblems( table, reads ), [
		"SRO_PETS: a setting cannot also be a run variable",
		"SRO_GONE: no reason (why)",
		"SRO_GONE: no product file reads it; remove the row",
		"scripts/quiet.mjs: no reason (why)",
		"scripts/quiet.mjs: reads by no computed name; remove the row",
		"EMPTY: names no variable ([])"
	] );
});

test("data strings, compiler defines and writes are not reads", () => {
	// Text ids that look like names (SRO_GGW_*), spelled but never read.
	assert.deepEqual( findEnvReads( 'LABEL = "SRO_GGW_MENU_PETS"\nprint("SRO_PETS")\n' ), [] );
	assert.deepEqual( findEnvReads( '"import.meta.env.SRO_CLIENT_REVISION": JSON.stringify( revision ),\n' ), [] );
	assert.deepEqual( findEnvReads( 'os.environ["SRO_PETS"] = "on"\nprocess.env.SRO_PETS = "on";\n' ), [] );
	assert.deepEqual( findEnvReads( "delete process.env.SRO_PETS;\nprocess.env.SRO_PETS ??= 'on';\n" ), [] );
});

test("comments, banners and docstrings are prose", () => {
	const python = '"""\nos.environ.get("SRO_PETS")\n"""\n# os.environ.get("SRO_PETS")\nx = 1\n';
	const script = "/*\nprocess.env.SRO_PETS\n*/\n// process.env.SRO_PETS\nconst x = 1;\n";
	assert.deepEqual( rawNames( python ), [] );
	assert.deepEqual( rawNames( script ), [] );
	assert.deepEqual( codeLines( python ).filter( line => line.text.trim() ).map( line => line.line ), [ 5 ] );
});

test("a reader at module level or inside a cached function is refused", () => {
	const python = [
		"import functools",
		"from core import build_env",
		"",
		'PETS = build_env.switch("SRO_PETS")',
		"",
		"@functools.cache",
		"def pets():",
		'\treturn build_env.switch("SRO_PETS")',
		"",
		"def fresh():",
		'\treturn build_env.switch("SRO_PETS")',
		""
	].join( "\n" );
	assert.deepEqual(
		findEarlyReads( "scripts/x.py", python ).map( hit => [ hit.line, hit.why ] ),
		[ [ 4, "a reader at module level" ], [ 8, "a reader inside a cached function" ] ]
	);
	const script = 'import { switchOn } from "../lib/buildSettings.mjs";\nconst PETS = switchOn( "SRO_PETS" );\n' +
		'export function pets() {\n\treturn switchOn( "SRO_PETS" );\n}\n';
	assert.deepEqual( findEarlyReads( "scripts/x.mjs", script ).map( hit => hit.line ), [ 2 ] );
	// A module that does not import the reader has no reader to call.
	assert.deepEqual( findEarlyReads( "scripts/y.mjs", 'const PETS = switchOn( "SRO_PETS" );\n' ), [] );
});

test("a build-only row says its kind and why, has a value's default, and is read", () => {
	const rows = {
		SRO_PETS: { kind: "value", default: "on", why: "the pet port" },
		SRO_VSRO_ROOT: { kind: "source", why: "the VSRO client" },
		SRO_BARE: { kind: "value" },
		SRO_ODD: { kind: "knob", why: "?" }
	};
	const files = new Map( [ [
		"scripts/a.py",
		'build_env.switch("SRO_PETS")\nbuild_env.setting("SRO_VSRO_ROOT")\n'
	] ] );
	assert.deepEqual( rowProblems( rows, files ), [
		"SRO_BARE: no reason (why)",
		"SRO_BARE: a value needs a default",
		"SRO_BARE: no product file names it; remove the row",
		"SRO_ODD: kind must be one of value, source",
		"SRO_ODD: no product file names it; remove the row"
	] );
});

test("a process pool must refuse its workers' reads", () => {
	const text = [
		"from multiprocessing import Pool",
		"with Pool( 4 ) as pool:",
		"with Pool( 4, initializer=build_env.pool_worker ) as pool:",
		"with ThreadPoolExecutor( 4 ) as pool:",
		""
	].join( "\n" );
	assert.deepEqual( findOpenPools( "scripts/a.py", text ).map( hit => hit.line ), [ 2 ] );
	assert.deepEqual( findOpenPools( "scripts/a.mjs", text ), [] );
});

test("tests and the archive are not product code", () => {
	assert.ok( isProductSource( "scripts/core/build_env.py" ) );
	assert.ok( isProductSource( "apps/client-next/tools/run-tests.mjs" ) );
	for (
		const file of [ "scripts/test/python/test_x.py", "scripts/test/pipeline/a.test.mjs", "scripts/archive/old.py" ]
	) {
		assert.ok( !isProductSource( file ), file );
	}
});
