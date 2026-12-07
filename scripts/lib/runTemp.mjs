/*
===========================================================================

runTemp.mjs - one temp folder per run, gone when the run is

Every pnpm task and every client check or test run points TMP, TEMP and
TMPDIR at a folder of its own under the run root (<system temp>/sro-runs,
or SRO_RUN_TEMP_ROOT where a workstation sets it), so whatever a
test, tool or child process makes with mkdtemp lands there and is removed
when the run ends. Nothing depends on the agent or the test knowing this:
the two entry points (scripts/tasks/task.mjs, scripts/lib/rebuildLock.mjs) call
openRunTemp themselves, and a nested run reuses its parent's folder.

A run that is killed cannot clean up after itself, so every run first
sweeps: run folders whose process is gone, and mkdtemp leftovers
("sro-<name>-" plus the 6 random characters Node adds or the 8 Python
adds) that a direct `node --test` or `py -m unittest` left in the system
temp more than a week ago. A hand-made folder there with another shape is
never touched. On 2026-12-01 the workstation's temp held about 270 such
leftovers from tests that removed their folder only on success.

On the operator PC the system temp is another drive, and the owner's rule
(2026-12-04) is that nothing of the project lives outside its folder: that
workstation sets SRO_RUN_TEMP_ROOT inside the project, outside every
checkout (generatedRoot.mjs resolveRunTempRoot). The sweep also drains the
system temp's sro-runs, so a move leaves nothing behind.

===========================================================================
*/

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveRunTempRoot } from "./generatedRoot.mjs";

// The variable a nested run reads to find its parent's folder.
export const RUN_TEMP_ENV = "SRO_RUN_TEMP";
// Under the system temp, when no run root is set; one folder per run.
const RUN_ROOT_NAME = "sro-runs";
const OWNER_FILE = "owner.json";
// A run folder whose owner never wrote its record (killed in the first
// instant) is swept after this long.
const UNOWNED_GRACE_MS = 60 * 60 * 1000;
// A run folder is swept after this long even if its pid is alive again:
// Windows reuses pids, and no gate runs for two days.
const RUN_MAX_AGE_MS = 48 * 60 * 60 * 1000;
// An mkdtemp leftover in the system temp is swept after this long.
const LEFTOVER_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// mkdtemp's shape: our prefix, then Node's 6 or Python's 8 random characters.
const LEFTOVER_NAME = /^sro-[a-z0-9]+(?:-[a-z0-9]+)*-(?:[A-Za-z0-9]{6}|[a-z0-9_]{8})$/;
// The prefix a scratch folder is made with: LEFTOVER_NAME before its random part.
const LEFTOVER_PREFIX = /^sro-[a-z0-9]+(?:-[a-z0-9]+)*-$/;

/*
================
openRunTemp

Gives this process (and everything it starts) its own temp folder and
removes it at exit. Returns the folder, or null when a parent run already
owns one (nothing changes then). options are for tests: runRoot, env,
systemTemp, now, isAlive, log and pid replace the real ones.
================
*/
export function openRunTemp( options = {} ) {
	const inherited = process.env[RUN_TEMP_ENV];
	if ( inherited && fs.existsSync( inherited ) ) return null;
	const systemTemp = options.systemTemp ?? os.tmpdir();
	const now = options.now ?? Date.now();
	const pid = options.pid ?? process.pid;
	const runRoot = options.runRoot ?? defaultRunRoot( options.env, systemTemp );
	sweepRunTemp( { runRoot, systemTemp, now, isAlive: options.isAlive, log: options.log } );
	const folder = path.join( runRoot, `${pid}-${now.toString( 36 )}` );
	fs.mkdirSync( folder, { recursive: true } );
	fs.writeFileSync( path.join( folder, OWNER_FILE ), JSON.stringify( { pid, startedMs: now } ) );
	process.env[RUN_TEMP_ENV] = folder;
	process.env.TMP = folder;
	process.env.TEMP = folder;
	process.env.TMPDIR = folder;
	process.on( "exit", () => removeFolder( folder ) );
	return folder;
}

/*
================
runScratchFolder

A new scratch folder for this run, named prefix plus mkdtemp's random
characters: under the run's own folder while a run is open (os.tmpdir()
is that folder then), else in the system temp, where its shape
(LEFTOVER_NAME) lets sweepRunTemp remove it after a killed run. prefix
must be "sro-<words>-".
================
*/
export function runScratchFolder( prefix ) {
	if ( !LEFTOVER_PREFIX.test( prefix ) ) throw new Error( `run scratch: ${prefix} is not an sro-<words>- prefix` );
	return fs.mkdtempSync( path.join( os.tmpdir(), prefix ) );
}

