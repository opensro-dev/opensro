/*
===========================================================================

profile.mjs - where a replayed live session's frame time goes

Usage: node tools/perf/replay/profile.mjs FILE --out DIR [--base URL] [--seed N] [--top N]
       [--until S] [--trace-seconds N] [--clean] [--crowd-refresh]

Plays one recording (player.mjs) once per capture, so no capture's own
cost lands in another's numbers:

1. spans: the frame probe with its stage marks and detail spans, and the
   GPU's own pass times (gpu-timing=1). The headline (fps, intervals,
   main-thread and world ms, the CPU budget figures), the frame as a tree
   of stages, the detail spans, the per-frame counters and the GPU passes.
2. trace: a Chrome trace of every thread with V8's sampled CPU profile for
   --trace-seconds (default 6) of the window, read by analyze/trace.mjs
   with the bench bundle's source maps: busy time per thread (the game
   worker, the asset worker, the GPU process), long frames and what ran in
   them, and main-thread self and inclusive ms per frame by function.
--clean adds a first pass with the frame probe alone, for a headline the
spans did not touch (spans cost a few percent).

--until S ends every pass S seconds into the stream (default 15: about
1600 frames at 110 fps). Each step's wall time is printed: a profile that
is slow says which step was.

Writes each pass's report (DIR/<pass>.json), the Chrome trace
(DIR/chrome-trace.json) and the analyzer's report (DIR/trace.txt). Run it
under the bench lock with nothing else on the machine.

===========================================================================
*/
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { play } from "./player.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../../scripts/lib/probeEndpoints.mjs";

const USAGE = "usage: node tools/perf/replay/profile.mjs FILE --out DIR [--base URL] [--seed N] [--top N] " +
	"[--until S] [--trace-seconds N] [--clean] [--crowd-refresh]";
const CLIENT_ROOT = fileURLToPath( new URL( "../../../", import.meta.url ) );
const ANALYZER = path.join( CLIENT_ROOT, "tools/perf/analyze/trace.mjs" );
// The bench bundle's source maps (vite.config.mjs bench outDir).
const BENCH_MAPS = path.join( CLIENT_ROOT, "temp/artifacts/dist-bench/assets" );
const ANALYZER_HEAP_MB = 12000, ANALYZER_OUTPUT_BYTES = 1 << 28;
const DEFAULT_SEED = 42, DEFAULT_TOP = 40, DEFAULT_UNTIL_S = 15, DEFAULT_TRACE_S = 6;
const MS_PER_SECOND = 1000;
// The 240 fps frame, the goal every figure is read against.
const FRAME_240_MS = MS_PER_SECOND / 240;
const DIGITS = 3, PERCENT = 100;
// The frame's stages and who marks them: the runtime's frame (runtime.ts
// markStage), inside render-preparation-submit the renderer's (renderer.ts
// renderMark), inside its character-prepare the characters' (characters.ts
// characterMark). A stage's ms is from the owner's previous mark.
const STAGE_TREE = [
	[ "input-state-frontend" ],
	[ "character-presentation" ],
	[ "world-stream" ],
	[ "ui" ],
	[ "render-preparation-submit", [
		[ "renderer-setup" ],
		[ "world-prepare" ],
		[ "character-prepare", [ [ "character-plan" ], [ "character-poses" ], [ "character-upload" ] ] ],
		[ "labels-portraits" ],
		[ "submit" ]
	] ],
	[ "hover" ],
	[ "audio" ]
];
// A detail span is a count key with a "<key> n" companion; the smallest
// shown (ms per frame), and how many rows each table keeps.
const SPAN_FLOOR_MS = 0.01, TABLE_ROWS = 30;

