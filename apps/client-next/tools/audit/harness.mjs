/*
===========================================================================

harness.mjs - what every parity audit shares

Each audit in this folder (audio, bsr, effects, retail-panels) takes a
census of one published surface against its native source and writes a
report under temp/artifacts/<name>. This module owns what they share: the
report folder, the digest, loading a client source module the way Node
runs it (type stripping through tests/helpers/native-source-loader.mjs,
never a private esbuild bundle that could drift from what ships), running
a verification check with its log, asking a native oracle (tools/native)
for its answer to a check's cases, and writing the report.

===========================================================================
*/

import "../../tests/helpers/native-source-loader.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pythonEnvironment, pythonExecutable, pythonScriptArgs } from "../../../../scripts/build/shared/pythonRun.mjs";

export const CLIENT_ROOT = path.resolve( import.meta.dirname, "..", ".." );

const ARTIFACTS = "temp/artifacts";
const CHECK_TIMEOUT_MS = 120000;
// A native oracle runs the original bytes over a check's cases under Unicorn.
const ORACLE_TIMEOUT_MS = 60000;

/*
================
sha256
================
*/
export function sha256( bytes ) {
	return createHash( "sha256" ).update( bytes ).digest( "hex" );
}

/*
================
reportFolder

temp/artifacts/<name> under the client, created.
================
*/
export function reportFolder( name ) {
	const folder = path.join( CLIENT_ROOT, ARTIFACTS, name );
	fs.mkdirSync( folder, { recursive: true } );
	return folder;
}

/*
================
loadClientModule

Imports a client source module (a path relative to the client) as the
production code is: the audit reads the shipped catalogs and decoders,
never a copy of them.
================
*/
export function loadClientModule( relative ) {
	return import( pathToFileURL( path.join( CLIENT_ROOT, relative ) ).href );
}

/*
================
runCheck

Runs one verification step from the client root: a Node script or test
list, or a Python validator through pythonRun's interpreter and
PYTHONPATH. Its output goes to <folder>/<log> when both are given.
================
*/
export function runCheck( { args, python = false, folder, log } ) {
	const runner = python ? pythonExecutable() : { command: process.execPath, args: [] };
	// A scripts/ Python module runs through core/run.py (pythonScriptArgs).
	const checkArgs = python ? pythonScriptArgs( args ) : args;
	const result = spawnSync( runner.command, [ ...runner.args, ...checkArgs ], {
		cwd: CLIENT_ROOT,
		env: python ? pythonEnvironment() : process.env,
		encoding: "utf8",
		timeout: CHECK_TIMEOUT_MS,
		windowsHide: true
	} );
	const output = (result.stdout ?? "") + (result.stderr ?? "");
	if ( folder && log ) fs.writeFileSync( path.join( folder, log ), output );
	return {
		command: [ runner.command, ...runner.args, ...checkArgs ],
		exit: result.status,
		error: result.error?.message,
		output
	};
}

/*
================
runOracle

Runs one tools/native Python oracle from the client root with input as
JSON on stdin and returns its stdout parsed. A failed oracle throws with
its stderr: a check without its oracle's answer proves nothing.
================
*/
export function runOracle( script, input, args = [] ) {
	const runner = pythonExecutable();
	const result = spawnSync( runner.command, [ ...runner.args, script, ...args ], {
		cwd: CLIENT_ROOT,
		input: JSON.stringify( input ),
		encoding: "utf8",
		timeout: ORACLE_TIMEOUT_MS,
		windowsHide: true
	} );
	if ( result.status !== 0 ) throw new Error( script + ": " + (result.error?.message ?? result.stderr) );
	return JSON.parse( result.stdout );
}

/*
================
writeReport

Writes the report as indented JSON and returns its path.
================
*/
export function writeReport( folder, report, fileName = "report.json" ) {
	const destination = path.join( folder, fileName );
	fs.writeFileSync( destination, JSON.stringify( report, null, 2 ) + "\n" );
	return destination;
}
