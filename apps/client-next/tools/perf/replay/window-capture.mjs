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
import { traceFrames } from "./trace-frames.mjs";
import { measure } from "../core/frame-measure.mjs";
import { createCaptures } from "../core/captures.mjs";
import { summarizeGpuTiming } from "../core/gpu-time.mjs";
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
collectGpuSamples

Runs on the replay page only with --gpu-time. The renderer keeps 240
completed queries. Sample throughout the run so the final second cannot
replace all the frames where the camera moved. Sequence IDs deduplicate
overlapping reads, including callbacks arriving out of order.
================
*/
export function collectGpuSamples( target = globalThis ) {
	const initial = target.__benchRuntime.gpuTiming();
	if ( !initial.enabled || !initial.supported ) throw Error( "gpu-time: GPU timestamps unavailable" );
	const first = initial.samples.reduce( ( max, sample ) => Math.max( max, sample.sequence ), -1 );
	const samples = new Map(), limit = 16384;
	function read() {
		const stats = target.__benchRuntime.gpuTiming();
		for ( const sample of stats.samples ) {
			if ( sample.sequence > first ) samples.set( sample.sequence, sample );
		}
		while ( samples.size > limit ) samples.delete( samples.keys().next().value );
		return stats;
	}
	const timer = target.setInterval( read, 400 );
	return () => {
		target.clearInterval( timer );
		const stats = read();
		return {
			samples: [ ...samples.values() ],
			failed: stats.failed - initial.failed,
			skipped: stats.skipped - initial.skipped,
			omittedPasses: stats.omittedPasses - initial.omittedPasses,
			missing: Math.max( 0, stats.completed - initial.completed - samples.size )
		};
	};
}

/*
================
gpuWindow

Use frame start times, never the time the query finished mapping.
The same frame ID travels through the runtime probe and the GPU query.
================
*/
export function gpuWindow( samples, probe, press ) {
	if ( !probe?.stageRows?.length ) return { gpuTime: summarizeGpuTiming( samples ) };
	const frames = new Set(), held = new Set();
	for ( const row of probe.stageRows ) {
		if ( !Number.isInteger( row[4] ) ) continue;
		frames.add( row[4] );
		const at = probe.timeOriginMs + row[3];
		if ( press && at >= press.start && at <= press.end ) held.add( row[4] );
	}
	const selected = samples.filter( sample => frames.has( sample.frameId ) );
	return {
		gpuTime: summarizeGpuTiming( selected ),
		gpuPress: press ? summarizeGpuTiming( selected.filter( sample => held.has( sample.frameId ) ) ) : undefined,
		gpuCoverage: { frames: frames.size, pressed: held.size }
	};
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
	const capture = options.cpu ?
		await createCaptures( page, { dir: options.cpu, cpu: true } ) :
		options.allocations ?
		await createCaptures( page, {
			dir: options.allocations,
			heap: true,
			memory: true,
			survivors: options.survivors
		} ) :
		null;
	await capture?.start();
	const categories = [ "benchmark", "blink.user_timing" ];
	if ( options.gc ) categories.push( "v8", "disabled-by-default-v8.gc" );
	const display = options.presentation ?
		await startChromeTraceCapture( page, { categories } ) :
		null;
	// Match the trace clock to the stream. Reading the probe and stopping
	// tracing may take much longer than a frame after the final packet.
	const start = display ?
		await page.evaluate( () => performance.timeOrigin + performance.mark( "sro-replay-start" ).startTime ) :
		0;
	const collector = options.gpuTime ? await page.evaluateHandle( collectGpuSamples ) : null;
	const traced = options.trace ? traceWindow( page, options, ended() ) : null;
	const probe = options.probe ?
		await measure( page, "replay", MEASURE_UNBOUNDED_MS, () => ended(), options.frameLimit, options.spans ) :
		(await ended(), null);
	// Trace collection can outlast the entire FPS history. Do not let a
	// stationary scene after the recording masquerade as fight throughput.
	// Keep requested screenshots free of benchmark annotations.
	const reportOnPage = display && !options.shot && options.tail > 0;
	if ( reportOnPage ) await page.evaluate( replayReadout, "Replay complete\nProcessing display trace..." );
	const bytes = await capture?.stop( "replay" );
	const allocation = options.allocations && capture ?
		{ bytes, memory: capture.memorySpan(), survivors: options.survivors || undefined } :
		undefined;
	await capture?.finish();
	if ( traced ) await traced;
	const press = display || collector ? await page.evaluate( () => globalThis.__replayPress ) : null;
	const events = display ? (await display.stop()).traceEvents : undefined;
	const pipeline = events && probe?.stageRows ? traceFrames( events, start, probe, press ) : undefined;
	const presentation = events ?
		presentationReport(
			events,
			(await ended())[1] - start,
			press ? [ press.start - start, press.end - start ] : undefined,
			options.gc ? { probe, epoch: start } : undefined
		) :
		undefined;
	if ( reportOnPage ) await page.evaluate( replayReadout, displaySummary( presentation, options.unlocked ) );
	if ( !collector ) return { probe, presentation, pipeline, allocation };
	await new Promise( resolve => setTimeout( resolve, GPU_TIMING_SETTLE_MS ) );
	const timed = await collector.evaluate( finish => finish() );
	await collector.dispose();
	return {
		probe,
		allocation,
		presentation,
		pipeline,
		...gpuWindow( timed.samples, probe, press ),
		gpuTimeFailures: {
			failed: timed.failed,
			skipped: timed.skipped,
			omittedPasses: timed.omittedPasses,
			missing: timed.missing
		}
	};
}

