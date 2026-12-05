/*
===========================================================================

reads.mjs - the files one build step read, discovered while it runs

Some steps cannot name their inputs before they run: a character model
reads its BSR, then the skeleton, meshes, animations, material sets and
textures that BSR lists. Such a step runs inside trackReads, and the
readers it goes through (jmxAssetIO.mjs) call noteRead with every file
they open or probe. The action store records those files with their
digests (store.mjs storeOutputs) and a later build reuses the outputs
only while every one of them still holds those bytes (readRecord), the
way a compiler's depfile works.

A whole lane of the resource build has no single reader to go through,
so trackReads( step, { complete: true } ) also sees what the step asks
the fs module for: files opened, read or probed, and directories listed
(LISTED, a listing is an input of its own). A step that starts a child
process or a worker reads what nothing here can see, so such a scope is
opaque: its reads are no complete account, and its caller keys it the
coarse way (laneMemo.mjs). A caller that can name what its child reads
runs it under runDeclared instead: the named paths are reads of every
enclosing complete scope, and the child leaves them complete (#5204 item
11: four lanes went opaque for a converter they started).

Scopes nest. A read counts for its own scope and every enclosing one, so
a lane depends on what the actions inside it read too. Reads that only
the fs hooks saw go to the complete scopes alone: an action names what
it read through its readers, and refuses a read outside its roots.

The scope is an AsyncLocalStorage, so steps running at once each collect
their own reads. Outside a scope noteRead does nothing: a reader shared
with untracked steps costs one lookup.

A probe counts as a read. A step that chose a file because another was
missing (a fallback name tried after the first) depends on that absence, and
the record keeps the missing file as the "missing" digest
(action.mjs MISSING_DIGEST), so its later appearance misses.

===========================================================================
*/
import { AsyncLocalStorage } from "node:async_hooks";
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import workerThreads from "node:worker_threads";
import { insideContentCache } from "../../lib/generatedRoot.mjs";
import { STATE_FOLDER } from "../../lib/stateLayout.mjs";

const scope = new AsyncLocalStorage();

// The prefix a directory listing carries in a complete scope's reads.
export const LISTED = "list:";
// The prefix a game file carries in every scope's reads: a game path read
// through gameTree.mjs ("game:Media/<folded path>"), keyed by the bytes the
// layer that holds it gives, not by the archive file around them.
export const GAME_READ = "game:";
// The prefix a build setting carries in every scope's reads: a read made
// through buildSettings.mjs ("setting:flag SRO_X", "setting:deployed
// SRO_X"), keyed by its answer in the build's settings document, so a
// lane reruns when a setting it read answers otherwise and never for one
// it only spells.
export const SETTING_READ = "setting:";
// The prefix the Python toolchain carries in every scope's reads: a child
// started through declaredPython.mjs ("toolchain:PIL,fontTools,pefile"),
// keyed by the interpreter's and those modules' versions (pythonRun.mjs
// pythonToolchain). A Pillow upgrade moves no file, yet changes what a
// child writes; graph actions key it in their code hash (store.mjs), and
// a lane keys it here (#5431).
export const TOOLCHAIN_READ = "toolchain:";
// The prefix a variant build's record answer carries in every scope's
// reads ("variant:<variant>|argument:vsro", "variant:<variant>|generation"),
// keyed by the answer (treeIdentity.mjs variantAnswer). The records behind
// it also hold what no reader asked: the stamp the variant code digest and
// every setting's answer, the content index every directory's time. Read
// whole, the stamp reran the world lane for every variant code or setting
// move (the a7853bdfe rehearsal).
export const VARIANT_READ = "variant:";
// The variable naming the file a process appends its setting reads to
// (heardSettings.mjs, build_env.py HEARD_ENV): a child whose environment
// names a live sink is heard by the process that started it.
export const HEARD_ENV = "SRO_SETTINGS_HEARD";
// The kinds of read named by what they mean rather than by a path.
const NAMED_READS = Object.freeze( [ GAME_READ, SETTING_READ, TOOLCHAIN_READ, VARIANT_READ ] );

