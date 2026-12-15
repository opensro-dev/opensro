/*
===========================================================================

run-tests.mjs - the client test run, reusing passes whose inputs did not change

	node tools/run-tests.mjs <dir|file>...

Every test file runs with tools/lib/test-input-recorder.mjs preloaded, which
logs each file, module and directory the test (and its threads and Node
children) touched. A passing file is recorded with the content hash of each
of those inputs. On the next run a file whose every input still hashes the
same is not run again: nothing it can observe has changed. A failing file is
never recorded. Non-Node children prevent caching except for the tracked
build-settings resolver, whose digest is checked for its readers.

tools/lib/test-process-watchdog.mjs is preloaded too: a test process dies
when its resident memory passes TEST_RSS_MB or when this runner is gone, so
neither a runaway test nor an orphan can take the machine.

How many files run at once fits the machine's memory budget
(scripts/lib/memoryBudget.mjs, #4998): the budget divided by a test
process's planning weight, cores as the upper bound, SRO_CHECK_JOBS
as the override - so a capped machine runs fewer files at once
instead of having them killed together.

Hashes are memoised by size and modification time, so validating an
unchanged tree is a stat sweep. The records live in the main checkout's
.state/client-test-cache, shared by every worktree: an input inside the
checkout is named relative to it (tools/lib/test-cache-ids.mjs), so a pass
in one worktree is reused by another whose files hash the same, and a fresh
worktree starts warm (ops #335: 177 s cold, 9 s warm). Inputs under the
built tree and the other location roots are named relative to their tree,
and those variables stay out of the key, so a release's fresh variant root
validates the same records (test-cache-ids.mjs). The size and mtime
memo names absolute paths, so it stays in each checkout's own .state. Both
are keyed by the Node version, platform and host variables (cacheKey);
any change there discards them. SRO_CHECK_FORCE=1 runs everything.

Every run times the files it actually executed and prints the thirty
slowest; a file over its per-file budget (TEST_FILE_BUDGET_MS, when set) fails the
run, and a run over its whole-suite budget (TEST_SUITE_BUDGET_MS, when
one is set) fails too (#2907, #2929), so suite time cannot creep back
one file at a time or in aggregate.

===========================================================================
*/
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { answerDigests, settingsDigest } from "../../../scripts/lib/buildSettings.mjs";
import { resolveMainCheckout } from "../../../scripts/lib/generatedRoot.mjs";
import { checkJobLimit, memoryBudgetMB } from "../../../scripts/lib/memoryBudget.mjs";
import { pruneRecordFiles, recordFiles, recordsPath, statsPath as statsFilePath } from "./lib/test-cache-files.mjs";
import { LOCATION_VARIABLES, cacheRoots, decodeTarget, encodeTarget } from "./lib/test-cache-ids.mjs";
import { refuseKeyPart } from "../../../scripts/build/shared/keyRefusal.mjs";
import { logPathFor } from "./lib/test-input-recorder.mjs";

