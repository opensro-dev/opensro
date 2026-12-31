/*
===========================================================================

test-cache.test.mjs - the test runner's reuse and per-file budget

Drives tools/run-tests.mjs on a two-file fixture suite under temp/ (the
recorder ignores the OS temporary directory, so the fixture must live in the
checkout): a pass is reused, an edit to a module one test imports reruns
exactly that test, a failure is never reused, and a test process cannot
grow past the runner's heap ceiling or its resident memory ceiling, nor
outlive its runner. A file over its per-file budget fails the run although
its tests pass, and a suite over its whole-suite budget fails although
every file passes (#2929).

The cases run at once (#3711): each drives its own fixture folder and
cache, and a run is a child process, so the file costs about its slowest
case rather than their sum. Run one at a time, the file sat at its 20 s
per-file budget on CI.

===========================================================================
*/
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "../../tools/project.mjs";

const runner = path.join( root, "tools/run-tests.mjs" );

/*
================
spawnText

A child process run to its end without blocking the event loop, so the
cases run at once: its exit status and its whole stdout and stderr.
================
*/
function spawnText( command, args, options ) {
	return new Promise( resolve => {
		const child = spawn( command, args, { ...options, stdio: [ "ignore", "pipe", "pipe" ] } );
		let stdout = "", stderr = "";
		child.stdout.setEncoding( "utf8" ).on( "data", chunk => stdout += chunk );
		child.stderr.setEncoding( "utf8" ).on( "data", chunk => stderr += chunk );
		child.on( "error", error => resolve( { status: null, signal: null, stdout, stderr, error } ) );
		child.on( "close", ( status, signal ) => resolve( { status, signal, stdout, stderr, error: undefined } ) );
	} );
}

/*
================
runRunner

Runs the fixture suite; returns the exit code and the runner's whole
stdout and stderr, for the cases that assert on what the runner printed.

The fixture's environment is exactly the one the case names: the parent's
SRO_* variables are dropped, as they are cache-key inputs. A release check
exports SRO_ARABIA=on, so a case comparing an unset flag with "on" saw
two equal keys there (r195, 11-17) and passed only on the hub.
================
*/
async function runRunner( suite, environment = {} ) {
	// A top-level run: without node --test's child context, which would turn
	// the runner's own reporting into the parent's protocol.
	const env = Object.fromEntries(
		Object.entries( process.env ).filter( ( [key] ) => key !== "NODE_TEST_CONTEXT" && !key.startsWith( "SRO_" ) )
	);
	return spawnText( process.execPath, [ runner, suite ], {
		cwd: root,
		env: { ...env, ...environment, SRO_TEST_CACHE_DIR: path.join( suite, ".cache" ), SRO_CHECK_FORCE: "" }
	} );
}

/*
================
runSuite

Runs the fixture suite; returns its exit code and summary counts.
================
*/
async function runSuite( suite, environment = {} ) {
	const result = await runRunner( suite, environment );
	const summary = result.stdout.split( "\n" ).find( line => line.startsWith( "tests:" ) ) ?? "";
	const counts = /(\d+) reused unchanged, (\d+) run, (\d+) failed/.exec( summary );
	assert.ok(
		counts,
		`runner summary missing (status ${result.status}, signal ${result.signal}, ${result.error}):\n` +
			`${result.stdout}\n${result.stderr}`
	);
	return {
		status: result.status,
		reused: Number( counts[1] ),
		ran: Number( counts[2] ),
		failed: Number( counts[3] )
	};
}

/*
================
recordsFileOf

The fixture cache's one records file (one per cache key).
================
*/
function recordsFileOf( suite ) {
	const dir = path.join( suite, ".cache" );
	const names = fs.readdirSync( dir ).filter( name => /^index-[0-9a-f]{16}\.json$/.test( name ) );
	assert.equal( names.length, 1, `one records file in ${dir}: ${names}` );
	return path.join( dir, names[0] );
}