// The fs entry points that read or stat a path (first argument), those
// that only ask whether it is there, and those that list a directory.
// open is a read only when its flags are.
const FILE_READERS = [ "readFile", "readFileSync", "createReadStream", "stat", "statSync", "lstat", "lstatSync" ];
const FILE_PROBES = [ "access", "accessSync", "exists", "existsSync" ];
const OPENERS = [ "open", "openSync" ];
const LISTERS = [ "readdir", "readdirSync", "opendir", "opendirSync" ];
const PROMISE_FILE_READERS = [ "readFile", "stat", "lstat" ];
const PROMISE_FILE_PROBES = [ "access" ];
// The build-state folder as a path segment: whether a file there exists
// is never a step's input (probed).
const STATE_SEGMENT = `${path.sep}${STATE_FOLDER}${path.sep}`;
const PROMISE_LISTERS = [ "readdir", "opendir" ];
// What reads beyond the fs hooks' sight.
const SPAWNERS = [ "spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork" ];

let hooksInstalled = false;
// The sinks this process collects setting reads from (openHearingSink).
const liveSinks = new Set();

/*
================
trackReads

Runs step() and returns { result, reads, opaque }: every file noted while
it ran (and, with complete, every path the fs hooks saw, listings as
LISTED + directory), as absolute paths. opaque names what made a
complete scope's account partial (a child process, a worker), else is
undefined.
================
*/
export async function trackReads( step, { complete = false } = {} ) {
	if ( complete ) installReadHooks();
	const frame = { reads: new Set(), complete, opaque: undefined, parent: scope.getStore() };
	const result = await scope.run( frame, step );
	return { result, reads: frame.reads, opaque: frame.opaque };
}

/*
================
hearSettings

Runs step() and returns { result, settings, unheard }: every setting
read noted while it ran (without the SETTING_READ prefix), and unheard,
the first reason that account may be partial: a child process or worker
whose environment names no live sink (openHearingSink), whose setting
reads would reach nobody, or one noted by markUnheard.
================
*/
export async function hearSettings( step ) {
	installReadHooks();
	const frame = { reads: new Set(), complete: false, opaque: undefined, parent: scope.getStore(), hears: true };
	const result = await scope.run( frame, step );
	const settings = [ ...frame.reads ].filter( read => read.startsWith( SETTING_READ ) ).map( read =>
		read.slice( SETTING_READ.length )
	);
	return { result, settings: settings.sort(), unheard: frame.unheard };
}

/*
================
markUnheard

The hearing scopes around this point cannot account for every setting
read (a replayed lane keyed on every answer): reason says why.
================
*/
export function markUnheard( reason ) {
	for ( let frame = scope.getStore(); frame; frame = frame.parent ) {
		if ( frame.hears ) frame.unheard ??= reason;
	}
}

/*
================
openHearingSink

A sink file this process reads back (heardSettings.mjs): a child whose
environment names it is heard.
================
*/
export function openHearingSink( sink ) {
	liveSinks.add( sink );
}

/*
================
closeHearingSink
================
*/
export function closeHearingSink( sink ) {
	liveSinks.delete( sink );
}

/*
================
noteChild

A child process or worker started inside a scope: complete scopes go
opaque (noteOpaque), and hearing scopes cannot hear it unless its
environment names a live sink.
================
*/
function noteChild( reason, env ) {
	noteOpaque( reason );
	if ( liveSinks.has( (env ?? process.env)[HEARD_ENV] ) ) return;
	markUnheard( `${reason} with no hearing sink` );
}

/*
================
spawnEnv

The environment a child_process call gives its child: the env of its
options (the last plain object argument), else undefined (inherited).
================
*/
function spawnEnv( args ) {
	const options = args.findLast( arg => arg !== null && typeof arg === "object" && !Array.isArray( arg ) );
	return options?.env;
}

/*
================
untracked

Runs step() outside every read scope, so nothing it reads is an input of
the step that called it. Only for state that speeds a build up and
never decides its bytes: a hash cache whose every answer is checked
against the file's size and mtime. Recorded as an input, such a file
staled its reader whenever the build itself rewrote it.
================
*/
export function untracked( step ) {
	return scope.exit( step );
}

/*
================
noteRead

Called by a reader with a file it opened or probed: a read of every
enclosing scope.
================
*/
export function noteRead( file ) {
	const resolved = path.resolve( file );
	if ( insideContentCache( resolved ) ) return;
	for ( let frame = scope.getStore(); frame; frame = frame.parent ) frame.reads.add( resolved );
}