// 2: checkout-relative input ids, and the stat memo split from the records.
// 3: ids relative to the built tree and the other location roots, whose
// paths left the key (test-cache-ids.mjs).
// v4: keyed by the settings digest, not the SRO_ environment.
// v5: no settings in the key: a test that resolves settings spawns
// Python and is never cached, so the digest guarded nothing and any new
// row discarded every record.
// v6: older runners cannot validate a per-file settings digest.
const CACHE_FORMAT = 6;
// The key's value for a set location variable, whatever its path.
const LOCATION_SET = "(set)";
const clientRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), ".." );
const repoRoot = path.resolve( clientRoot, "../.." );
const SKIP_FLAG = "--skip=";
// Keeps only the directory files a list names: the release's asset lane runs
// the asset-backed runtime files CI's source lane skips (check.mjs --assets).
const ONLY_FLAG = "--only=";
// The trees input ids are named against (test-cache-ids.mjs cacheRoots).
const roots = cacheRoots( repoRoot );
const statsPath = statsFilePath( repoRoot );
const recorderUrl = pathToFileURL( path.join( clientRoot, "tools/lib/test-input-recorder.mjs" ) ).href;
const watchdogUrl = pathToFileURL( path.join( clientRoot, "tools/lib/test-process-watchdog.mjs" ) ).href;
// The environment a test can see beyond its files. SRO_NATIVE_ACTION_ORACLE
// opts action-schedule.test.mjs into its native oracle; it has no settings row.
const ENV_KEYS = [ "TZ", "LANG", "NODE_ENV", "SRO_NATIVE_ACTION_ORACLE" ];
// The name the shared key refusal (keyRefusal.mjs) reports for this
// builder: the client test-cache key (cacheKey, #5569).
const KEY_BUILDER = "client test-cache";
// Parallel stats: more pool threads than the default four, and enough
// requests in flight to keep them busy. Set before the pool first starts.
const PREFETCH_WORKERS = 64;
// A native archive can exceed a gigabyte. Keep one chunk per reader.
const HASH_CHUNK_BYTES = 1 << 20;
process.env.UV_THREADPOOL_SIZE ??= String( Math.min( 64, Math.max( 4, os.availableParallelism() ) ) );
// The JS heap ceiling of every test process, in MB. A test process can
// outlive this runner: a caller that stops reading early (a truncated pipe)
// kills the runner, and on Windows its children run on. One spinning in a
// loop then allocated until the machine ran out (2026-10-27: 25-40 GB each,
// twice at once). V8 aborts at the ceiling even inside a synchronous loop,
// where no timer or watchdog can run. No suite file needs more than about a
// gigabyte. SRO_TEST_HEAP_MB overrides it for the runner's own test.
const TEST_HEAP_MB = Number( process.env.SRO_TEST_HEAP_MB ) || 4096;
// The resident memory ceiling of every test process, in MB, enforced by
// tools/lib/test-process-watchdog.mjs: the heap ceiling above does not
// bound typed arrays or Buffers. The heap ceiling plus RSS_HEADROOM_MB
// for buffers, code and the runtime. SRO_TEST_RSS_MB overrides it for the
// watchdog's own test.
const RSS_HEADROOM_MB = 2048;
const TEST_RSS_MB = Number( process.env.SRO_TEST_RSS_MB ) || TEST_HEAP_MB + RSS_HEADROOM_MB;
// One test process's planning weight for the file fan-out: a loaded
// test process peaks at a few hundred MB (the RSS ceiling above is a
// kill line for runaways, not the plan). The budget divided by this
// is how many files run at once.
const TEST_FILE_WEIGHT_MB = 512;
// A file that runs longer than this fails the run and names itself, so
// suite time cannot creep back file by file (the Go server's 30 s budget
// is the same idea). Only files that actually ran are timed; a reused
// pass spent nothing. The budget is wall time, so it binds only in the
// lane that measured it: the CI source lane sets 20 s via
// SRO_TEST_FILE_BUDGET_MS (the slowest ordinary file took 14.6 s there;
// docs/agents/client-test-profile.md), and the named caps below bind
// with it. No cap by default, as the whole-suite budget: the full check
// runs every file beside its other heavy gates, and its wall times
// measured the contention, not the files (#3459: ui-behavior 48 s alone,
// 83-114 s inside the check).
const TEST_FILE_BUDGET_MS = Number( process.env.SRO_TEST_FILE_BUDGET_MS ) || 0;
// The whole run's wall budget (#2929): the five-minute client budget
// #2907 named, enforced on the run itself instead of only implied by
// the per-file caps, so aggregate creep fails too. No cap by default,
// for the same unmeasured-full-lane reason; the CI source lane sets
// 300 s via SRO_TEST_SUITE_BUDGET_MS (it measured 79-113 s there).
const TEST_SUITE_BUDGET_MS = Number( process.env.SRO_TEST_SUITE_BUDGET_MS ) || 0;
// How many of the slowest files each run names: enough that the suite
// profile (docs/agents/client-test-profile.md, #2929) can be written
// straight from a CI log line.
const SLOWEST_PRINTED = 30;

