/*
===========================================================================

fps-gpu-process.mjs - --gpu-process: CPU time in Chrome's GPU process

After a timed window, a second window of the same scenario runs under a
minimal Chrome trace, kept apart because tracing slows frames. The page
marks the span its frame probe counted, so the trace window and the frame
count come from the same source as the fps. The row gains the GPU main
thread's CPU and wall ms per frame, every GPU-process thread above
GPU_THREAD_BUSY_SHARE busy, and the CPU ms per frame of every busy page
thread (core/trace.mjs processCosts).

===========================================================================
*/
import { measure } from "../core/frame-measure.mjs";
import { processCosts } from "../core/trace.mjs";
import { drive } from "./fps-drive.mjs";
import { REPEATABLE_SCENARIOS } from "./fps-locations.mjs";

const MS_PER_SECOND = 1000;
// The trace categories, the fewest that serve processCosts: toplevel gives
// every thread's top-level tasks as complete events with their thread time
// (tdur); blink.user_timing carries the window marks. Process and thread
// names are metadata, recorded whatever the categories.
const GPU_PROCESS_TRACE_CATEGORIES = [ "toplevel", "blink.user_timing" ];
const GPU_WINDOW_START = "fps-bench gpu-process window start";
const GPU_WINDOW_END = "fps-bench gpu-process window end";
// A thread busier than this share of the window is reported.
const GPU_THREAD_BUSY_SHARE = 0.02;
// A traced window needs at least this many frame samples.
const MIN_FRAMES = 2;
// Trace event phases: metadata and complete events.
const PHASE_METADATA = "M", PHASE_COMPLETE = "X";

/*
================
markWindow

The trace µs of the window marks gpuProcessPass placed.
================
*/
function markWindow( events ) {
	const at = name => events.find( event => event.name === name )?.ts;
	const start = at( GPU_WINDOW_START ), end = at( GPU_WINDOW_END );
	if ( !Number.isFinite( start ) || !Number.isFinite( end ) ) {
		throw Error( "gpu-process: the trace lacks its window marks" );
	}
	return { start, end };
}

/*
================
keepEvent

Keeps of one trace event only what processCosts and markWindow read.
================
*/
function keepEvent( events, e ) {
	if ( e.ph === PHASE_METADATA ) events.push( { ph: e.ph, name: e.name, pid: e.pid, tid: e.tid, args: e.args } );
	else if ( e.ph === PHASE_COMPLETE ) {
		events.push( { ph: e.ph, pid: e.pid, tid: e.tid, ts: e.ts, dur: e.dur, tdur: e.tdur } );
	} else if ( e.name === GPU_WINDOW_START || e.name === GPU_WINDOW_END ) events.push( { name: e.name, ts: e.ts } );
}

/*
================
recordProcessEvents

Runs run() under a Chrome trace of GPU_PROCESS_TRACE_CATEGORIES and keeps
only what processCosts and markWindow read, as the events arrive: an
uncapped client's GPU process posts hundreds of thousands of tasks a
second (700 MB of trace JSON in 3 s on an M-series Mac), more than one
string or file read can hold. Returns run()'s result and the events.
================
*/
async function recordProcessEvents( page, run ) {
	const cdp = await page.context().newCDPSession( page );
	const events = [];
	cdp.on( "Tracing.dataCollected", ( { value } ) => {
		for ( const e of value ) keepEvent( events, e );
	} );
	const complete = new Promise( resolve => cdp.once( "Tracing.tracingComplete", resolve ) );
	await cdp.send( "Tracing.start", {
		transferMode: "ReportEvents",
		traceConfig: {
			recordMode: "recordAsMuchAsPossible",
			includedCategories: GPU_PROCESS_TRACE_CATEGORIES,
			excludedCategories: [ "*" ]
		}
	} );
	try {
		return { result: await run(), events };
	} finally {
		await cdp.send( "Tracing.end" );
		await complete;
		await cdp.detach().catch( () => {} );
	}
}

/*
================
markSpan

Marks the span the frame probe counted at those page times.
================
*/
function markSpan( page, span ) {
	return page.evaluate( ( [span, startName, endName] ) => {
		performance.mark( startName, { startTime: span.start } );
		performance.mark( endName, { startTime: span.end } );
	}, [ span, GPU_WINDOW_START, GPU_WINDOW_END ] );
}

/*
================
threadRow

A process or thread's cost as the row reports it.
================
*/
function threadRow( row ) {
	if ( !row ) return row;
	return { name: row.name, cpuMsPerFrame: row.cpuMsPerFrame, wallMsPerFrame: row.wallMsPerFrame, busy: row.busy };
}

/*
================
busyThreads
================
*/
function busyThreads( rows ) {
	return rows.filter( row => row.busy > GPU_THREAD_BUSY_SHARE ).map( threadRow );
}

/*
================
gpuProcessPass

The traced second window of scenario name, or null for a scenario that
runs once.
================
*/
export async function gpuProcessPass( bench, name ) {
	const { page, location, options } = bench, label = `${location.name}/${name}`;
	if ( !REPEATABLE_SCENARIOS.includes( name ) ) {
		console.log( `  gpu-process: ${label} runs once; no traced window` );
		return null;
	}
	const [ms, input] = await drive( bench, name, options.seconds * MS_PER_SECOND );
	const { result: traced, events } = await recordProcessEvents( page, async () => {
		const window = await measure( page, `${label} gpu-process`, ms, input );
		await markSpan( page, window.windowMs );
		return window;
	} );
	if ( traced.frames < MIN_FRAMES ) throw Error( `${label}: no frame samples in the traced window` );
	const costs = processCosts( events, markWindow( events ), traced.frames );
	return {
		categories: GPU_PROCESS_TRACE_CATEGORIES,
		frames: traced.frames,
		fps: traced.fps,
		spanMs: costs.spanMs,
		main: threadRow( costs.gpuMain ),
		threads: busyThreads( costs.gpu ),
		renderer: threadRow( costs.renderer ),
		pageThreads: busyThreads( costs.rendererThreads )
	};
}