/*
================
noteGameRead

Called by the game tree with the game path it read or probed (archive
name, then the folded path inside): a read of every enclosing scope. The
archive file itself is opened untracked (gameTree.mjs), so a step depends
on the entries it read, not on the whole archive.
================
*/
export function noteGameRead( gamePath ) {
	for ( let frame = scope.getStore(); frame; frame = frame.parent ) frame.reads.add( GAME_READ + gamePath );
}

/*
================
noteSettingRead

Called by heardSettings.mjs with a setting read ("flag SRO_X"): a read
of every enclosing scope.
================
*/
export function noteSettingRead( read ) {
	for ( let frame = scope.getStore(); frame; frame = frame.parent ) frame.reads.add( SETTING_READ + read );
}

/*
================
noteToolchainRead

Called by declaredPython.mjs with the modules its child imports, joined
by commas: a read of every enclosing scope.
================
*/
export function noteToolchainRead( modules ) {
	for ( let frame = scope.getStore(); frame; frame = frame.parent ) frame.reads.add( TOOLCHAIN_READ + modules );
}

/*
================
noteVariantRead

Called by treeIdentity.mjs with one variant record question it answered
("<variant>|argument:vsro"): a read of every enclosing scope.
================
*/
export function noteVariantRead( read ) {
	for ( let frame = scope.getStore(); frame; frame = frame.parent ) frame.reads.add( VARIANT_READ + read );
}

/*
================
isNamedRead

Whether a read names a meaning (a game entry, a setting, the toolchain)
rather than a path: such a read stays as it is through every key and
root, and is digested by what it names (readDigests.mjs).
================
*/
export function isNamedRead( read ) {
	return NAMED_READS.some( prefix => read.startsWith( prefix ) );
}

/*
================
replayReads

Replays the reads a trackReads scope returned (a cached load shared by
several actions) into every enclosing scope, each as what it is: a game
read stays a game path, a listing a listing, a file a file. Through
noteRead the first two would resolve as files named "game:..." and
"list:..." under the working folder.
================
*/
export function replayReads( reads ) {
	for ( const read of reads ) {
		if ( read.startsWith( GAME_READ ) ) noteGameRead( read.slice( GAME_READ.length ) );
		else if ( read.startsWith( SETTING_READ ) ) noteSettingRead( read.slice( SETTING_READ.length ) );
		else if ( read.startsWith( TOOLCHAIN_READ ) ) noteToolchainRead( read.slice( TOOLCHAIN_READ.length ) );
		else if ( read.startsWith( VARIANT_READ ) ) noteVariantRead( read.slice( VARIANT_READ.length ) );
		else if ( read.startsWith( LISTED ) ) noteHooked( read );
		else noteRead( read );
	}
}

/*
================
runDeclared

Runs step(), whose child processes read only what options declare:
reads (files) and listings (directories). Those are reads of every
enclosing complete scope, and a child process or worker started inside
does not make those scopes opaque, since the declaration is its account.
contain: false declares the reads but lets a child's opacity through (a
graph action that discovers its reads cannot vouch for its child's). An
undeclared read of the child is the caller's bug, as an undeclared action
input is (action.mjs).
================
*/
/**
 * @template T
 * @param {() => T | Promise<T>} step
 * @param {{ reads?: string[], listings?: string[], contain?: boolean }} [declared]
 * @returns {Promise<T>}
 */
export async function runDeclared( step, { reads = [], listings = [], contain = true } = {} ) {
	for ( const file of reads ) noteHooked( path.resolve( file ) );
	for ( const directory of listings ) noteHooked( LISTED + path.resolve( directory ) );
	const frame = { reads: new Set(), complete: false, opaque: undefined, parent: scope.getStore(), contains: contain };
	return scope.run( frame, step );
}

/*
================
noteHooked

A path the fs hooks saw (a listing as LISTED + directory): a read of
every enclosing complete scope, unless it lies in a content cache, whose
files are no step's inputs (generatedRoot.mjs insideContentCache).
================
*/
function noteHooked( entry ) {
	const file = entry.startsWith( LISTED ) ? entry.slice( LISTED.length ) : entry;
	if ( insideContentCache( file ) ) return;
	for ( let frame = scope.getStore(); frame; frame = frame.parent ) {
		if ( frame.complete ) frame.reads.add( entry );
	}
}