// How many inputs the rerun line names. Every run says why its files ran,
// counted by the first input that moved in each: r204n's release reran 156
// of 234 asset-backed files and its log said nothing more, so the cause
// could not be read once the next pass replaced the records (#4337).
const RERUN_REASONS_PRINTED = 8;
// The reason a file with no recorded pass runs.
const NO_RECORD = "no recorded pass";
// Named per-file caps replace the default for the files listed there
// (fileBudgets below); the ledger only ever shrinks.
const BUDGET_LEDGER = path.join( clientRoot, "tests", "architecture", "test-file-budgets.txt" );

/*
================
fileBudgets

The named per-file caps, as client-relative forward-slash paths to
milliseconds. The ledger names the files that already ran longer than the
default when the budget arrived - execution.test.mjs measured 109 s on
the two-core CI runner against 4.5 s on a 16-core workstation (#2907) -
so the budget can bind every other file today instead of waiting for
that one to be split. An entry naming a file that no longer exists
fails the run, the test-type-debt rule: debt is deleted, not carried.
================
*/
function fileBudgets() {
	const budgets = new Map();
	if ( !fs.existsSync( BUDGET_LEDGER ) ) return budgets;
	for ( const raw of fs.readFileSync( BUDGET_LEDGER, "utf8" ).split( /\r?\n/ ) ) {
		const line = raw.trim();
		if ( !line || line.startsWith( "#" ) ) continue;
		const match = /^(\S+)\s+(\d+)$/.exec( line );
		if ( !match ) throw new Error( `test-file-budgets: unreadable line: ${raw}` );
		if ( !fs.existsSync( path.join( clientRoot, match[1] ) ) ) {
			throw new Error( `test-file-budgets: ${match[1]} no longer exists; remove its line` );
		}
		budgets.set( match[1].replaceAll( "\\", "/" ), Number( match[2] ) * 1000 );
	}
	return budgets;
}

/*
================
testFiles

The files the targets name. A directory gives its test files except those a
--skip=<list.json> argument names (a {"tests": [file name...]} list, as
tests/runtime/asset-backed-tests.json): CI's source lane runs a directory
minus its asset-backed files without one argument per file, which would
pass Windows' 32 KiB command line at ~600 files. --only=<list.json> is
the complement: a directory gives only the files the list names.
================
*/
function testFiles( args ) {
	const skip = listedTests( args, SKIP_FLAG ), only = listedTests( args, ONLY_FLAG );
	const files = [];
	for ( const target of args.filter( ( a ) => !a.startsWith( SKIP_FLAG ) && !a.startsWith( ONLY_FLAG ) ) ) {
		const full = path.resolve( clientRoot, target );
		if ( fs.statSync( full ).isDirectory() ) {
			for ( const name of fs.readdirSync( full ).sort() ) {
				if ( !name.endsWith( ".test.mjs" ) || skip?.has( name ) ) continue;
				if ( only && !only.has( name ) ) continue;
				files.push( path.join( full, name ) );
			}
		} else files.push( full );
	}
	return files;
}

/*
================
listedTests

The file names the lists of one flag name, or undefined when no argument
carries the flag.
================
*/
function listedTests( args, flag ) {
	const lists = args.filter( ( a ) => a.startsWith( flag ) );
	if ( lists.length === 0 ) return undefined;
	const names = new Set();
	for ( const arg of lists ) {
		const list = path.resolve( clientRoot, arg.slice( flag.length ) );
		for ( const name of JSON.parse( fs.readFileSync( list, "utf8" ) ).tests ) names.add( name );
	}
	return names;
}

/*
================
locationPresence

A location variable's part of the key: whether it names anything.
================
*/
function locationPresence( value ) {
	return value?.trim() ? LOCATION_SET : "";
}

