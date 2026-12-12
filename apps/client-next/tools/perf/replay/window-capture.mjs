/*
===========================================================================

window-capture.mjs - what a replay measures over its world window

Frame timings between the world's opening and the stream's end, and
the captures a run asks for around that window (profile.mjs runs one per
pass, since each costs the frames it measures): the frame probe's
window (frame-measure.mjs), the renderer's GPU pass times (gpu-time.mjs)
and a Chrome trace (chromeTraceCapture.mjs).

===========================================================================
*/
import { measure } from "../core/frame-measure.mjs";
import { createCaptures } from "../core/captures.mjs";
import { gpuTimingCursor, gpuTimingSince, summarizeGpuTiming } from "../core/gpu-time.mjs";
import {
	startChromeTraceCapture,
	DEFAULT_BROWSER_EVENT_LOOP_TRACE_CATEGORIES
} from "../../../../../scripts/lib/chromeTraceCapture.mjs";

const MS_PER_SECOND = 1000;
// The page query that turns the renderer's GPU pass timestamps on, and how
// long completed samples take to come back after the window.
const GPU_TIMING_QUERY = "gpu-timing=1", GPU_TIMING_SETTLE_MS = 500;
// The trace categories: the event loop, V8's sampled CPU profile, and the
// GPU process's own work (captures.mjs TRACE_CATEGORIES, with the GPU).
const TRACE_CATEGORIES = [
	...DEFAULT_BROWSER_EVENT_LOOP_TRACE_CATEGORIES,
	"disabled-by-default-v8.cpu_profiler",
	"gpu"
];
// A partial trace starts this far into the world, past entry's tail.
const TRACE_SETTLE_MS = 2000;
// measure()'s window length: the stream's end closes it, not a clock.
const MEASURE_UNBOUNDED_MS = 3600000;
// The budgets the frame report counts against: 240 fps and the 8 ms cap.
const FRAME_240_MS = MS_PER_SECOND / 240, FRAME_CAP_MS = 8;
const PERCENTILES = [ 0.5, 0.95, 0.99 ];

/*
================
frameReport

Intervals in one clock domain. Callers label browser callbacks, finished
game frames and compositor presentations independently.
================
*/
export function frameReport( stamps, t0, done ) {
	const window = stamps.filter( t => t >= t0 && t <= done );
	const deltas = window.slice( 1 ).map( ( t, i ) => t - window[i] ).sort( ( a, b ) => a - b );
	if ( !deltas.length ) return { frames: 0 };
	const seconds = (window.at( -1 ) - window[0]) / MS_PER_SECOND;
	const percentile = p => +deltas[Math.min( deltas.length - 1, Math.floor( p * deltas.length ) )].toFixed( 2 );
	return {
		frames: deltas.length,
		fps: +(deltas.length / seconds).toFixed( 1 ),
		...Object.fromEntries( PERCENTILES.map( p => [ `p${Math.round( p * 100 )}Ms`, percentile( p ) ] ) ),
		maxMs: +deltas.at( -1 ).toFixed( 2 ),
		over240: deltas.filter( d => d > FRAME_240_MS ).length,
		over8Ms: deltas.filter( d => d > FRAME_CAP_MS ).length
	};
}

/*
================
pageUrl

The client's page, with the GPU timestamps on for --gpu-time.
================
*/
export function pageUrl( options ) {
	if ( !options.gpuTime ) return options.base;
	const url = new URL( options.base );
	url.search = url.search ? `${url.search}&${GPU_TIMING_QUERY}` : `?${GPU_TIMING_QUERY}`;
	return url.href;
}

/*
================
windowEnd

The stream offset (ms) the window ends at: the last frame, or until
seconds in.
================
*/
export function windowEnd( frames, until ) {
	const last = frames.at( -1 )?.[0] ?? 0;
	return until > 0 ? Math.min( last, until * MS_PER_SECOND ) : last;
}

/*
================
traceWindow

The Chrome trace: the whole window, or traceSeconds of it from
TRACE_SETTLE_MS into the world.
================
*/
async function traceWindow( page, options, ended ) {
	if ( !options.traceSeconds ) {
		const tracing = await startChromeTraceCapture( page, { categories: TRACE_CATEGORIES } );
		await ended;
		return tracing.stop( { rawOutputPath: options.trace } );
	}
	await new Promise( resolve => setTimeout( resolve, TRACE_SETTLE_MS ) );
	const tracing = await startChromeTraceCapture( page, { categories: TRACE_CATEGORIES } );
	await new Promise( resolve => setTimeout( resolve, options.traceSeconds * MS_PER_SECOND ) );
	return tracing.stop( { rawOutputPath: options.trace } );
}

