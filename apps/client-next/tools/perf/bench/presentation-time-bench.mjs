/*
===========================================================================

presentation-time-bench.mjs - the presentation's CPU time per frame, by owner

Usage:
  node tools/perf/bench/presentation-time-bench.mjs [--warmup N] [--frames N] [--seed N] [--out DIR]
       [scenario ...]

Steps census sessions (tools/perf/presentation/scenarios.mjs) through the
presentation harness with gpuBones, so CPU poses defer as in a browser
with WebGPU, CPU-profiles the measured frames with the V8 inspector and
divides each owner's inclusive time by the frames stepped:

  emitters          advanceEmitter: particle graph advance and births
  emitter sockets   holderSocket: the bone-chain settle an emitter's
                    holder pays before its socket can be read
  batch groups      prepareGroup: batch planning and row writes
  actors present    presentActors: the actor list the renderer receives
  motion present    actor-motion's per-entity present
  appearance        actor-appearance's per-entity resolve

fullplan2 P1.4 made a presentation job system conditional on profiling.
#5656 recorded this census by hand - standing at 17.6 ms/frame profiled,
2.1 of it the emitter socket settle - and found no pilot: the settle
feeds the same frame's draw, and the best replaceable candidate (the
particle graph advance, about 0.9) sits under the live 1 ms/frame bar.
This bench is that census as a command, so the ranking can be re-taken
after the P0.4 live crowd baseline instead of rebuilt by hand.

--out DIR also writes each scenario's measured frames as
DIR/<scenario>.cpuprofile, for tools/perf/analyze/profile.mjs
(--children, --lines) to read past the six owners.

Times are inflated by the profiler: read them as shares, not as live
milliseconds. The wall time per stepped frame prints beside them; the
harness records every frame's outputs as it steps, which a live frame
does not pay, so the wall is an upper bound, never the live frame.

===========================================================================
*/
import { mkdirSync, writeFileSync } from "node:fs";
import { Session } from "node:inspector";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPresentationHarness } from "../presentation/harness.mjs";
import { SCENARIOS } from "../presentation/scenarios.mjs";
import { phaseTimes } from "./ui-time-bench.mjs";

// The checkout this bench profiles (createPresentationHarness's root).
const REPO_ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../../../../.." );
// The census scenarios of #5656: a standing crowd with weapon glows, and walkers.
const DEFAULT_SCENARIOS = [ "standing", "walkers" ];
// One fixed seed: the ranking across owners is the subject, not the crowd.
const DEFAULT_SEED = 1;
// Frames stepped before profiling: standing's 200 geared players take
// about 25 session-seconds to finish resolving and decoding, and the
// recorded census profiled whole sessions. A shorter warmup reads the
// settle storm (appearance resolve dominates), not the crowd.
const DEFAULT_WARMUP_FRAMES = 1500;
// Frames profiled per scenario: about four seconds of session.
const DEFAULT_FRAMES = 240;
// Profiler sampling interval, microseconds (ui-time-bench.mjs SAMPLE_US).
const SAMPLE_US = 200;

// Each phase: its label and the profile frame that owns it, as
// "function file" (the last two path parts of the source URL,
// ui-time-bench.mjs phaseTimes).
export const PHASES = [
	[ "emitters", "advanceEmitter characters/character-emitters.ts" ],
	[ "emitter sockets", "holderSocket characters/actor-transforms.ts" ],
	[ "batch groups", "prepareGroup characters/character-draws.ts" ],
	[ "actors present", "presentActors characters/characters.ts" ],
	[ "motion present", "present characters/actor-motion.ts" ],
	[ "appearance resolve", "resolve characters/actor-appearance.ts" ]
];