/*
================
isRunScratchFile

Whether a file lives under a run scratch folder (any path segment in
the LEFTOVER_NAME shape: "sro-<words>-" plus mkdtemp's random part).
Scratch folders hold a run's own staging and bookkeeping - the lens
compiler's output, a hearing sink - never a build input, but a record
written before those reads ran untracked may name one. Callers that
read such records back drop the entry: its absolute scratch path
would key the store by where a past run happened to stage (#5569).
================
*/
export function isRunScratchFile( file ) {
	return String( file ).split( /[\\/]/ ).some( ( segment ) => LEFTOVER_NAME.test( segment ) );
}

/*
================
appendScratchLine

Appends one line to a file in a scratch folder this run made
(runScratchFolder): a sink several child processes write to in turn and
their parent reads back. Refused anywhere else: a built file is never
appended to (check_build_writes.mjs).
================
*/
export function appendScratchLine( file, line ) {
	const folder = path.basename( path.dirname( path.resolve( file ) ) );
	if ( !LEFTOVER_NAME.test( folder ) ) throw new Error( `run scratch: ${file} is not in a run scratch folder` );
	fs.appendFileSync( file, `${line}\n` );
}

/*
================
sweepRunTemp

Removes what earlier runs could not: run folders whose process is gone
(or that are older than any run), in the run root and in the system
temp's sro-runs, and week-old mkdtemp leftovers in the system temp.
Returns the removed paths. A folder that cannot be removed
yet (a file still open) is left for the next sweep.
================
*/
export function sweepRunTemp( options = {} ) {
	const systemTemp = options.systemTemp ?? os.tmpdir();
	const now = options.now ?? Date.now();
	const isAlive = options.isAlive ?? processIsAlive;
	const log = options.log ?? (() => {});
	const removed = [];
	const runRoot = options.runRoot ?? defaultRunRoot( options.env, systemTemp );
	const roots = [ ...new Set( [ runRoot, path.join( systemTemp, RUN_ROOT_NAME ) ] ) ];
	for (
		const folder of roots.flatMap( ( root ) => listFolders( root ).map( ( name ) => path.join( root, name ) ) )
	) {
		if ( runFolderIsStale( folder, now, isAlive ) && removeFolder( folder ) ) removed.push( folder );
	}
	for ( const name of listFolders( systemTemp ) ) {
		if ( !LEFTOVER_NAME.test( name ) ) continue;
		const folder = path.join( systemTemp, name );
		if ( now - modifiedMs( folder ) > LEFTOVER_MAX_AGE_MS && removeFolder( folder ) ) removed.push( folder );
	}
	if ( removed.length > 0 ) log( `run temp: swept ${removed.length} folder(s) earlier runs left in ${systemTemp}` );
	return removed;
}

/*
================
defaultRunRoot

The run root: SRO_RUN_TEMP_ROOT where the workstation sets it, else
<system temp>/sro-runs. Either way outside every checkout.
================
*/
export function defaultRunRoot( env = process.env, systemTemp = os.tmpdir() ) {
	return resolveRunTempRoot( env ) ?? path.join( systemTemp, RUN_ROOT_NAME );
}

/*
================
runFolderIsStale
================
*/
function runFolderIsStale( folder, now, isAlive ) {
	let owner;
	try {
		owner = JSON.parse( fs.readFileSync( path.join( folder, OWNER_FILE ), "utf8" ) );
	} catch {
		return now - modifiedMs( folder ) > UNOWNED_GRACE_MS;
	}
	if ( now - owner.startedMs > RUN_MAX_AGE_MS ) return true;
	return !isAlive( owner.pid );
}

/*
================
processIsAlive

Signal 0 tests for the process without touching it. EPERM means it
exists under another user.
================
*/
function processIsAlive( pid ) {
	try {
		process.kill( pid, 0 );
		return true;
	} catch ( error ) {
		return error.code === "EPERM";
	}
}

/*
================
listFolders
================
*/
function listFolders( root ) {
	try {
		return fs.readdirSync( root, { withFileTypes: true } ).filter( ( entry ) => entry.isDirectory() ).map( (
			entry
		) => entry.name );
	} catch {
		return [];
	}
}

/*
================
modifiedMs
================
*/
function modifiedMs( folder ) {
	try {
		return fs.statSync( folder ).mtimeMs;
	} catch {
		return Infinity;
	}
}

/*
================
removeFolder

Whether the folder is gone afterwards. Windows refuses while a file in it
is open; the next sweep tries again.
================
*/
function removeFolder( folder ) {
	try {
		fs.rmSync( folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 } );
		return true;
	} catch {
		return false;
	}
}