/*
================
captureWindow

Runs the world window until ended() settles, with the captures options
asks for around it: the frame probe's window (measure), the GPU's pass
times, a Chrome trace. Answers what each captured.
================
*/
export async function captureWindow( page, options, ended ) {
	const heap = options.allocations ?
		await createCaptures( page, { dir: options.allocations, heap: true, memory: true } ) :
		null;
	await heap?.start();
	const display = options.presentation ?
		await startChromeTraceCapture( page, { categories: [ "benchmark", "blink.user_timing" ] } ) :
		null;
	// Match the trace clock to the stream. Reading the probe and stopping
	// tracing may take much longer than a frame after the final packet.
	const start = display ?
		await page.evaluate( () => performance.timeOrigin + performance.mark( "sro-replay-start" ).startTime ) :
		0;
	const gpuCursor = options.gpuTime ? await gpuTimingCursor( page ) : null;
	const traced = options.trace ? traceWindow( page, options, ended() ) : null;
	const probe = options.probe ?
		await measure( page, "replay", MEASURE_UNBOUNDED_MS, () => ended(), options.frameLimit, options.spans ) :
		(await ended(), null);
	const allocation = heap ? { bytes: await heap.stop( "replay" ), memory: heap.memorySpan() } : undefined;
	await heap?.finish();
	if ( traced ) await traced;
	const press = display ? await page.evaluate( () => globalThis.__replayPress ) : null;
	const presentation = display ?
		presentationReport(
			(await display.stop()).traceEvents,
			(await ended())[1] - start,
			press ? [ press.start - start, press.end - start ] : undefined
		) :
		undefined;
	if ( gpuCursor === null ) return { probe, presentation, allocation };
	await new Promise( resolve => setTimeout( resolve, GPU_TIMING_SETTLE_MS ) );
	const timed = await gpuTimingSince( page, gpuCursor );
	return {
		probe,
		allocation,
		presentation,
		gpuTime: summarizeGpuTiming( timed.samples ),
		gpuTimeFailures: { failed: timed.failed, skipped: timed.skipped, omittedPasses: timed.omittedPasses }
	};
}

/*
================
presentationReport

Chrome PipelineReporter slices carry state on begin and presentation
time on end. Local ids are scoped to a process and may be reused.
Count the page's full updates once, excluding forked partial reports
for the same swap. These are compositor timestamps, not panel scans.
================
*/
export function presentationReport( events, durationMs, press ) {
	const open = new Map(), presented = new Set();
	const microsPerMs = 1000;
	const start = events.find( e => e.name === "sro-replay-start" );
	if ( !start || !(durationMs > 0) ) throw Error( "Missing replay presentation window" );
	const end = start.ts + durationMs * microsPerMs;
	let dropped = 0;
	const reports = events.filter( e => e.name === "PipelineReporter" && e.pid === start.pid && e.ts <= end )
		.sort( ( a, b ) => a.ts - b.ts );
	for ( const event of reports ) {
		if ( event.id2?.local === undefined ) continue;
		const key = event.pid + "/" + event.id2.local;
		if ( event.ph === "b" ) {
			open.set( key, event.args?.frame_reporter );
		} else if ( event.ph === "e" ) {
			const report = open.get( key );
			open.delete( key );
			if ( event.ts < start.ts || !report?.has_main_animation || report.frame_type === "FORKED" ) continue;
			if ( report.state === "STATE_PRESENTED_ALL" ) presented.add( event.ts / microsPerMs );
			if ( report.state === "STATE_DROPPED" ) dropped++;
		}
	}
	if ( presented.size < 2 ) throw Error( "No usable Chrome presentation timestamps" );
	const perSecond = Array( Math.floor( durationMs / MS_PER_SECOND ) ).fill( 0 );
	for ( const ms of presented ) {
		const second = Math.floor( (ms - start.ts / microsPerMs) / MS_PER_SECOND );
		if ( second < perSecond.length ) perSecond[second]++;
	}
	const stamps = [ ...presented ];
	const report = { ...frameReport( stamps, -Infinity, Infinity ), dropped, perSecond };
	if ( press ) {
		const origin = start.ts / microsPerMs;
		return { ...report, press: frameReport( stamps, origin + press[0], origin + press[1] ) };
	}
	return report;
}