/*
================
parseArgs
================
*/
function parseArgs( argv ) {
	const options = {
		file: null,
		out: null,
		base: CLIENT_NEXT_BASE_URL,
		seed: DEFAULT_SEED,
		top: DEFAULT_TOP,
		until: DEFAULT_UNTIL_S,
		traceSeconds: DEFAULT_TRACE_S,
		crowdRefresh: false,
		clean: false
	};
	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[i];
		if ( arg === "--out" ) options.out = argv[++i];
		else if ( arg === "--base" ) options.base = argv[++i];
		else if ( arg === "--seed" ) options.seed = Number( argv[++i] );
		else if ( arg === "--top" ) options.top = Number( argv[++i] );
		else if ( arg === "--until" ) options.until = Number( argv[++i] );
		else if ( arg === "--trace-seconds" ) options.traceSeconds = Number( argv[++i] );
		else if ( arg === "--clean" ) options.clean = true;
		else if ( arg === "--crowd-refresh" ) options.crowdRefresh = true;
		else if ( !options.file ) options.file = arg;
		else throw Error( USAGE );
	}
	if ( !options.file || !options.out ) throw Error( USAGE );
	return options;
}

/*
================
timed

Runs step and prints its wall time.
================
*/
async function timed( name, step ) {
	const started = Date.now();
	const value = await step();
	console.log( `   [${name}: ${((Date.now() - started) / MS_PER_SECOND).toFixed( 1 )} s]` );
	return value;
}

/*
================
pass

One player run with the given captures; its report is kept as DIR/name.json.
================
*/
async function pass( options, name, captures ) {
	const report = await timed( `pass ${name}`, () =>
		play( {
			file: options.file,
			base: options.base,
			seed: options.seed,
			crowdRefresh: options.crowdRefresh,
			headed: false,
			tail: 0,
			shot: null,
			until: options.until,
			probe: false,
			spans: false,
			gpuTime: false,
			trace: null,
			traceSeconds: 0,
			...captures
		} ) );
	writeFileSync( path.join( options.out, `${name}.json` ), JSON.stringify( report, null, "\t" ) );
	return report;
}

/*
================
ms
================
*/
function ms( value ) {
	return value === undefined || value === null || Number.isNaN( value ) ? "-" : Number( value ).toFixed( DIGITS );
}

/*
================
headline

What a frame costs and how often it misses 240.
================
*/
function headline( report ) {
	const probe = report.probe, frames = report.frames;
	return [
		`replay ${report.character}, ${report.view.width}x${report.view.height}@${report.view.dpr}, ` +
		`window ${report.stream.seconds} s of stream, latest server frame ${report.stream.worldLateMs} ms late, entry ${report.entryMs} ms`,
		`render fps ${frames.fps} (${frames.frames} intervals)  p50 ${frames.p50Ms} p95 ${frames.p95Ms} p99 ${frames.p99Ms} max ${frames.maxMs} ms`,
		`over the 240 fps frame (${
			ms( FRAME_240_MS )
		} ms): ${frames.over240} of ${frames.frames}; over 8 ms: ${frames.over8Ms}`,
		`main thread ${ms( probe.main )} ms/frame (CPU p50 ${ms( probe.cpuP50 )} p95 ${ms( probe.cpuP95 )} p99 ${
			ms( probe.cpuP99 )
		} ` +
		`max ${ms( probe.cpuMax )}), world ${ms( probe.world )} ms/frame, missed ${
			ms( probe.missedShare * PERCENT )
		} %`,
		`the main thread is ${ms( probe.main - FRAME_240_MS )} ms over the 240 fps frame at the mean`
	];
}

/*
================
stageLines

The stage tree under nodes at depth, each with its ms per frame and its
share of the frame; a parent's unmarked rest is shown as "(other)".
================
*/
function stageLines( counts, nodes, depth, frame ) {
	const lines = [];
	for ( const [name, children] of nodes ) {
		const value = counts[`@${name}`] ?? 0;
		const share = ms( value / frame * PERCENT ).slice( 0, -1 );
		lines.push( `${"   ".repeat( depth )}${ms( value ).padStart( 7 )} ms  ${share.padStart( 6 )} %  ${name}` );
		if ( children ) lines.push( ...childLines( counts, children, depth + 1, frame, value ) );
	}
	return lines;
}