/*
================
cacheKey

What a pass is valid under beyond its files: the runtime, the few
variables a test sees of its host (ENV_KEYS), whether each location
variable names anything. No other variable keys it: worker counts,
lock tokens and a machine's own variables say where or how fast, never
what. r204l's SRO_CENSUS_JOBS reran 910 files under a fresh key when
the environment itself was the key. Build settings do not key it
either. Only tests that actually resolved settings carry their digest.
================
*/
function cacheKey() {
	const env = Object.fromEntries(
		ENV_KEYS.filter( key => key in process.env ).map( key => [ key, process.env[key] ] )
	);
	// A value naming a place instead of content is no key part (#5569).
	for ( const value of Object.values( env ) ) refuseKeyPart( KEY_BUILDER, value );
	// A location's path is no test input: the files under it are recorded
	// by content, relative to its tree. Whether it is set is one: code
	// branches on it. Blank counts as unset, as its readers trim it.
	const locations = Object.fromEntries(
		[ ...LOCATION_VARIABLES ].sort().filter( key => locationPresence( process.env[key] ) ).map( key => [
			key,
			LOCATION_SET
		] )
	);
	return JSON.stringify( {
		format: CACHE_FORMAT,
		node: process.version,
		platform: process.platform,
		arch: process.arch,
		env,
		locations
	} );
}

/*
================
readIndex
================
*/
function readIndex( key ) {
	const index = { key, stats: {}, records: {}, dirty: false };
	if ( process.env.SRO_CHECK_FORCE === "1" ) return index;
	// One records file per key (test-cache-files.mjs): a run under another
	// key never replaces this key's records.
	index.records = readKeyed( recordsPath( repoRoot, key ), key, "records" );
	index.stats = readKeyed( statsPath, key, "stats" );
	return index;
}

/*
================
keyDifferences

What separates one cache key from another, as "name: was -> now" lines
over the key's fields, its environment and its locations ("unset" for a
missing one).
================
*/
function keyDifferences( was, now ) {
	const lines = [];
	for ( const field of [ "format", "node", "platform", "arch" ] ) {
		if ( was[field] !== now[field] ) lines.push( `${field}: ${was[field]} -> ${now[field]}` );
	}
	const before = { ...was.env, ...was.locations }, after = { ...now.env, ...now.locations };
	for ( const name of movedNames( before, after ) ) {
		lines.push( `${name}: ${before[name] ?? "unset"} -> ${after[name] ?? "unset"}` );
	}
	return lines;
}

/*
================
movedNames

The names whose values differ between two maps, one only one holds
included, sorted.
================
*/
function movedNames( before, after ) {
	return [ ...new Set( [ ...Object.keys( before ), ...Object.keys( after ) ] ) ].sort().filter( name =>
		before[name] !== after[name]
	);
}

/*
================
explainNewKey

A run whose key holds no records reruns every file, and said only "0
reused": r204l's release reran 910 files (637 s) for a worker count in the
key. Names what separates this key from the nearest recorded one.
================
*/
function explainNewKey( key ) {
	const now = JSON.parse( key );
	let nearest = null;
	for ( const file of recordFiles( repoRoot ) ) {
		let was;
		try {
			was = JSON.parse( JSON.parse( fs.readFileSync( file, "utf8" ) ).key );
		} catch {
			continue;
		}
		const lines = keyDifferences( was, now );
		if ( lines.length && (!nearest || lines.length < nearest.length) ) nearest = lines;
	}
	process.stdout.write(
		nearest ?
			`test cache: no records under this key; the nearest recorded key differs in ${nearest.join( ", " )}\n` :
			"test cache: no records under this key, and no other key is recorded\n"
	);
}

/*
================
readKeyed

One cache file's field, or empty when the file is missing, unreadable or
written under another key.
================
*/
function readKeyed( file, key, field ) {
	try {
		const body = JSON.parse( fs.readFileSync( file, "utf8" ) );
		return body.key === key && body[field] ? body[field] : {};
	} catch {
		return {};
	}
}

