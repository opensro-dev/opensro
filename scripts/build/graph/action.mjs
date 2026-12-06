/*
===========================================================================

action.mjs - one build step as a content-addressed action

An action is a build step that says what it reads and what it writes:

	name        a stable label (logs, the record), not part of the key
	inputRoot   the folder its inputs are named against
	inputs      input files, relative to inputRoot
	outputRoot  the folder its outputs are written under
	outputs     output files, relative to outputRoot
	code        entry files whose code closure runs it (codeStamp.mjs)
	env         names of the environment variables that change its output
	params      plain JSON values that change its output
	deps        names of the actions whose outputs it reads
	link        materialize outputs as hard links (see store.mjs)
	discoverRoots  { name: folder }: the trees a step that finds its own
	            inputs while it runs may read (reads.mjs); see below
	run         async ( context ) => writes every declared output

The key is the sha256 over the input bytes (by relative name), the code
closure hashes, the named environment values and the params. Paths are
named relative to their roots, so an action keyed in one worktree hits in
another, and outputs materialize under whichever outputRoot asks for them.
Freshness is content, never mtime: a checkout or a rewrite that only
touches a file's time keeps its key (the file hash cache re-reads it and
finds the same bytes), a one-byte change misses.

What the key cannot see is the caller's to declare: a file the step reads
but does not list, a variable it reads but does not name. An undeclared
read is the stale-reuse bug this exists to prevent, as codeStamp.mjs's
closure rule says for code.

A step whose inputs are only known once it runs (a model that reads the
files its BSR lists) declares discoverRoots instead of listing them. Its
key covers what it does declare; the files it read are recorded beside
its outputs, named by root and relative path, and the record is reused
only while each still holds the recorded bytes (store.mjs readRecord).
A discovered read outside every root fails the step: a path the record
cannot name in another worktree could not be checked there.

===========================================================================
*/
import path from "node:path";
import { compareDigestPairs } from "../shared/codeStamp.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { GAME_READ, SETTING_READ, VARIANT_READ, TOOLCHAIN_READ } from "./reads.mjs";

const ACTION_KEY_FORMAT = "sro-action-key";
// v2: inputs by relative name, code closures, params. v1 also keyed the
// raw values of declared variables; a setting is heard from the action's
// reads instead (SETTING_ROOT), and no action declared one (#5412).
const ACTION_KEY_VERSION = 2;
// A missing input is keyed as this digest, so its later appearance misses.
export const MISSING_DIGEST = "missing";
// The root a discovered game read is recorded under (discoveredName).
export const GAME_ROOT = "game";
// The root a discovered setting read is recorded under (discoveredName).
export const SETTING_ROOT = "setting";
// The root a discovered toolchain read is recorded under (discoveredName).
export const TOOLCHAIN_ROOT = "toolchain";
// The root a discovered variant record read is recorded under (discoveredName).
export const VARIANT_ROOT = "variant";
// Each named read kind (reads.mjs) and the root an action records it under.
const NAMED_ROOTS = Object.freeze( [
	[ GAME_READ, GAME_ROOT ],
	[ SETTING_READ, SETTING_ROOT ],
	[ TOOLCHAIN_READ, TOOLCHAIN_ROOT ],
	[ VARIANT_READ, VARIANT_ROOT ]
] );

/*
================
defineAction

Checks an action's shape and returns it with every list normalized
(relative names in forward-slash form, sorted, unique). A name that
leaves its root is refused: the key could not tell it from another
worktree's file of the same name.
================
*/
export function defineAction( spec ) {
	if ( !spec || typeof spec.name !== "string" || !spec.name ) throw new Error( "an action needs a name" );
	if ( typeof spec.run !== "function" ) throw new Error( `action ${spec.name}: run must be a function` );
	if ( !spec.outputRoot ) throw new Error( `action ${spec.name}: an outputRoot is required` );
	const outputs = relativeNames( spec.name, "output", spec.outputs ?? [] );
	if ( outputs.length === 0 ) throw new Error( `action ${spec.name}: declares no outputs` );
	const inputs = relativeNames( spec.name, "input", spec.inputs ?? [] );
	if ( inputs.length > 0 && !spec.inputRoot ) throw new Error( `action ${spec.name}: inputs need an inputRoot` );
	if ( spec.env !== undefined ) {
		throw new Error( `action ${spec.name}: declares env; a setting it reads is heard and keyed, read it instead` );
	}
	return {
		name: spec.name,
		inputRoot: spec.inputRoot ? path.resolve( spec.inputRoot ) : undefined,
		inputs,
		outputRoot: path.resolve( spec.outputRoot ),
		outputs,
		code: [ ...new Set( (spec.code ?? []).map( entry => path.resolve( entry ) ) ) ].sort(),
		params: spec.params ?? null,
		deps: [ ...new Set( spec.deps ?? [] ) ],
		link: spec.link === true,
		discoverRoots: discoverRoots( spec.name, spec.discoverRoots ),
		run: spec.run
	};
}

