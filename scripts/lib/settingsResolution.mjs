/*
===========================================================================

settingsResolution.mjs - load and memoize the Python settings document

Asset lanes depend on the answers through buildSettings.mjs. This module
owns only how the document is obtained, including the test runner hooks.
Keep all interpretation and read tracking in the public reader.

===========================================================================
*/
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serverSourceRoot } from "../build/world/paths.mjs";
import { pythonEnvironment, pythonExecutable } from "../build/shared/pythonRun.mjs";
import { untracked } from "../build/graph/reads.mjs";

// The one resolver, run through the scripts runner (build_env.main).
const RESOLVER = fileURLToPath( new URL( "../core/build_env.py", import.meta.url ) );
const RUNNER = fileURLToPath( new URL( "../core/run.py", import.meta.url ) );
const RESOLVE_ARGUMENT = "--resolve";
const RESOLVE_MAX_BYTES = 16 << 20;
// The settings document's format (build_env.SETTINGS_FORMAT).
const SETTINGS_FORMAT = "sro-build-settings";
// What a resolution reads of the environment: the settings' own names.
const SETTING_PREFIX = "SRO_";
// The server files a resolution reads (build_env.SHARD_PROFILE,
// SHARD_REGISTRY): a document follows their edits (environmentKey).
const SERVER_FILES = [
	path.join( "config", "shard-settings.json" ),
	path.join( "internal", "config", "shardsettings", "shardsettings.go" )
];
// The build-only table (build_env.BUILD_ROWS), read from this checkout.
export const BUILD_ROWS = fileURLToPath( new URL( "../data/build-settings.json", import.meta.url ) );
// The stamp of an absent file a resolution reads (build_env.file_stamp).
const ABSENT_STAMP = "absent";
// The documents resolved in this process, by the variables they read.
const documents = new Map();

/*
================
resolvedSettings

Record the answer even on a memo hit. Document readers depend on
every setting. The runner cannot reproduce a fixture environment.
================
*/
export function resolvedSettings( env, read ) {
	const recorder = globalThis[Symbol.for( "sro.testInputs" )];
	if ( recorder && env !== process.env ) recorder.uncacheable( "explicit settings environment" );
	const key = environmentKey( env );
	if ( !documents.has( key ) ) {
		// Only the ambient resolver has an answer the test runner can
		// reproduce. An explicit fixture environment stays opaque.
		const document = env === process.env && recorder?.resolveSettings ?
			recorder.resolveSettings( resolve ) :
			resolve( env );
		documents.set( key, document );
	}
	const document = documents.get( key );
	if ( env === process.env ) recorder?.recordSetting?.( document, read );
	return document;
}

/*
================
environmentKey

The SRO_* values of env and the sizes and times of the files a
resolution reads (the server's profile and registry, the build-only
table) as one digest, as build_env.document_key keys them. A fixture
that rewrites its registry in place resolves again; an absent file is
stamped absent, and the resolver says what it lacks.

The stamps key this process's cache only, so they are no read of the
step asking: what it depends on is each setting it reads, heard by name
(hearSetting) and keyed by its value. Seen by a lane's fs hooks
(reads.mjs), the registry's stat made every lane that read a setting
depend on the whole registry: one new flag (#5638) reran all five asset
lanes of a release rehearsal, 775 s (2026-12-05).
================
*/
function environmentKey( env ) {
	const hash = createHash( "sha256" );
	const files = [ ...SERVER_FILES.map( file => path.join( serverSourceRoot(), file ) ), BUILD_ROWS ];
	const stamps = untracked( () => files.map( fileStamp ) );
	files.forEach( ( file, index ) => hash.update( `${file}\0${stamps[index]}\n` ) );
	for ( const name of Object.keys( env ).filter( name => name.startsWith( SETTING_PREFIX ) ).sort() ) {
		hash.update( `${name}\0${env[name]}\n` );
	}
	return hash.digest( "hex" );
}

/*
================
fileStamp

One file's size and time, or ABSENT_STAMP.
================
*/
function fileStamp( file ) {
	// This stat invalidates the resolver memo. Direct test reads
	// of the registry still go through the input recorder.
	const statFile = globalThis[Symbol.for( "sro.testInputs" )]?.settingsStat ?? statSync;
	const stat = statFile( file, { throwIfNoEntry: false } );
	return stat ? `${stat.size}\0${stat.mtimeMs}` : ABSENT_STAMP;
}

/*
================
resolve

build_env.py's document for env, or the resolver's refusal.
================
*/
function resolve( env, runSync = spawnSync ) {
	const { command, args } = pythonExecutable();
	const run = runSync( command, [ ...args, RUNNER, RESOLVER, RESOLVE_ARGUMENT ], {
		encoding: "utf8",
		env: pythonEnvironment( env ),
		maxBuffer: RESOLVE_MAX_BYTES,
		windowsHide: true
	} );
	if ( run.status !== 0 ) throw new Error( `build settings: ${RESOLVER} failed: ${run.stderr || run.error}` );
	const document = JSON.parse( run.stdout );
	if ( document.format !== SETTINGS_FORMAT ) throw new Error( `build settings: unknown format ${document.format}` );
	return document;
}