/*
================
writeKeyed

Replaces one cache file atomically (a temporary file renamed over it).
The records file is shared by every worktree, and on Windows a rename onto
a file another run is renaming or reading fails with EPERM (four writers
racing on one file failed 90% of renames). A lost write costs a rerun,
never a wrong reuse, so it is reported and the run's verdict stands.
================
*/
function writeKeyed( file, body ) {
	const temporary = file + "." + process.pid;
	try {
		fs.mkdirSync( path.dirname( file ), { recursive: true } );
		fs.writeFileSync( temporary, JSON.stringify( body ) );
		fs.renameSync( temporary, file );
	} catch ( error ) {
		try {
			fs.rmSync( temporary, { force: true } );
		} catch {
			// force covers only ENOENT: Linux answers ENOTDIR when the cache
			// folder is a file, and then there is no temporary to remove.
		}
		process.stdout.write( `test cache: not saved (${error.code ?? error.message}): ${file}\n` );
	}
}

/*
================
worktreeLink

The identity of a linked worktree's .git file: the main checkout it
names, not its bytes. Its one line is "gitdir: <hub>/.git/worktrees/<name>",
and the only thing read from it in a test process is the hub
(resolveMainCheckout); git itself runs as a child, which no record covers.
Hashing the bytes made every worktree's records stale in every other
worktree: 190 of 766 runtime files reran on 11-14 for this alone (ops #335).
Undefined for any other file.
================
*/
function worktreeLink( file, stat ) {
	if ( path.basename( file ) !== ".git" || !stat.isFile() ) return undefined;
	try {
		return "worktree of " + resolveMainCheckout( path.dirname( file ) );
	} catch {
		return undefined; // an unreadable link is hashed like any file
	}
}

/*
================
createFingerprints

Content identity of one input, by kind. A file is its sha256, memoised
against its size and mtime; a listing is the sha256 of its sorted entries;
a probe is the file hash, "dir" or "missing". A read and a probe of the same
path share one result. prefetch() fills the memo for many inputs at once:
stats go to the libuv pool in parallel, which is what makes validating ten
thousand unchanged inputs cheap.
================
*/
function createFingerprints( index ) {
	const memo = new Map(), stats = index.stats;
	const slot = ( kind, file ) => (kind === "D" ? "D\t" : "F\t") + file;
	const listing = entries =>
		createHash( "sha256" ).update( entries.map( e => e.name + (e.isDirectory() ? "/" : "") ).sort().join( "\n" ) )
			.digest( "hex" );
	const known = ( file, stat ) => {
		const row = stats[file];
		return row && row[0] === stat.size && row[1] === stat.mtimeMs ? row[2] : undefined;
	};
	const remember = async ( file, stat ) => {
		const hash = createHash( "sha256" );
		if ( stat.size <= HASH_CHUNK_BYTES ) hash.update( await fs.promises.readFile( file ) );
		else {
			const stream = fs.createReadStream( file, { highWaterMark: HASH_CHUNK_BYTES } );
			for await ( const chunk of stream ) hash.update( chunk );
		}
		const sha = hash.digest( "hex" );
		stats[file] = [ stat.size, stat.mtimeMs, sha ];
		index.dirty = true;
		return sha;
	};

	function fingerprint( kind, file ) {
		const value = memo.get( slot( kind, file ) );
		if ( value === undefined ) throw new Error( "Test input was not prefetched: " + file );
		return value;
	}

	fingerprint.prefetch = async inputs => {
		const queue = [ ...new Set( inputs.map( ( [kind, file] ) => slot( kind, file ) ) ) ]
			.filter( key => !memo.has( key ) );
		let next = 0;
		async function worker() {
			while ( next < queue.length ) {
				const key = queue[next++], file = key.slice( 2 );
				let value;
				try {
					const stat = await fs.promises.stat( file );
					if ( key[0] === "D" ) {
						value = stat.isDirectory() ?
							listing( await fs.promises.readdir( file, { withFileTypes: true } ) ) :
							"not-dir";
					} else {
						value = stat.isDirectory() ?
							"dir" :
							worktreeLink( file, stat ) ?? known( file, stat ) ??
								await remember( file, stat );
					}
				} catch {
					value = "missing";
				}
				memo.set( key, value );
			}
		}
		await Promise.all( Array.from( { length: Math.min( PREFETCH_WORKERS, queue.length ) }, worker ) );
	};
	return fingerprint;
}