/*
================
discoverRoots

The named trees a step may discover reads in, as absolute folders; null
when the step declares none.
================
*/
function discoverRoots( name, roots ) {
	if ( roots === undefined || roots === null ) return null;
	const entries = Object.entries( roots );
	if ( entries.length === 0 ) throw new Error( `action ${name}: discoverRoots names no root` );
	return Object.freeze( Object.fromEntries( entries.map( ( [root, folder] ) => {
		if ( typeof folder !== "string" || !folder ) {
			throw new Error( `action ${name}: discover root ${root} has no folder` );
		}
		return [ root, path.resolve( folder ) ];
	} ) ) );
}

/*
================
namedRead

The named read a discovered [root, name] records (NAMED_ROOTS), or
undefined for a root of files.
================
*/
export function namedRead( root, name ) {
	const named = NAMED_ROOTS.find( ( [, kind] ) => kind === root );
	return named ? named[0] + name : undefined;
}

/*
================
discoveredRead

The read a recorded [root, name] stands for, as its run noted it: a
named read (game, setting, toolchain, variant) or the file under the
action's root; undefined for a root the action no longer names.
================
*/
export function discoveredRead( action, root, name ) {
	const named = namedRead( root, name );
	if ( named ) return named;
	const folder = action.discoverRoots?.[root];
	return folder ? path.join( folder, ...name.split( "/" ) ) : undefined;
}

/*
================
discoveredName

A discovered read as [root, relative name], or null when it lies outside
every root of the action. A game read (reads.mjs GAME_READ) is
[GAME_ROOT, its canonical game path] in every action: the game tree is
every step's to read, by entry. A setting read is [SETTING_ROOT, the
read] the same way: every step may read the build's settings. A toolchain
read is [TOOLCHAIN_ROOT, its modules], a variant record answer
[VARIANT_ROOT, "<variant>|<question>"] (NAMED_ROOTS).
================
*/
export function discoveredName( action, file ) {
	for ( const [prefix, root] of NAMED_ROOTS ) {
		if ( file.startsWith( prefix ) ) return [ root, file.slice( prefix.length ) ];
	}
	const absolute = path.resolve( file );
	for ( const [root, folder] of Object.entries( action.discoverRoots ?? {} ) ) {
		const relative = path.relative( folder, absolute );
		if ( relative && !relative.startsWith( ".." ) && !path.isAbsolute( relative ) ) {
			return [ root, relative.split( path.sep ).join( "/" ) ];
		}
	}
	return null;
}

/*
================
relativeNames
================
*/
function relativeNames( name, kind, list ) {
	const names = new Set();
	for ( const entry of list ) {
		const normalized = path.posix.normalize( String( entry ).replaceAll( "\\", "/" ) );
		if ( !normalized || normalized === "." || normalized.startsWith( "../" ) || path.isAbsolute( normalized ) ) {
			throw new Error( `action ${name}: ${kind} "${entry}" must be a name inside its root` );
		}
		names.add( normalized );
	}
	return [ ...names ].sort();
}

/*
================
inputPath / outputPath
================
*/
export function inputPath( action, name ) {
	return path.join( action.inputRoot, ...name.split( "/" ) );
}

export function outputPath( action, name, outputRoot = action.outputRoot ) {
	return path.join( outputRoot, ...name.split( "/" ) );
}

/*
================
actionKey

The action's key. hashInput( absolutePath ) returns a file's sha256 or
undefined when it is missing (store.mjs passes the file hash cache);
codeHashOf( entry ) the entry's closure hash (codeStamp.mjs codeHash).
No environment keys it: the settings an action reads are its reads.
================
*/
export async function actionKey( action, { hashInput, codeHashOf } ) {
	const inputs = [];
	for ( const name of action.inputs ) {
		inputs.push( [ name, (await hashInput( inputPath( action, name ) )) ?? MISSING_DIGEST ] );
	}
	const code = [];
	for ( const entry of action.code ) code.push( await codeHashOf( entry ) );
	return sha256Hex( JSON.stringify( {
		format: ACTION_KEY_FORMAT,
		version: ACTION_KEY_VERSION,
		inputs,
		code,
		params: action.params,
		outputs: action.outputs
	} ) );
}

/*
================
actionKeyParts

The parts actionKey hashes, kept instead of hashed: every input's digest
by name, every code entry's closure hash, the digest of each file those
closures counted (codeDigestsOf, codeStamp.mjs codeFileDigests) and the
params. A record stores them beside its key (store.mjs storeOutputs), so
when a rerun writes the bytes the store already held, the waste report
(graph/wasteReport.mjs) can name the part that moved; until now the
record kept only the hash, and each moved part was traced by hand.
================
*/
export async function actionKeyParts( action, { hashInput, codeHashOf, codeDigestsOf } ) {
	const inputs = [];
	for ( const name of action.inputs ) {
		inputs.push( [ name, (await hashInput( inputPath( action, name ) )) ?? MISSING_DIGEST ] );
	}
	const code = [];
	const filesByName = new Map();
	for ( const entry of action.code ) {
		code.push( [ entry, await codeHashOf( entry ) ] );
		for ( const [file, digest] of await codeDigestsOf( entry ) ) filesByName.set( file, digest );
	}
	const codeFiles = [ ...filesByName ].sort( compareDigestPairs );
	return { inputs, code, codeFiles, params: action.params };
}