/*
================
replayReadout

Serialized into the headed page after measurement. Keep the final
measurement visible while the replay stream settles.
================
*/
function replayReadout( text ) {
	let panel = document.getElementById( "replay-result" );
	if ( !panel ) {
		const chip = document.getElementById( "fps-readout" );
		if ( !chip ) return;
		panel = document.createElement( "div" );
		panel.id = "replay-result";
		panel.className = chip.className;
		panel.style.width = "max-content";
		chip.hidden = true;
		chip.after( panel );
	}
	panel.textContent = text;
}

/*
================
displaySummary
================
*/
export function displaySummary( presentation, unlocked ) {
	const held = presentation.press?.frames > 0;
	const sample = held ? presentation.press : presentation;
	const title = held ? "During drag" : "Whole replay";
	const mode = unlocked ? "Chrome unlocked" : "Display sync";
	return `${title} / ${mode}\n${sample.fps} Chrome presentations/s\n` +
		`p95 ${sample.p95Ms} ms / max ${sample.maxMs} ms\n${sample.over8Ms} gaps over 8 ms`;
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
export function presentationReport( events, durationMs, press, collection = undefined ) {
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
	const gc = collection ?
		collectionReport( events, start, stamps, press, collection.probe, collection.epoch ) :
		undefined;
	const report = { ...frameReport( stamps, -Infinity, Infinity ), dropped, perSecond, ...(gc ? { gc } : {}) };
	if ( press ) {
		const origin = start.ts / microsPerMs;
		// Preserve exact spacing even on ordinary presentation runs. A
		// percentile alone loses the position of a late hitch. This runs
		// after playback and requires no additional trace categories.
		const down = origin + press[0], up = origin + press[1];
		const pressStampsUs = stamps.filter( ms => ms >= down && ms <= up )
			.map( ms => Math.round( (ms - down) * microsPerMs ) );
		return { ...report, press: frameReport( stamps, down, up ), pressStampsUs };
	}
	return report;
}

/*
================
collectionReport

Use the replay mark's exact thread. Workers and concurrent marking
may overlap a frame without pausing its callback. Keep only the outer
V8 events. Gap overlap alone does not establish a causal link.
================
*/
export function collectionReport( events, mark, stamps, press, probe, epoch ) {
	const origin = mark.ts / 1000;
	const rows = probe?.stageRows ?? [];
	const pauses = [];
	for ( const e of events ) {
		if (
			e.pid !== mark.pid || e.tid !== mark.tid || e.ph !== "X" ||
			(e.name !== "MinorGC" && e.name !== "MajorGC") || !(e.dur > 0)
		) continue;
		const at = (e.ts - mark.ts) / 1000, ms = e.dur / 1000;
		if ( at + ms < 0 || at > stamps[stamps.length - 1] - origin ) continue;
		const row = rows.find( r => {
			const begin = probe.timeOriginMs + r[3] - epoch;
			return begin < at + ms && begin + r[0] > at;
		} );
		pauses.push( {
			kind: e.name,
			at,
			ms,
			before: e.args?.usedHeapSizeBefore,
			after: e.args?.usedHeapSizeAfter,
			frameId: row?.[4],
			held: !!press && at < press[1] && at + ms > press[0]
		} );
	}
	pauses.sort( ( a, b ) => a.at - b.at );
	const gaps = [];
	for ( let i = 1; i < stamps.length; i++ ) {
		const from = stamps[i - 1] - origin, to = stamps[i] - origin;
		if ( to - from < 10 ) continue;
		gaps.push( {
			from,
			to,
			held: !!press && from >= press[0] && to <= press[1],
			overlap: pauses.filter( p => p.at < to && p.at + p.ms > from ).map( p => p.at )
		} );
	}
	return { pauses, gaps };
}
