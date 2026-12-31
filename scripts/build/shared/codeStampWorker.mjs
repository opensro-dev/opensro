/*
===========================================================================

codeStampWorker.mjs - one Node process answering a build's code stamps

The variant runner asked codeStamp.mjs for a closure once a step, and each
ask started Node and loaded the stamp modules again: 0.30 s of a 0.47 s
answer, before any file was read. This worker loads them once and answers
JSON lines on stdin, { export, args } each, with { ok, value } or
{ ok: false, error } on stdout, in order. The modules keep each source
file's text and parse while the file is unchanged (sourceText.mjs), so a
later ask reads only what moved. The worker ends when stdin closes.

It serves the exports variant_stamp.py asks for, by a table: a namespace
import dispatched by name took codeStamp.mjs whole into every key that
reaches this worker, so an unused export there moved them.

===========================================================================
*/
import { createInterface } from "node:readline";
import { codeClosure, codeHash, moduleClosureKeys } from "./codeStamp.mjs";
import { sourceCounts } from "./sourceText.mjs";

// The codeStamp exports a caller may ask for by name (variant_stamp.py
// code_stamp).
const SERVED = Object.freeze( { codeClosure, codeHash, moduleClosureKeys } );

/*
================
endOnClosedOutput

A parent that stops the build (a deadline stop, a closed pipe) can close
this worker's output while an answer is in flight. A closed pipe ends the
worker quietly; any other write fault is reported and fails it.
================
*/
function endOnClosedOutput( error ) {
	if ( error?.code === "EPIPE" ) process.exit( 0 );
	console.error( error );
	process.exit( 1 );
}

process.stdout.on( "error", endOnClosedOutput );

const lines = createInterface( { input: process.stdin, crlfDelay: Infinity } );
for await ( const line of lines ) {
	if ( line.trim() === "" ) continue;
	let reply;
	try {
		const { export: name, args } = JSON.parse( line );
		if ( !Object.hasOwn( SERVED, name ) ) throw new Error( `codeStampWorker serves no export ${name}` );
		// JSON has no undefined: a null argument takes the export's default
		// (the repository root when the caller names none).
		const value = await SERVED[name]( ...args.map( ( value ) => value ?? undefined ) );
		reply = { ok: true, value, counts: { ...sourceCounts } };
	} catch ( error ) {
		reply = { ok: false, error: String( error?.stack ?? error ) };
	}
	process.stdout.write( JSON.stringify( reply ) + "\n" );
}