/*
================
childLines
================
*/
function childLines( counts, children, depth, frame, parent ) {
	const lines = stageLines( counts, children, depth, frame );
	const marked = children.reduce( ( sum, [name] ) => sum + (counts[`@${name}`] ?? 0), 0 );
	if ( parent - marked > SPAN_FLOOR_MS ) {
		lines.push( `${"   ".repeat( depth )}${ms( parent - marked ).padStart( 7 )} ms           (other)` );
	}
	return lines;
}

/*
================
detailLines

The detail spans: ms per frame and how often each ran a frame.
================
*/
function detailLines( counts ) {
	return Object.keys( counts )
		.filter( key => counts[`${key} n`] !== undefined && counts[key] >= SPAN_FLOOR_MS )
		.sort( ( a, b ) => counts[b] - counts[a] )
		.slice( 0, TABLE_ROWS )
		.map( key => `${ms( counts[key] ).padStart( 7 )} ms  x${counts[`${key} n`]}  ${key}` );
}

/*
================
counterLines

Everything else the probe counts per frame (bytes, rows, poses).
================
*/
function counterLines( counts ) {
	return Object.keys( counts )
		.filter( key => !key.startsWith( "@" ) && !key.endsWith( " n" ) && counts[`${key} n`] === undefined )
		.sort( ( a, b ) => counts[b] - counts[a] )
		.slice( 0, TABLE_ROWS )
		.map( key => `${String( counts[key] ).padStart( 10 )}  ${key}` );
}

/*
================
gpuLines
================
*/
function gpuLines( report ) {
	const gpu = report.gpuTime;
	if ( !gpu?.frames ) return [ `no GPU samples (${JSON.stringify( report.gpuTimeFailures ?? {} )})` ];
	return [
		`GPU ${ms( gpu.meanMs )} ms/frame (p50 ${ms( gpu.p50Ms )} p99 ${
			ms( gpu.p99Ms )
		}) over ${gpu.frames} timed frames`,
		...gpu.passes.map( row => `${ms( row.meanMs ).padStart( 7 )} ms  ${row.name}` )
	];
}

/*
================
analyze

Runs analyze/trace.mjs over the trace with the bench maps; its report
goes to DIR/trace.txt and is printed.
================
*/
function analyze( options, trace ) {
	const run = spawnSync( process.execPath, [
		`--max-old-space-size=${ANALYZER_HEAP_MB}`,
		ANALYZER,
		trace,
		"--maps",
		BENCH_MAPS,
		"--top",
		String( options.top )
	], { encoding: "utf8", maxBuffer: ANALYZER_OUTPUT_BYTES } );
	const text = run.stdout + (run.status === 0 ? "" : `\nanalyzer exited ${run.status}: ${run.stderr}`);
	writeFileSync( path.join( options.out, "trace.txt" ), text );
	return text;
}

/*
================
print
================
*/
function print( title, lines ) {
	console.log( `\n== ${title}` );
	for ( const line of lines ) console.log( line );
}

/*
================
main
================
*/
async function main() {
	const options = parseArgs( process.argv.slice( 2 ) );
	mkdirSync( options.out, { recursive: true } );
	if ( options.clean ) {
		print( "clean headline (frame probe only)", headline( await pass( options, "clean", { probe: true } ) ) );
	}
	const spans = await pass( options, "spans", { probe: true, spans: true, gpuTime: true } );
	const counts = spans.probe?.counts ?? {}, frame = spans.probe?.main ?? 0;
	print( "headline (spans pass)", headline( spans ) );
	print(
		"main thread: the frame's stages, ms per frame and share of the frame",
		stageLines( counts, STAGE_TREE, 0, frame )
	);
	print( "detail spans inside the stages (ms per frame, runs per frame)", detailLines( counts ) );
	print( "per-frame counters", counterLines( counts ) );
	print( "GPU passes (gpu-timing=1)", gpuLines( spans ) );
	const trace = path.join( options.out, "chrome-trace.json" );
	await pass( options, "trace", { trace, traceSeconds: options.traceSeconds } );
	print( `trace: ${options.traceSeconds} s, every thread, sampled stacks (analyze/trace.mjs)`, [
		await timed( "analyze", () => analyze( options, trace ) )
	] );
}

await main();
