/*
===========================================================================

runtime-telemetry.ts - the frame loop's own measurements

The runtime measures visible game frame completions and CPU work.
Chrome can still drop submitted frames. Both timings are kept over a
two-second window and published every TELEMETRY_INTERVAL_MS to the FPS
chip, with the frame owner's overload state, the GPU's timing, the queue
work per frame since the last sample (gpu-work counters, #4392) and, when
the diagnostics ask for it, the average time each named frame stage took.

===========================================================================
*/
import type { FrameTelemetry } from "@/engine/contracts/runtime";
import type { GpuWorkTotals } from "@/engine/foundation/rendering/gpu-work";

// At high refresh rates a fixed 120-frame sample missed entire stalls
// between adjacent publications. Keep a wall-clock window instead.
const TELEMETRY_WINDOW_MS = 2000;
const TELEMETRY_INTERVAL_MS = 500;
// The published tail percentile.
const TAIL_FRACTION = 0.95;
const MS_PER_SECOND = 1000;
const BYTES_PER_KIB = 1024;

type WorkSample = NonNullable<FrameTelemetry["work"]>;

/*
================
TelemetryPorts

The sample's other sources, read only when a sample is published.
================
*/
export type TelemetryPorts = {
	overload(): FrameTelemetry["overload"];
	gpuTiming(): FrameTelemetry["gpu"];
	gpuWork(): GpuWorkTotals;
	characters(): { readonly actors: number; readonly draws: number; };
	visibleGroups(): number;
	pingMs(): number | null | undefined;
	build( now: number ): FrameTelemetry["build"];
	present( sample: FrameTelemetry ): void;
};

/*
================
average
================
*/
function average( history: readonly number[] ): number {
	return history.reduce( ( total, value ) => total + value, 0 ) / history.length;
}

/*
================
percentile
================
*/
function percentile( history: readonly number[], fraction: number ): number {
	const sorted = [ ...history ].sort( ( first, second ) => first - second );
	return sorted[Math.min( sorted.length - 1, Math.floor( sorted.length * fraction ) )] ?? 0;
}

/*
================
createTelemetry

stages turns the per-stage accounting on (the diagnostics' stages flag).
================
*/
export function createTelemetry( ports: TelemetryPorts, stages: boolean ) {
	const frameHistory: number[] = [], cpuHistory: number[] = [];
	let lastFinish: number | undefined;
	let lastFrameAt = 0, lastTelemetry = 0;
	// The last window's queue-work totals: the next window's per-frame rates
	// are the difference over the frames between.
	let lastGpuWork: { frameId: number; totals: GpuWorkTotals; } | undefined;
	const stageTotals: Record<string, number> = {};
	let stageAt = 0, stageFrames = 0;

	/*
	================
	workSample

	Queue work per frame since the last sample; none on the first, or when
	a counter went back (a recreated device).
	================
	*/
	function workSample( frameId: number ): WorkSample | undefined {
		const totals = ports.gpuWork(), last = lastGpuWork;
		lastGpuWork = { frameId, totals };
		if ( !last || frameId <= last.frameId ) return undefined;
		const frames = frameId - last.frameId, submits = totals.submits - last.totals.submits;
		const uploads = totals.uploadWrites - last.totals.uploadWrites,
			bytes = totals.uploadBytes - last.totals.uploadBytes;
		if ( submits < 0 || uploads < 0 || bytes < 0 ) return undefined;
		return {
			submitsPerFrame: submits / frames,
			uploadsPerFrame: uploads / frames,
			uploadKiBPerFrame: bytes / frames / BYTES_PER_KIB
		};
	}

	/*
	================
	stageAverages
	================
	*/
	function stageAverages(): Record<string, number> | undefined {
		if ( !stages ) return undefined;
		return Object.fromEntries(
			Object.entries( stageTotals ).map( ( [name, total] ) => [ name, total / stageFrames ] )
		);
	}

	return {
		/*
		================
		begin

		A frame's CPU time starts at cpuStart; its first stage runs from there.
		================
		*/
		begin( cpuStart: number ) {
			stageAt = cpuStart;
			if ( stages ) stageFrames++;
		},
		/*
		================
		stage

		The time since the previous stage mark, charged to name.
		================
		*/
		stage( name: string ) {
			if ( !stages ) return;
			const at = performance.now();
			stageTotals[name] = (stageTotals[name] ?? 0) + at - stageAt;
			stageAt = at;
		},
		lastFrameAt: () => lastFrameAt,
		/*
		================
		record

		The finished frame's spacing and CPU time.
		================
		*/
		record( now: number, cpuMs: number, finished: number | undefined ) {
			lastFrameAt = now;
			if ( finished === undefined || lastFinish === undefined || finished < lastFinish ) {
				frameHistory.length = cpuHistory.length = 0;
			} else {
				frameHistory.push( finished - lastFinish );
				cpuHistory.push( cpuMs );
			}
			lastFinish = finished;
		},
		/*
		================
		publish

		A sample every TELEMETRY_INTERVAL_MS, once the frame owner has this
		frame's CPU time.
		================
		*/
		publish( now: number, frameId: number ) {
			if ( !frameHistory.length || now - lastTelemetry < TELEMETRY_INTERVAL_MS ) return;
			lastTelemetry = now;
			let start = frameHistory.length, elapsed = 0;
			while ( start && elapsed < TELEMETRY_WINDOW_MS ) elapsed += frameHistory[--start]!;
			frameHistory.splice( 0, start );
			cpuHistory.splice( 0, start );
			const frameMs = average( frameHistory ), drawn = ports.characters();
			let maxFrameMs = 0;
			for ( const gap of frameHistory ) if ( gap > maxFrameMs ) maxFrameMs = gap;
			ports.present( {
				overload: ports.overload(),
				frameId,
				stages: stageAverages(),
				gpu: ports.gpuTiming(),
				work: workSample( frameId ),
				fps: frameMs > 0 ? MS_PER_SECOND / frameMs : 0,
				frameMs,
				p95FrameMs: percentile( frameHistory, TAIL_FRACTION ),
				maxFrameMs,
				cpuMs: average( cpuHistory ),
				p95CpuMs: percentile( cpuHistory, TAIL_FRACTION ),
				actors: drawn.actors,
				draws: drawn.draws,
				visibleGroups: ports.visibleGroups(),
				pingMs: ports.pingMs(),
				build: ports.build( now )
			} );
			for ( const name in stageTotals ) stageTotals[name] = 0;
			stageFrames = 0;
		}
	};
}
