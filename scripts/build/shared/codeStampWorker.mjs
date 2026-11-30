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

===========================================================================
*/
import { createInterface } from "node:readline";
import * as stamp from "./codeStamp.mjs";
import { sourceCounts } from "./sourceText.mjs";

const lines = createInterface( { input: process.stdin, crlfDelay: Infinity } );
for await ( const line of lines ) {
	if ( line.trim() === "" ) continue;
	let reply;
	try {
		const { export: name, args } = JSON.parse( line );
		if ( typeof stamp[name] !== "function" ) throw new Error( `codeStamp has no export ${name}` );
		// JSON has no undefined: a null argument takes the export's default
		// (the repository root when the caller names none).
		const value = await stamp[name]( ...args.map( ( value ) => value ?? undefined ) );
		reply = { ok: true, value, counts: { ...sourceCounts } };
	} catch ( error ) {
		reply = { ok: false, error: String( error?.stack ?? error ) };
	}
	process.stdout.write( JSON.stringify( reply ) + "\n" );
}