/*
================
rerunLine

Why the run's files ran: each first moved input (or NO_RECORD) with how
many files it reran, most first, RERUN_REASONS_PRINTED of them.
================
*/
function rerunLine( rerunBecause ) {
	const ranked = [ ...rerunBecause ].sort( ( a, b ) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1) );
	const named = ranked.slice( 0, RERUN_REASONS_PRINTED ).map( ( [id, count] ) =>
		`${id.replaceAll( "\t", " " )} (${count})`
	);
	const rest = ranked.length - named.length;
	return `tests rerun because: ${named.join( ", " )}${rest > 0 ? `, and ${rest} more inputs` : ""}`;
}

/*
================
currentInputs

Hundreds of HUD files share the same sources. Resolve each recorded id
once before the filesystem queue, then compare every file with its own
expected digest. An unset tree can never supply an answer.
================
*/
async function currentInputs( files, records, fingerprint ) {
	const ids = new Set();
	for ( const file of files ) {
		const record = records[path.relative( repoRoot, file )];
		if ( !record ) continue;
		for ( const id of Object.keys( record.inputs ) ) ids.add( id );
	}
	const reads = new Map();
	for ( const id of ids ) {
		const tab = id.indexOf( "\t" );
		const target = decodeTarget( roots, id.slice( tab + 1 ) );
		if ( target !== null ) reads.set( id, [ id.slice( 0, tab ), target ] );
	}
	await fingerprint.prefetch( [ ...reads.values() ] );
	const current = new Map();
	for ( const [id, [kind, file]] of reads ) current.set( id, fingerprint( kind, file ) );
	return current;
}

/*
================
movedInput

The first recorded input of a passed file that no longer holds (its id),
or null when every input still holds and the pass is reused.
================
*/
function movedInput( record, current, name ) {
	if ( typeof record.settings === "string" && record.settings !== settingsDigest() ) return "build settings";
	if ( record.settings && typeof record.settings === "object" ) {
		for ( const [read, digest] of Object.entries( record.settings ) ) {
			if ( !sameAnswer( read, digest ) ) return read;
		}
	}
	for ( const id of Object.keys( record.inputs ) ) {
		if ( !current.has( id ) || current.get( id ) !== record.inputs[id] ) {
			if ( process.env.SRO_TEST_CACHE_EXPLAIN ) process.stdout.write( `rerun ${name}: ${id} changed\n` );
			return id;
		}
	}
	return null;
}

// One resolver snapshot per runner, shared by every file and child.
let answers;
function sameAnswer( read, digest ) {
	answers ??= answerDigests();
	return Boolean( digest ) && answers[read] === digest;
}

/*
================
recordOf

The inputs a finished file logged, minus what it wrote. Null when it did
something no hash can capture.
================
*/
async function recordOf( logDir, file, fingerprint ) {
	let lines;
	try {
		lines = fs.readFileSync( logPathFor( logDir, file ), "utf8" ).split( "\n" ).filter( Boolean );
	} catch {
		return null;
	}
	const blocked = lines.find( line => line.startsWith( "X\t" ) );
	if ( blocked ) {
		if ( process.env.SRO_TEST_CACHE_EXPLAIN ) {
			process.stdout.write( `uncached ${path.relative( clientRoot, file )}: ${blocked.slice( 2 )}\n` );
		}
		return null;
	}
	const written = new Set(
		lines.filter( line => line.startsWith( "W\t" ) ).map( line => line.slice( 2 ).toLowerCase() )
	);
	const reads = [];
	let settings;
	const named = {};
	for ( const line of lines ) {
		if ( line.startsWith( "A\t" ) ) {
			const [, read, digest] = line.split( "\t" );
			if ( !sameAnswer( read, digest ) ) return null;
			named[read] = digest;
			continue;
		}
		if ( line.startsWith( "S\t" ) ) {
			// A child with a different environment or a test that changed
			// the profile must not lend its pass to the parent.
			settings = line.slice( 2 );
			if ( !settings || settings !== settingsDigest() ) return null;
			continue;
		}
		const kind = line[0], target = line.slice( 2 );
		if ( kind === "W" || written.has( target.toLowerCase() ) ) continue;
		reads.push( [ kind, target ] );
	}
	// Use the same bounded parallel reader for cold passes and validation.
	// Wait for every test to finish before hashing files any test produced.
	await fingerprint.prefetch( reads );
	const inputs = {};
	for ( const [kind, target] of reads ) {
		const id = kind + "\t" + encodeTarget( roots, target );
		inputs[id] = fingerprint( kind, target );
	}
	// An older runner treats the object as a mismatched full digest.
	return { inputs, settings: settings ?? (Object.keys( named ).length ? named : undefined) };
}