describe( "the test runner", { concurrency: true }, () => {
	test("every run says which input reran its files", async () => {
		const suite = path.join( root, "temp", `test-cache-reasons-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync( path.join( suite, "value.mjs" ), "export const value = 1;\n" );
			fs.writeFileSync(
				path.join( suite, "reads.test.mjs" ),
				'import { test } from "node:test";\nimport { value } from "./value.mjs";\ntest( "reads", () => value );\n'
			);
			const first = await runRunner( suite );
			assert.match( first.stdout, /tests rerun because: no recorded pass \(1\)/ );
			const reused = await runRunner( suite );
			assert.doesNotMatch( reused.stdout, /tests rerun because/ );
			fs.writeFileSync( path.join( suite, "value.mjs" ), "export const value = 2;\n" );
			const moved = await runRunner( suite );
			assert.match( moved.stdout, /tests rerun because: [^\n]*value\.mjs \(1\)/ );
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a path-shaped environment value is refused, naming the test cache", async () => {
		const suite = path.join( root, "temp", `test-cache-refusal-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync(
				path.join( suite, "plain.test.mjs" ),
				'import { test } from "node:test";\ntest( "plain", () => {} );\n'
			);
			const refused = await runRunner( suite, { TZ: "C:\\builds\\shared-tree" } );
			assert.notEqual( refused.status, 0 );
			assert.match( refused.stderr, /client test-cache: key part refused/ );
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a pass is reused until an input it read changes; a failure is never reused", async () => {
		const suite = path.join( root, "temp", `test-cache-fixture-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			const dependency = path.join( suite, "value.mjs" );
			// Put the edit beyond the first hash chunk. A prefix-only digest
			// would reuse the importer after the trailing comment changes.
			const padding = "//" + "x".repeat( 2 << 20 ) + "\n";
			fs.writeFileSync( dependency, padding + "export const value = 1;\n" );
			fs.writeFileSync(
				path.join( suite, "reads.test.mjs" ),
				'import { test } from "node:test";\nimport assert from "node:assert/strict";\n' +
					'import { value } from "./value.mjs";\ntest( "reads", () => assert.equal( value, 1 ) );\n'
			);
			fs.writeFileSync(
				path.join( suite, "alone.test.mjs" ),
				'import { test } from "node:test";\ntest( "alone", () => {} );\n'
			);

			assert.deepEqual( await runSuite( suite ), { status: 0, reused: 0, ran: 2, failed: 0 } );
			assert.deepEqual(
				await runSuite( suite ),
				{ status: 0, reused: 2, ran: 0, failed: 0 },
				"unchanged inputs reuse both"
			);

			assert.deepEqual(
				await runSuite( suite, {
					SRO_REBUILD_LOCK_NAME: "generated-assets",
					SRO_REBUILD_LOCK_TOKEN: "next-verification-owner",
					SRO_REBUILD_LOCK_DIR: path.join( suite, "owner.lock" )
				} ),
				{ status: 0, reused: 2, ran: 0, failed: 0 },
				"a different verification lock owner preserves unchanged test passes"
			);

			fs.appendFileSync( dependency, "// edited\n" );
			assert.deepEqual(
				await runSuite( suite ),
				{ status: 0, reused: 1, ran: 1, failed: 0 },
				"the importer reruns"
			);

			fs.writeFileSync( dependency, "export const value = 2;\n" );
			assert.deepEqual( await runSuite( suite ), { status: 1, reused: 1, ran: 1, failed: 1 } );
			assert.deepEqual(
				await runSuite( suite ),
				{ status: 1, reused: 1, ran: 1, failed: 1 },
				"a failure reruns"
			);
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("the shared records name checkout files relatively and keep another worktree's records", async () => {
		// ops #335: records live in the main checkout, shared by every worktree,
		// so their ids must not hold this checkout's path, and one run's write
		// must not drop what another worktree recorded meanwhile.
		const suite = path.join( root, "temp", `test-cache-shared-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync( path.join( suite, "value.mjs" ), "export const value = 1;\n" );
			fs.writeFileSync(
				path.join( suite, "reads.test.mjs" ),
				'import { test } from "node:test";\nimport assert from "node:assert/strict";\n' +
					'import { value } from "./value.mjs";\ntest( "reads", () => assert.equal( value, 1 ) );\n'
			);
			assert.deepEqual( await runSuite( suite ), { status: 0, reused: 0, ran: 1, failed: 0 } );
			const indexPath = recordsFileOf( suite );
			const index = JSON.parse( fs.readFileSync( indexPath, "utf8" ) );
			const ids = Object.values( index.records ).flatMap( record => Object.keys( record.inputs ) );
			const checkout = path.resolve( root, "../.." ).toLowerCase();
			assert.ok( ids.some( id => id.includes( "\t~/" ) ), "checkout inputs are relative" );
			assert.ok( !ids.some( id => id.toLowerCase().includes( checkout ) ), "no id holds this checkout's path" );
			assert.ok( !("stats" in index), "the stat memo is not shared" );
			assert.ok( fs.existsSync( path.join( suite, ".cache", "stats.json" ) ) );

			index.records["another/worktree.test.mjs"] = { inputs: {} };
			fs.writeFileSync( indexPath, JSON.stringify( index ) );
			fs.appendFileSync( path.join( suite, "value.mjs" ), "// edited\n" );
			assert.deepEqual( await runSuite( suite ), { status: 0, reused: 0, ran: 1, failed: 0 } );
			const after = JSON.parse( fs.readFileSync( indexPath, "utf8" ) );
			assert.ok( "another/worktree.test.mjs" in after.records, "another worktree's record survives" );
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a pass holds in a fresh built tree whose files hash the same, and only there", async () => {
		// B3: a release builds into a fresh variant root with the built tree's
		// variable set; with that path in the key and in the ids, the release
		// client check ran 815 of 815 files cold (710 s on 11-17).
		const suite = path.join( root, "temp", `test-cache-tree-${process.pid}` );
		const first = path.join( suite, "tree-a" ), second = path.join( suite, "tree-b" );
		fs.mkdirSync( first, { recursive: true } );
		fs.mkdirSync( second, { recursive: true } );
		try {
			const resolver = pathToFileURL( path.resolve( root, "../../scripts/lib/generatedRoot.mjs" ) ).href;
			fs.writeFileSync( path.join( first, "data.txt" ), "one" );
			fs.writeFileSync( path.join( second, "data.txt" ), "one" );
			fs.writeFileSync(
				path.join( suite, "tree.test.mjs" ),
				'import { test } from "node:test";\nimport assert from "node:assert/strict";\n' +
					'import fs from "node:fs";\nimport path from "node:path";\n' +
					`import { GENERATED_ROOT } from ${JSON.stringify( resolver )};\n` +
					'test( "reads the tree", () => assert.ok( fs.readFileSync( path.join( GENERATED_ROOT, "data.txt" ) ).length ) );\n'
			);
			const inTree = tree => ({ SRO_GENERATED_ROOT: tree });

			assert.deepEqual( await runSuite( suite, inTree( first ) ), { status: 0, reused: 0, ran: 1, failed: 0 } );
			const index = JSON.parse( fs.readFileSync( recordsFileOf( suite ), "utf8" ) );
			const ids = Object.values( index.records ).flatMap( record => Object.keys( record.inputs ) );
			assert.ok( ids.includes( "R\t@generated/data.txt" ), "the tree's file is named relative to the tree" );

			assert.deepEqual(
				await runSuite( suite, inTree( second ) ),
				{ status: 0, reused: 1, ran: 0, failed: 0 },
				"a fresh tree with the same bytes reuses the pass"
			);

			fs.writeFileSync( path.join( second, "data.txt" ), "two" );
			assert.deepEqual(
				await runSuite( suite, inTree( second ) ),
				{ status: 0, reused: 0, ran: 1, failed: 0 },
				"the tree's own changed file reruns it"
			);
			assert.deepEqual(
				await runSuite( suite, inTree( first ) ),
				{ status: 0, reused: 0, ran: 1, failed: 0 },
				"and the first tree, now different from the record, reruns too"
			);

			// The pack baseline is read only through setting() (assetPacks.mjs),
			// whose digest belongs only to its readers; a file that never
			// reads it keeps its pass whether it is blank, set or moved.
			const unsetSuite = { SRO_GENERATED_ROOT: first };
			assert.deepEqual( await runSuite( suite, unsetSuite ), { status: 0, reused: 1, ran: 0, failed: 0 } );
			for (
				const baseline of [ " ", path.join( suite, "baseline-a.json" ), path.join( suite, "baseline-b.json" ) ]
			) {
				assert.deepEqual(
					await runSuite( suite, { ...unsetSuite, SRO_ASSET_PACK_BASELINE: baseline } ),
					{ status: 0, reused: 1, ran: 0, failed: 0 },
					`a file that never reads the baseline keeps its pass under "${baseline}"`
				);
			}
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a run under another key keeps this key's records", async () => {
		// B4: the shared records held one key, so a release check (its host
		// variables make another key) replaced the hub's records, and the hub's
		// next run replaced the release's: on 11-17 the hub file held 3.
		const suite = path.join( root, "temp", `test-cache-keys-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync(
				path.join( suite, "alone.test.mjs" ),
				'import { test } from "node:test";\ntest( "alone", () => {} );\n'
			);
			const release = { NODE_ENV: "release" };
			assert.deepEqual( await runSuite( suite ), { status: 0, reused: 0, ran: 1, failed: 0 } );
			assert.deepEqual( await runSuite( suite, release ), { status: 0, reused: 0, ran: 1, failed: 0 } );
			assert.deepEqual(
				await runSuite( suite ),
				{ status: 0, reused: 1, ran: 0, failed: 0 },
				"the hub's key still reuses after a release run"
			);
			assert.deepEqual(
				await runSuite( suite, release ),
				{ status: 0, reused: 1, ran: 0, failed: 0 },
				"and the release's key reuses after a hub run"
			);
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("worker counts and unnamed variables keep the key, and a key with no records names what moved", async () => {
		// r204l's release added SRO_CENSUS_JOBS=10: under a fresh key all 910
		// client test files reran (637 s) and the log said only "0 reused".
		const suite = path.join( root, "temp", `test-cache-speed-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync(
				path.join( suite, "alone.test.mjs" ),
				'import { test } from "node:test";\ntest( "alone", () => {} );\n'
			);
			assert.deepEqual( await runSuite( suite ), { status: 0, reused: 0, ran: 1, failed: 0 } );
			assert.deepEqual(
				await runSuite( suite, { SRO_CENSUS_JOBS: "10", SRO_BUILD_JOBS: "3" } ),
				{ status: 0, reused: 1, ran: 0, failed: 0 },
				"a worker count is no test input"
			);
			// An operator machine's folder variable, named by no checked-in
			// file (built here at run time so this file does not name it).
			assert.deepEqual(
				await runSuite( suite, { ["SRO_" + "UNNAMED_MACHINE_FOLDER"]: "D:/elsewhere" } ),
				{ status: 0, reused: 1, ran: 0, failed: 0 },
				"a variable no code names is no test input"
			);
			// A setting the file never reads: a new row or a flipped flag
			// reran every file of every worktree while the key held the
			// settings' answers.
			assert.deepEqual(
				await runSuite( suite, { SRO_ARABIA: "on" } ),
				{ status: 0, reused: 1, ran: 0, failed: 0 },
				"a setting the file never reads keeps its pass"
			);
			const probed = await runRunner( suite, { NODE_ENV: "probe" } );
			assert.match(
				probed.stdout,
				/test cache: no records under this key; the nearest recorded key differs in [^\n]*NODE_ENV: unset -> probe/
			);
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("deployed reads, memo hits and whole-document reads invalidate independently", async () => {
		const suite = path.join( root, "temp", "test-cache-document-" + process.pid );
		const module = pathToFileURL( path.resolve( root, "../../scripts/lib/buildSettings.mjs" ) ).href;
		const write = ( file, body ) =>
			fs.writeFileSync(
				path.join( suite, file + ".test.mjs" ),
				'import { test } from "node:test"; import { setting, deployedWord, settingsDigest } from ' +
					JSON.stringify( module ) + '; test("read", () => { ' + body + " });"
			);
		fs.mkdirSync( suite, { recursive: true } );
		try {
			write( "named", 'setting("SRO_ARABIA"); deployedWord("SRO_TRADE_DELIVERY");' );
			write( "all", 'setting("SRO_ARABIA"); settingsDigest();' );
			const start = { SRO_TRADE_DELIVERY: "off", SRO_FELLOW_RIDING: "off" };
			const other = { ...start, SRO_FELLOW_RIDING: "on" };
			assert.deepEqual( await runSuite( suite, start ), { status: 0, reused: 0, ran: 2, failed: 0 } );
			assert.deepEqual( await runSuite( suite, other ), { status: 0, reused: 1, ran: 1, failed: 0 } );
			assert.deepEqual( await runSuite( suite, { ...other, SRO_TRADE_DELIVERY: "on" } ), {
				status: 0,
				reused: 0,
				ran: 2,
				failed: 0
			} );
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("only a settings reader rechecks the resolver answer", async () => {
		const suite = path.join( root, "temp", `test-cache-setting-${process.pid}` );
		const settings = pathToFileURL( path.join( root, "..", "..", "scripts", "lib", "buildSettings.mjs" ) ).href;
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync(
				path.join( suite, "reads.test.mjs" ),
				`import { test } from "node:test";\nimport { setting } from ${JSON.stringify( settings )};\n` +
					'test( "reads", () => { setting( "SRO_ARABIA" ); } );\n'
			);
			fs.writeFileSync(
				path.join( suite, "plain.test.mjs" ),
				'import { test } from "node:test"; test( "plain", () => {} );'
			);
			assert.deepEqual( await runSuite( suite ), { status: 0, reused: 0, ran: 2, failed: 0 } );
			assert.deepEqual( await runSuite( suite ), { status: 0, reused: 2, ran: 0, failed: 0 } );
			// A gameplay-only change must not repeat all UI tests.
			assert.deepEqual( await runSuite( suite, { SRO_TRADE_DELIVERY: "on" } ), {
				status: 0,
				reused: 2,
				ran: 0,
				failed: 0
			} );
			assert.deepEqual( await runSuite( suite, { SRO_ARABIA: "on" } ), {
				status: 0,
				reused: 1,
				ran: 1,
				failed: 0
			} );
			// A fixture can read settings the runner cannot reproduce. The
			// resolver's Python process must still prevent reuse here.
			fs.writeFileSync(
				path.join( suite, "fixture.test.mjs" ),
				`import { setting } from ${JSON.stringify( settings )};\n` +
					'setting( "SRO_ARABIA", { ...process.env, SRO_ARABIA: "off" } );\n'
			);
			for ( let i = 0; i < 2; i++ ) {
				assert.deepEqual( await runSuite( suite, { SRO_ARABIA: "on" } ), {
					status: 0,
					reused: 2,
					ran: 1,
					failed: 0
				} );
			}
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a worktree's .git link is recorded as the main checkout it names, not its worktree name", async () => {
		// ops #335: the hub resolver reads each worktree's .git link, whose
		// bytes name the worktree; hashed as bytes, 190 of 766 runtime files
		// reran in every other worktree. Only the hub it names may count.
		const suite = path.join( root, "temp", `test-cache-link-${process.pid}` );
		const link = path.join( suite, "tree", ".git" );
		const hub = path.join( suite, "hub" );
		fs.mkdirSync( path.dirname( link ), { recursive: true } );
		try {
			fs.writeFileSync( link, `gitdir: ${hub}/.git/worktrees/fix-a\n` );
			fs.writeFileSync(
				path.join( suite, "link.test.mjs" ),
				'import { test } from "node:test";\nimport fs from "node:fs";\n' +
					'test( "reads the link", () => fs.readFileSync( new URL( "./tree/.git", import.meta.url ) ) );\n'
			);
			assert.deepEqual( await runSuite( suite ), { status: 0, reused: 0, ran: 1, failed: 0 } );
			fs.writeFileSync( link, `gitdir: ${hub}/.git/worktrees/fix-b\n` );
			assert.deepEqual(
				await runSuite( suite ),
				{ status: 0, reused: 1, ran: 0, failed: 0 },
				"another worktree reuses it"
			);
			fs.writeFileSync( link, `gitdir: ${path.join( suite, "other" )}/.git/worktrees/fix-b\n` );
			assert.deepEqual(
				await runSuite( suite ),
				{ status: 0, reused: 0, ran: 1, failed: 0 },
				"another hub reruns it"
			);
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a file over its per-file budget fails the run although its tests pass", async () => {
		const suite = path.join( root, "temp", `test-budget-fixture-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync(
				path.join( suite, "quick.test.mjs" ),
				'import { test } from "node:test";\ntest( "quick", () => {} );\n'
			);
			// A 1 ms budget: the file's tests pass, but starting its process
			// alone costs more than that, so the run must fail on the budget
			// line alone - the failure CI enforces (#2929).
			const run = await runRunner( suite, { SRO_TEST_FILE_BUDGET_MS: "1" } );
			assert.match( run.stdout, /tests: 1 files, 0 reused unchanged, 1 run, 0 failed/ );
			assert.match( run.stdout, /tests slowest: .*quick\.test\.mjs/ );
			assert.match( run.stdout, /tests budget: .*quick\.test\.mjs ran .* over its .* per-file budget/ );
			assert.equal( run.status, 1, "an over-budget file fails the run" );
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a suite over its whole-suite budget fails the run although every file passes", async () => {
		const suite = path.join( root, "temp", `test-suite-budget-fixture-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync(
				path.join( suite, "quick.test.mjs" ),
				'import { test } from "node:test";\ntest( "quick", () => {} );\n'
			);
			// A 1 ms whole-suite budget: the file passes and sits far under
			// its per-file budget, but the run around it - this process, the
			// hashing, the file's own process - costs more than that, so the
			// run must fail on the suite line alone (#2929).
			const run = await runRunner( suite, { SRO_TEST_SUITE_BUDGET_MS: "1" } );
			assert.match( run.stdout, /tests: 1 files, 0 reused unchanged, 1 run, 0 failed/ );
			assert.doesNotMatch( run.stdout, /tests budget: .*quick\.test\.mjs/ );
			assert.match( run.stdout, /tests budget: the suite ran .* over its .* whole-suite budget/ );
			assert.equal( run.status, 1, "an over-budget suite fails the run" );
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a test process stops at the runner's heap ceiling instead of growing on", async () => {
		const suite = path.join( root, "temp", `test-heap-fixture-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			// About 512 MB of live arrays: it passes without a ceiling, so the
			// fixture stays bounded even if the ceiling were ever removed.
			fs.writeFileSync(
				path.join( suite, "grows.test.mjs" ),
				'import { test } from "node:test";\nimport assert from "node:assert/strict";\n' +
					'test( "grows", () => {\n\tconst keep = [];\n' +
					"\tfor ( let i = 0; i < 64; i++ ) keep.push( new Array( 1 << 20 ).fill( i ) );\n" +
					"\tassert.equal( keep.length, 64 );\n} );\n"
			);
			assert.deepEqual(
				await runSuite( suite, { SRO_TEST_HEAP_MB: "64" } ),
				{ status: 1, reused: 0, ran: 1, failed: 1 },
				"a test past the ceiling fails instead of allocating on"
			);
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a test process is killed at the resident memory ceiling, typed arrays included", async () => {
		const suite = path.join( root, "temp", `test-rss-fixture-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			// 64 typed arrays of 8 MB, outside the JS heap ceiling's reach, built
			// slowly enough for the watchdog to look. About 512 MB at most, so it
			// stays bounded (and passes) if the watchdog were ever removed.
			fs.writeFileSync(
				path.join( suite, "grows.test.mjs" ),
				`import { test } from "node:test";
import assert from "node:assert/strict";
test( "grows", () => {
	const keep = [];
	for ( let i = 0; i < 64; i++ ) {
		keep.push( new Float32Array( 2 << 20 ).fill( i ) );
		const until = Date.now() + 25;
		while ( Date.now() < until );
	}
	assert.equal( keep.length, 64 );
} );
`
			);
			assert.deepEqual(
				await runSuite( suite, { SRO_TEST_RSS_MB: "256" } ),
				{ status: 1, reused: 0, ran: 1, failed: 1 },
				"a test past the resident memory ceiling is killed instead of allocating on"
			);
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});

	test("a test process whose runner is gone exits", async () => {
		const watchdog = path.join( root, "tools/lib/test-process-watchdog.mjs" );
		// A stand-in runner, killed below. The orphan spins in a synchronous loop
		// for at most ORPHAN_LIMIT_MS, so it ends on its own if the watchdog
		// were ever removed.
		const ORPHAN_LIMIT_MS = 20000;
		const runnerStandIn = spawn( process.execPath, [ "-e", "setTimeout( () => {}, 60000 );" ], {
			stdio: "ignore"
		} );
		try {
			const started = Date.now();
			const orphan = await spawnText(
				process.execPath,
				[
					"--import",
					pathToFileURL( watchdog ).href,
					"-e",
					// The runner dies first; the orphan then spins where no timer of its
					// own could fire.
					`process.kill( ${runnerStandIn.pid} ); const until = Date.now() + ${ORPHAN_LIMIT_MS};` +
					"while ( Date.now() < until );"
				],
				{
					env: { ...process.env, SRO_TEST_RUNNER_PID: String( runnerStandIn.pid ), SRO_TEST_RSS_MB: "" }
				}
			);
			const elapsed = Date.now() - started;
			assert.match( orphan.stderr, /its test runner \(pid \d+\) is gone/ );
			assert.ok( elapsed < ORPHAN_LIMIT_MS / 2, `the orphan ran ${elapsed} ms after its runner died` );
		} finally {
			runnerStandIn.kill();
		}
	});

	test("only the test's own temporary files are excluded from its inputs", async () => {
		const os = await import( "node:os" );
		const { scratchPath } = await import( "../../tools/lib/test-input-recorder.mjs" );
		const temp = path.resolve( os.tmpdir() );
		assert.equal( scratchPath( path.join( temp, "fixture", "a.bin" ) ), true );
		// A sibling sharing the prefix is not inside the temporary directory.
		assert.equal( scratchPath( temp + "-sibling" + path.sep + "a.bin" ), false );
		// The checkout's files are inputs wherever the checkout lives.
		assert.equal( scratchPath( path.join( root, "src", "bootstrap.ts" ) ), false );
		assert.equal( scratchPath( path.join( root, "temp", "fixture.mjs" ) ), false );
	});

	test("a cache that cannot be saved costs a rerun, never a passing run's verdict", async () => {
		// Every worktree renames onto the one shared records file, and on
		// Windows a rename racing another fails with EPERM. A cache folder that
		// is a file fails the save the same way on every platform.
		const suite = path.join( root, "temp", `test-cache-unsaved-${process.pid}` );
		fs.mkdirSync( suite, { recursive: true } );
		try {
			fs.writeFileSync( path.join( suite, ".cache" ), "not a folder\n" );
			fs.writeFileSync(
				path.join( suite, "alone.test.mjs" ),
				'import { test } from "node:test";\ntest( "alone", () => {} );\n'
			);
			const result = await runRunner( suite );
			assert.equal( result.status, 0, result.stdout + result.stderr );
			assert.match( result.stdout, /tests: 1 files, 0 reused unchanged, 1 run, 0 failed/ );
			assert.match( result.stdout, /test cache: not saved/ );
			assert.deepEqual(
				await runSuite( suite ),
				{ status: 0, reused: 0, ran: 1, failed: 0 },
				"nothing was kept"
			);
		} finally {
			fs.rmSync( suite, { recursive: true, force: true } );
		}
	});
} );