/*
================
noteOpaque
================
*/
function noteOpaque( reason ) {
	for ( let frame = scope.getStore(); frame; frame = frame.parent ) {
		// A declared step vouches for its children (runDeclared).
		if ( frame.contains ) return;
		if ( frame.complete ) frame.opaque ??= reason;
	}
}

/*
================
pathArgument

The absolute path an fs call names, or undefined for a descriptor, a
URL that is not a file, or anything else.
================
*/
function pathArgument( target ) {
	if ( typeof target === "string" ) return path.resolve( target );
	if ( Buffer.isBuffer( target ) ) return path.resolve( target.toString() );
	if ( target instanceof URL && target.protocol === "file:" ) {
		return path.resolve( decodeURIComponent( target.pathname.replace( /^\/(?=[A-Za-z]:)/, "" ) ) );
	}
	return undefined;
}

/*
================
readsFlags

Whether open's flags only read: no flags, "r", "rs" or the O_RDONLY bits.
================
*/
function readsFlags( flags ) {
	if ( flags === undefined || flags === null ) return true;
	if ( typeof flags === "number" ) return (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) === 0;
	return /^r[s]?$/.test( String( flags ) );
}

/*
================
wrap

Replaces owner[name] with a function that notes its call, then calls the
original. A hook never changes what the call does or returns.
================
*/
function wrap( owner, name, note ) {
	const original = owner[name];
	if ( typeof original !== "function" ) return;
	owner[name] = function( ...args ) {
		if ( scope.getStore() ) note( args );
		return original.apply( this, args );
	};
}

/*
================
installReadHooks

Once per process: the fs, fs.promises, child_process and worker_threads
hooks complete scopes see through. Outside a scope each costs one lookup.
================
*/
function installReadHooks() {
	if ( hooksInstalled ) return;
	hooksInstalled = true;
	const file = ( [target] ) => {
		const resolved = pathArgument( target );
		if ( resolved ) noteHooked( resolved );
	};
	// Whether a build-state file exists says where state lives, not what a
	// step builds: lib/stateLayout.mjs statePath probes each entry's role
	// folder and its old flat place, and recorded as reads those probes
	// made three state caches inputs of the outdoor lane, which reran its
	// 105 s pass whenever any of them was saved (ops #625). A read of a
	// state file's bytes is still a read.
	const probed = ( [target] ) => {
		const resolved = pathArgument( target );
		if ( resolved && !resolved.includes( STATE_SEGMENT ) ) noteHooked( resolved );
	};
	const opened = ( [target, flags] ) => {
		if ( readsFlags( flags ) ) file( [ target ] );
	};
	const listed = ( [target] ) => {
		const resolved = pathArgument( target );
		if ( resolved ) noteHooked( LISTED + resolved );
	};
	for ( const name of FILE_READERS ) wrap( fs, name, file );
	for ( const name of FILE_PROBES ) wrap( fs, name, probed );
	for ( const name of PROMISE_FILE_PROBES ) wrap( fs.promises, name, probed );
	for ( const name of OPENERS ) wrap( fs, name, opened );
	for ( const name of LISTERS ) wrap( fs, name, listed );
	for ( const name of PROMISE_FILE_READERS ) wrap( fs.promises, name, file );
	wrap( fs.promises, "open", opened );
	for ( const name of PROMISE_LISTERS ) wrap( fs.promises, name, listed );
	for ( const name of SPAWNERS ) {
		wrap( childProcess, name, args => noteChild( `child process (${name})`, spawnEnv( args ) ) );
	}
	const Worker = workerThreads.Worker;
	workerThreads.Worker = class extends Worker {
		constructor( filename, options ) {
			// SHARE_ENV (a symbol) shares this process's environment.
			const env = typeof options?.env === "object" ? options.env : undefined;
			if ( scope.getStore() ) noteChild( "worker thread", env );
			super( filename, options );
		}
	};
	// ESM named imports of the built-ins see the hooks too.
	syncBuiltinESMExports();
}
