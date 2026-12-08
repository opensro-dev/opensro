/*
===========================================================================

replay.mjs - replay one presentation session through one tree

Usage: node replay.mjs ROOT SESSION OUT [--gpu-bones] [--draw-state] [--slots]

ROOT is a repository checkout (any worktree or copy whose generated root
resolves); SESSION a session file from scenarios.mjs (.json or .json.gz);
OUT the NDJSON the frames are written to, one line per frame as its change
from the frame before (frame-delta.mjs), gzipped when it ends in .gz.
Compare two outputs with diff.mjs.

--gpu-bones replays as a browser with WebGPU does: the GPU skeleton pass
takes every sample, so a clocked pose keeps its revision across frames.
--draw-state adds each frame's drawn-state digest (draw-shadow.mjs): what
the GPU would hold for the output draws. A change that skips redundant
work must replay equal with both flags on, where the work it skips exists.
--slots publishes through the renderer's slot table (#6049 S3) instead
of the actor list; the recorded frame is the same either way.

The replay runs ROOT's character presentation (harness.mjs) and prints
the frame count, the run time and any renderer port member the
presentation read that the harness does not provide.

===========================================================================
*/
import { createWriteStream, readFileSync } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import { gunzipSync, createGzip } from "node:zlib";
import { createPresentationHarness } from "./harness.mjs";
import { frameDelta } from "./frame-delta.mjs";

const USAGE = "usage: node replay.mjs ROOT SESSION OUT [--gpu-bones] [--draw-state] [--slots]";
// The flags replay.mjs takes, and the harness option each sets.
const FLAGS = { "--gpu-bones": "gpuBones", "--draw-state": "drawState", "--slots": "slots" };
const PROGRESS_FRAMES = 600;

/*
================
readSession
================
*/
export function readSession( file ) {
	const bytes = readFileSync( file );
	return JSON.parse( (file.endsWith( ".gz" ) ? gunzipSync( bytes ) : bytes).toString( "utf8" ) );
}

/*
================
openOutput

A line sink with backpressure; gzip when the name says so.
================
*/
function openOutput( file ) {
	const sink = createWriteStream( file );
	const stream = file.endsWith( ".gz" ) ? createGzip() : sink;
	if ( stream !== sink ) stream.pipe( sink );
	return {
		/*
		================
		write
		================
		*/
		async write( line ) {
			if ( !stream.write( line + "\n" ) ) await once( stream, "drain" );
		},
		/*
		================
		close
		================
		*/
		async close() {
			stream.end();
			await once( sink, "close" );
		}
	};
}

/*
================
main
================
*/
async function main( argv ) {
	const files = argv.filter( arg => !arg.startsWith( "--" ) ), flags = argv.filter( arg => arg.startsWith( "--" ) );
	if ( files.length !== 3 || flags.some( flag => !FLAGS[flag] ) ) {
		console.error( USAGE );
		process.exit( 2 );
	}
	const [root, sessionFile, outFile] = files.map( value => path.resolve( value ) );
	const options = Object.fromEntries( flags.map( flag => [ FLAGS[flag], true ] ) );
	const session = readSession( sessionFile );
	const started = process.hrtime.bigint();
	const harness = await createPresentationHarness( root, session, options );
	const output = openOutput( outFile );
	try {
		let previous = null;
		for ( let index = 0; index < harness.frames; index++ ) {
			const frame = harness.step( index );
			await output.write( JSON.stringify( frameDelta( previous, frame ) ) );
			previous = frame;
			if ( index % PROGRESS_FRAMES === PROGRESS_FRAMES - 1 ) console.error( `${index + 1} / ${harness.frames}` );
		}
	} finally {
		harness.dispose();
		await output.close();
	}
	const seconds = Number( process.hrtime.bigint() - started ) / 1e9;
	console.log( `${session.name}: ${harness.frames} frames in ${seconds.toFixed( 1 )} s -> ${outFile}` );
	if ( harness.missing.size ) {
		console.error( `renderer members not provided: ${[ ...harness.missing ].join( ", " )}` );
	}
}

await main( process.argv.slice( 2 ) );
