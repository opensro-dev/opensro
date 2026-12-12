/*
===========================================================================

captures.mjs - optional captures around a benchmark's spans

A CPU profile and a sampled allocation profile per span (written as
NAME.cpuprofile and NAME.heapprofile), the JS heap's start, peak and end
per span, and one Chrome trace of the whole run. Each is opt-in; a run
without them opens no DevTools session.

===========================================================================
*/
import { mkdir, writeFile } from "node:fs/promises";
import {
	startChromeTraceCapture,
	DEFAULT_BROWSER_EVENT_LOOP_TRACE_CATEGORIES
} from "../../../../../scripts/lib/chromeTraceCapture.mjs";

// The CPU profiler's sampling interval (microseconds).
const CPU_SAMPLING_US = 50;
// Allocation sampling: one sample per 16 KiB allocated on average, keeping
// objects the collectors already freed, so the profile shows churn.
const HEAP_SAMPLING_BYTES = 16384;
// --memory samples the heap this often inside a span: often enough to see a
// sawtooth's peaks at a few collections a second, rare enough to cost the
// page nothing measurable.
const MEMORY_SAMPLE_MS = 250;
const BYTES_PER_MB = 1048576;
// The trace categories: the event loop and V8's sampled CPU profile.
const TRACE_CATEGORIES = [ ...DEFAULT_BROWSER_EVENT_LOOP_TRACE_CATEGORIES, "disabled-by-default-v8.cpu_profiler" ];

/*
================
pageMetrics

Chrome's Performance.getMetrics for a CDP session as { name: value }
(TaskDuration, JSHeapUsedSize, JSHeapTotalSize, Nodes, JSEventListeners,
...). The session must have sent Performance.enable.
================
*/
export async function pageMetrics( cdp ) {
	const { metrics } = await cdp.send( "Performance.getMetrics" );
	return Object.fromEntries( metrics.map( metric => [ metric.name, metric.value ] ) );
}

/*
================
collectedBytes

Drops between heap samples are collections: the sum of what each freed is
garbage made in the span, a floor on allocation.
================
*/
function collectedBytes( used ) {
	let sum = 0;
	for ( let i = 1; i < used.length; i++ ) sum += Math.max( 0, used[i - 1] - used[i] );
	return sum;
}

/*
================
memorySummary

A span's heap samples as start, peak and end MB, the MB collected, and
the DOM nodes at its end.
================
*/
function memorySummary( samples ) {
	const used = samples.map( sample => sample.used );
	return {
		startMB: used[0] / BYTES_PER_MB,
		peakMB: Math.max( ...used ) / BYTES_PER_MB,
		endMB: used[used.length - 1] / BYTES_PER_MB,
		collectedMB: collectedBytes( used ) / BYTES_PER_MB,
		nodes: samples[samples.length - 1].nodes,
		samples: used.length
	};
}

/*
================
openSession

The DevTools session the requested captures need, its domains enabled, or
null when none needs one.
================
*/
async function openSession( page, { cpu, heap, memory } ) {
	if ( !cpu && !heap && !memory ) return null;
	const cdp = await page.context().newCDPSession( page );
	if ( memory ) await cdp.send( "Performance.enable" );
	if ( cpu ) await cdp.send( "Profiler.enable" );
	if ( cpu ) await cdp.send( "Profiler.setSamplingInterval", { interval: CPU_SAMPLING_US } );
	if ( heap ) await cdp.send( "HeapProfiler.enable" );
	return cdp;
}

/*
================
createCaptures

Optional captures around spans of a run: a CPU profile and a sampled
allocation profile per span (written to dir), the JS heap's start, peak
and end per span (memory), and one Chrome trace of the whole run. stop()
returns the span's sampled allocation in bytes, or null without --heap;
memorySpan() the last span's heap, or null without memory.
================
*/
/**
 * @param {import("playwright-core").Page} page
 * @param {{ dir?: string | null, cpu?: boolean, heap?: boolean, memory?: boolean, trace?: string | null }} options
 */
export async function createCaptures(
	page,
	{ dir = null, cpu = false, heap = false, survivors = false, memory = false, trace = null } = {}
) {
	// A sampled trace already starts V8's internal CPU profiler. Keep each
	// capture to one sampler; separate runs also make their overhead explicit.
	if ( cpu && trace ) throw Error( "Choose --cpu or --trace per run; sampled traces already include CPU profiles" );
	const cdp = await openSession( page, { cpu, heap, memory } );
	if ( dir ) await mkdir( dir, { recursive: true } );
	const tracing = trace ? await startChromeTraceCapture( page, { categories: TRACE_CATEGORIES } ) : null;
	let sampler = null, heapSamples = [], lastMemory = null;

	/*
	================
	sampleHeap
	================
	*/
	async function sampleHeap() {
		const metrics = await pageMetrics( cdp );
		heapSamples.push( { used: metrics.JSHeapUsedSize, total: metrics.JSHeapTotalSize, nodes: metrics.Nodes } );
	}

	/*
	================
	startMemory
	================
	*/
	async function startMemory() {
		heapSamples = [];
		await sampleHeap();
		sampler = setInterval( () => void sampleHeap().catch( () => {} ), MEMORY_SAMPLE_MS );
	}

	/*
	================
	start
	================
	*/
	async function start() {
		if ( memory ) await startMemory();
		if ( cpu ) await cdp.send( "Profiler.start" );
		if ( !heap ) return;
		await cdp.send( "HeapProfiler.startSampling", {
			samplingInterval: HEAP_SAMPLING_BYTES,
			includeObjectsCollectedByMajorGC: true,
			includeObjectsCollectedByMinorGC: !survivors
		} );
	}

	/*
	================
	stopMemory
	================
	*/
	async function stopMemory() {
		clearInterval( sampler );
		await sampleHeap();
		lastMemory = memorySummary( heapSamples );
	}

	/*
	================
	stopCpu
	================
	*/
	async function stopCpu( name ) {
		const { profile } = await cdp.send( "Profiler.stop" );
		await writeFile( `${dir}/${name}.cpuprofile`, JSON.stringify( profile ) );
	}

	/*
	================
	stop

	Ends the span name: its captures written, its sampled allocation in
	bytes returned (null without heap).
	================
	*/
	async function stop( name ) {
		if ( memory ) await stopMemory();
		if ( cpu ) await stopCpu( name );
		if ( !heap ) return null;
		const { profile } = await cdp.send( "HeapProfiler.stopSampling" );
		await writeFile( `${dir}/${name}.heapprofile`, JSON.stringify( profile ) );
		return profile.samples.reduce( ( sum, sample ) => sum + sample.size, 0 );
	}

	/*
	================
	finish
	================
	*/
	async function finish() {
		if ( tracing ) await tracing.stop( { rawOutputPath: trace } );
	}

	return { start, stop, memorySpan: () => lastMemory, finish };
}
