/*
===========================================================================

buildSettingsGate.test.mjs - check:build-settings keeps the one door shut

The gate (scripts/checks/check_build_settings.mjs) refuses a raw read of
a setting's name, a reader called where no step hears it, and a
build-only row that is incomplete or unused. These cases feed it source
text, so they hold the matcher itself: read sites count, data strings
that only look like a name never do, an assignment is no read, and
prose is prose.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import {
	codeLines,
	findEarlyReads,
	findOpenPools,
	findRawReads,
	isProductSource,
	rowProblems
} from "../../checks/check_build_settings.mjs";

// The setting names the cases treat as rows.
const NAMES = new Set( [ "SRO_PETS", "SRO_VSRO_ROOT" ] );

/*
================
rawNames

The names findRawReads reports for one text.
================
*/
function rawNames( text ) {
	return findRawReads( text, NAMES ).map( hit => hit.name );
}

test("every raw read site of a setting is refused, in either language", () => {
	assert.deepEqual( rawNames( 'x = os.environ.get("SRO_PETS")\n' ), [ "SRO_PETS" ] );
	assert.deepEqual( rawNames( 'x = os.environ["SRO_PETS"]\n' ), [ "SRO_PETS" ] );
	assert.deepEqual( rawNames( 'x = os.getenv("SRO_PETS")\n' ), [ "SRO_PETS" ] );
	assert.deepEqual( rawNames( "const x = process.env.SRO_PETS;\n" ), [ "SRO_PETS" ] );
	assert.deepEqual( rawNames( 'const x = env["SRO_VSRO_ROOT"];\n' ), [ "SRO_VSRO_ROOT" ] );
});

test("a read through a same-file constant is a read of its name", () => {
	const text = 'PETS_ENV = "SRO_PETS"\n\n\ndef pets():\n\treturn os.environ.get(PETS_ENV)\n';
	assert.deepEqual( findRawReads( text, NAMES ).map( hit => [ hit.line, hit.name ] ), [ [ 5, "SRO_PETS" ] ] );
});

test("data strings, names with no row and writes are not reads", () => {
	// Text ids that look like names (SRO_GGW_*), spelled but never read.
	assert.deepEqual( rawNames( 'LABEL = "SRO_GGW_MENU_PETS"\nprint("SRO_PETS")\n' ), [] );
	assert.deepEqual( rawNames( 'x = os.environ.get("SRO_BUILD_JOBS")\n' ), [] );
	assert.deepEqual( rawNames( 'os.environ["SRO_PETS"] = "on"\nprocess.env.SRO_PETS = "on";\n' ), [] );
	assert.deepEqual( rawNames( "delete process.env.SRO_PETS;\nprocess.env.SRO_PETS ??= 'on';\n" ), [] );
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