/*
================
main
================
*/
async function main() {
	const started = performance.now();
	// Inside a node --test child, run() skips every file and reports nothing
	// failed; a pass must never be recorded from a run that ran nothing.
	if ( process.env.NODE_TEST_CONTEXT ) {
		throw new Error( "run-tests.mjs must run at top level, not inside node --test (NODE_TEST_CONTEXT is set)" );
	}
	const files = testFiles( process.argv.slice( 2 ) );
	if ( !files.length ) throw new Error( "Usage: node tools/run-tests.mjs <dir|file>..." );
	const index = readIndex( cacheKey() );
	if ( process.env.SRO_CHECK_FORCE !== "1" && Object.keys( index.records ).length === 0 ) explainNewKey( index.key );
	const current = await currentInputs( files, index.records, createFingerprints( index ) );
	const rerunBecause = new Map();
	const pending = files.filter( file => {
		const record = index.records[path.relative( repoRoot, file )];
		const moved = record ? movedInput( record, current, path.relative( clientRoot, file ) ) : NO_RECORD;
		if ( moved !== null ) rerunBecause.set( moved, (rerunBecause.get( moved ) ?? 0) + 1 );
		return moved !== null;
	} );
	const reused = files.length - pending.length;
	const failed = new Set(), passed = new Set();
	// Each file this run executed: its new record, or null when it is not
	// to be reused (failed, passed nothing, or did something no hash holds).
	const changes = new Map();
	// Per-file wall time of the files that run (#2907), from each file
	// node's own reported duration. Reused files never appear here -
	// they spent nothing this run.
	const fileSeconds = new Map();
	if ( pending.length ) {
		const logDir = fs.mkdtempSync( path.join( os.tmpdir(), "sro-test-inputs-" ) );
		process.env.SRO_TEST_INPUT_LOG = logDir;
		// A runner started inside a recorded test owns its own tests.
		delete process.env.SRO_TEST_INPUT_OWNER;
		// Each test process watches its memory and this runner (the watchdog).
		// A nested runner names itself, so its own tests watch it.
		process.env.SRO_TEST_RUNNER_PID = String( process.pid );
		process.env.SRO_TEST_RSS_MB = String( TEST_RSS_MB );
		process.env.NODE_OPTIONS = `${
			process.env.NODE_OPTIONS ?? ""
		} --max-old-space-size=${TEST_HEAP_MB} --import ${recorderUrl} --import ${watchdogUrl}`.trim();
		try {
			const concurrency = checkJobLimit(
				process.env,
				os.availableParallelism(),
				Math.max( 1, Math.floor( memoryBudgetMB() / TEST_FILE_WEIGHT_MB ) )
			);
			// Start known long files first so a UI sweep does not occupy
			// the last worker while every other worker sits idle.
			const duration = file => index.records[path.relative( repoRoot, file )]?.seconds ?? 0;
			pending.sort( ( a, b ) => duration( b ) - duration( a ) );
			const stream = run( { files: pending, concurrency, cwd: clientRoot } );
			// The stream hands listeners the event's data itself.
			stream.on( "test:fail", data => {
				if ( data?.file ) failed.add( path.resolve( data.file ) );
			} );
			stream.on( "test:pass", data => {
				if ( data?.file ) passed.add( path.resolve( data.file ) );
			} );
			stream.on( "test:complete", data => {
				// The file's own node (its name is its path) reports the
				// file's whole duration, process start included.
				if ( data?.file && data.name === data.file && data.details?.duration_ms !== undefined ) {
					fileSeconds.set( path.resolve( data.file ), data.details.duration_ms / 1000 );
				}
			} );
			stream.compose( spec ).pipe( process.stdout );
			await new Promise( ( resolve, reject ) => {
				stream.on( "end", resolve );
				stream.on( "error", reject );
			} );
			// Inputs are hashed after every test finished; a fresh fingerprint
			// sees files the run itself produced.
			const settled = createFingerprints( index );
			for ( const file of pending ) {
				const key = path.relative( repoRoot, file );
				// Only a file that passed at least one test and failed none.
				const record = failed.has( file ) || !passed.has( file ) ?
					null :
					await recordOf( logDir, file, settled );
				changes.set( key, record && { ...record, seconds: fileSeconds.get( file ) } );
			}
		} finally {
			fs.rmSync( logDir, { recursive: true, force: true } );
		}
	}
	// The records are shared: another worktree may have written since this
	// run read them, so only this run's own files change in the newest copy.
	// Two runs finishing together can still lose one's records; that costs
	// a rerun, never a wrong reuse, since every input is hashed on read.
	if ( changes.size ) {
		const indexPath = recordsPath( repoRoot, index.key );
		const records = readKeyed( indexPath, index.key, "records" );
		for ( const [key, record] of changes ) {
			if ( record ) records[key] = record;
			else delete records[key];
		}
		writeKeyed( indexPath, { key: index.key, records } );
	}
	if ( index.dirty ) writeKeyed( statsPath, { key: index.key, stats: index.stats } );
	pruneRecordFiles( repoRoot );
	const seconds = ((performance.now() - started) / 1000).toFixed( 1 );
	process.stdout.write(
		`tests: ${files.length} files, ${reused} reused unchanged, ${pending.length} run, ${failed.size} failed in ${seconds}s\n`
	);
	if ( rerunBecause.size ) process.stdout.write( `${rerunLine( rerunBecause )}\n` );
	// The slowest files name themselves every run, budgeted or not, so
	// the next profile is a log line away (#2907, docs/agents/client-gates.md).
	const slowest = [ ...fileSeconds ].sort( ( a, b ) => b[1] - a[1] );
	if ( slowest.length ) {
		process.stdout.write(
			`tests slowest: ${
				slowest.slice( 0, SLOWEST_PRINTED ).map(
					( [file, s] ) => `${path.relative( clientRoot, file )} ${s.toFixed( 1 )}s`
				).join( ", " )
			}\n`
		);
	}
	const budgets = fileBudgets();
	const capOf = file =>
		budgets.get( path.relative( clientRoot, file ).replaceAll( "\\", "/" ) ) ??
			TEST_FILE_BUDGET_MS;
	const overBudget = TEST_FILE_BUDGET_MS > 0 ? slowest.filter( ( [file, s] ) => s * 1000 > capOf( file ) ) : [];
	for ( const [file, s] of overBudget ) {
		process.stdout.write(
			`tests budget: ${path.relative( clientRoot, file )} ran ${s.toFixed( 1 )}s, over its ` +
				`${capOf( file ) / 1000}s per-file budget (#2907)\n`
		);
	}
	const suiteOver = TEST_SUITE_BUDGET_MS > 0 && Number( seconds ) * 1000 > TEST_SUITE_BUDGET_MS;
	if ( suiteOver ) {
		process.stdout.write(
			`tests budget: the suite ran ${seconds}s, over its ` +
				`${TEST_SUITE_BUDGET_MS / 1000}s whole-suite budget (#2929)\n`
		);
	}
	if ( failed.size || overBudget.length || suiteOver ) process.exitCode = 1;
}

await main();