/*
================
parseArgs
================
*/
export function parseArgs( argv ) {
	const options = {
		warmup: DEFAULT_WARMUP_FRAMES,
		frames: DEFAULT_FRAMES,
		seed: DEFAULT_SEED,
		out: "",
		scenarios: []
	};
	for ( let i = 0; i < argv.length; i++ ) {
		if ( argv[i] === "--warmup" ) options.warmup = Number( argv[++i] );
		else if ( argv[i] === "--frames" ) options.frames = Number( argv[++i] );
		else if ( argv[i] === "--seed" ) options.seed = Number( argv[++i] );
		else if ( argv[i] === "--out" ) options.out = argv[++i];
		else options.scenarios.push( argv[i] );
	}
	if ( !options.scenarios.length ) options.scenarios = DEFAULT_SCENARIOS;
	for ( const name of options.scenarios ) {
		if ( !SCENARIOS[name] ) {
			throw new Error( `unknown scenario ${name}; scenarios: ${Object.keys( SCENARIOS ).join( ", " )}` );
		}
	}
	return options;
}

/*
================
profileSteps

Steps count harness frames from first under the V8 profiler; returns the
profile and the wall milliseconds the stepping took.
================
*/
async function profileSteps( harness, first, count ) {
	const session = new Session();
	session.connect();
	await post( session, "Profiler.enable" );
	await post( session, "Profiler.setSamplingInterval", { interval: SAMPLE_US } );
	await post( session, "Profiler.start" );
	const startedAt = performance.now();
	for ( let frame = first; frame < first + count; frame++ ) harness.step( frame );
	const wallMs = performance.now() - startedAt;
	const { profile } = await post( session, "Profiler.stop" );
	session.disconnect();
	return { profile, wallMs };
}

/*
================
post

One inspector call as a promise.
================
*/
function post( session, method, params ) {
	return new Promise( ( resolve, reject ) =>
		session.post( method, params, ( error, result ) => (error ? reject( error ) : resolve( result )) )
	);
}

/*
================
measureScenario

Builds one census session, warms it up unprofiled, then profiles the
measured frames. Returns the frames counted, the wall milliseconds per
frame and each phase's profiled milliseconds per frame.
================
*/
async function measureScenario( name, options ) {
	const session = SCENARIOS[name]( options.seed );
	const harness = await createPresentationHarness( REPO_ROOT, session, { gpuBones: true } );
	try {
		const warmup = Math.min( options.warmup, harness.frames );
		for ( let frame = 0; frame < warmup; frame++ ) harness.step( frame );
		const count = Math.min( options.frames, harness.frames - warmup );
		const { profile, wallMs } = await profileSteps( harness, warmup, count );
		if ( options.out ) {
			mkdirSync( options.out, { recursive: true } );
			writeFileSync( path.join( options.out, `${name}.cpuprofile` ), JSON.stringify( profile ) );
		}
		const totals = phaseTimes( profile, PHASES.map( ( [, key] ) => key ) );
		const perFrame = Object.fromEntries(
			PHASES.map( ( [label, key] ) => [ label, totals[key] / Math.max( 1, count ) ] )
		);
		return { scenario: name, frames: count, wallPerFrame: wallMs / Math.max( 1, count ), perFrame };
	} finally {
		harness.dispose();
	}
}

/*
================
formatRow

One scenario's line: its frames, wall and each owner's ms/frame.
================
*/
export function formatRow( row ) {
	const phases = Object.entries( row.perFrame ).map( ( [label, ms] ) => `${label} ${ms.toFixed( 3 )}` );
	return `${row.scenario.padEnd( 16 )} ${row.frames} frames  wall ${row.wallPerFrame.toFixed( 1 )} ms/frame  ` +
		`ms/frame: ${phases.join( ", " )}`;
}

/*
================
main
================
*/
async function main( argv ) {
	const options = parseArgs( argv );
	for ( const name of options.scenarios ) console.log( formatRow( await measureScenario( name, options ) ) );
}

if ( import.meta.url === pathToFileURL( process.argv[1] ).href ) {
	main( process.argv.slice( 2 ) ).catch( error => {
		console.error( error );
		process.exitCode = 1;
	} );
}
