/*
===========================================================================

run-test-files.mjs - test files one after another, each under a deadline

node:test's own timeout does not hold a whole file: one that leaves a timer
or a browser open keeps its process, and every file after it waits. Here
each file is its own process, and this one ends it.

===========================================================================
*/
import { spawn } from "node:child_process";
import path from "node:path";

/*
================
runFile

One file in its own process, killed after limitMs. Null when it passed,
else why not. A browser it started ends with it: Playwright drives Chrome
over a pipe, and Chrome quits when the pipe closes. Node marks a test's own
children with NODE_TEST_CONTEXT, and a file that inherits it reports to that
test instead of printing its result.
================
*/
function runFile( file, limitMs ) {
	const { NODE_TEST_CONTEXT: _, ...env } = process.env;
	return new Promise( ( resolve, reject ) => {
		const child = spawn( process.execPath, [ "--test-reporter=spec", file ], {
			env,
			stdio: "inherit",
			timeout: limitMs,
			killSignal: "SIGKILL"
		} );
		child.on( "error", reject );
		child.on( "exit", ( code, signal ) => {
			if ( code === 0 ) resolve( null );
			else resolve( signal ? `stopped after ${limitMs / 1000} s (${signal})` : `exit code ${code}` );
		} );
	} );
}

/*
================
runTestFiles

Every file in turn, whatever the ones before it did. Returns the failed
ones, each with its reason.
================
*/
export async function runTestFiles( files, limitMs ) {
	const failed = [];
	for ( const file of files ) {
		const reason = await runFile( file, limitMs );
		if ( reason ) failed.push( { name: path.basename( file ), reason } );
	}
	return failed;
}
