/*
===========================================================================

fps-rows.mjs - the printed rows of fps-bench.mjs

fps-bench.mjs measures; this module only formats one result into the
lines it prints (frame times, counts, GPU process threads, page threads,
GPU time and the poses the GPU path did not take).

===========================================================================
*/
import { gpuTimeRow } from "../core/gpu-time.mjs";

/*
================
fpsRow

One measured row: frame times, counts, then the GPU process, GPU time and
pose eligibility lines beneath it.
================
*/
export function fpsRow( result ) {
	const counts = Object.entries( result.counts ).map( ( [k, v] ) => `${k} ${v}` ).join( ", " );
	const allocated = result.allocatedMBs === null ?
		"" :
		`  alloc ${result.allocatedMBs.toFixed( 1 )} MB/s ${
			(result.allocatedMBs * 1024 / result.fps).toFixed( 0 )
		} KB/f`;
	return `${result.name.padEnd( 13 )} ${result.fps.toFixed( 0 ).padStart( 5 )} fps  frame p50 ${
		result.p50.toFixed( 2 )
	} p99 ${result.p99.toFixed( 2 )} max ${result.max.toFixed( 1 )} ms  main ${result.main.toFixed( 2 )} world ${
		result.world.toFixed( 2 )
	} ms/f${cpuRow( result )}${allocated}${counts ? "  | " + counts : ""}${gpuRow( result.gpuProcess )}${
		gpuTimeRow( result.gpuTime )
	}${poseRow( result.poseEligibility )}${poseWorkRow( result.poseWork )}`;
}

/*
================
cpuRow

The main thread's CPU frame percentiles and the share of frames that
missed a presentation opportunity (frame-budget.mjs), when measured.
================
*/
function cpuRow( result ) {
	if ( !Number.isFinite( result.cpuP95 ) ) return "";
	return `  cpu p95 ${result.cpuP95.toFixed( 2 )} p99 ${result.cpuP99.toFixed( 2 )} max ${
		result.cpuMax.toFixed( 1 )
	} ms  missed ${(result.missedShare * 100).toFixed( 1 )}%`;
}
/*
================
poseWorkWindow

The pose work of one measurement window: the counters' growth from
before to after, and the pose age as the window ended. Null when either
reading is missing.
================
*/
export function poseWorkWindow( before, after ) {
	if ( !before || !after ) return null;
	return {
		held: after.held - before.held,
		deferred: after.deferred - before.deferred,
		mandatory: after.mandatory - before.mandatory,
		mandatoryMs: after.mandatoryMs - before.mandatoryMs,
		ageMaxMs: after.ageMaxMs,
		ageMeanMs: after.ageMeanMs
	};
}

/*
================
poseWorkRow

The window's held, deferred and forced poses, the forced ones' cost, and
the pose age as it ended (--counts).
================
*/
function poseWorkRow( work ) {
	if ( !work ) return "";
	return `  poses held ${work.held} deferred ${work.deferred} forced ${work.mandatory} (${
		work.mandatoryMs.toFixed( 1 )
	} ms) age max ${work.ageMaxMs.toFixed( 0 )} mean ${work.ageMeanMs.toFixed( 0 )} ms`;
}

/*
================
poseRow

The poses the GPU path did not take, by model and reason (--counts).
================
*/
function poseRow( eligibility ) {
	if ( !eligibility ) return "";
	const reasons = Object.entries( eligibility.cpuSampleReasons ?? {} )
		.map( ( [reason, n] ) => `${reason} ${n}` )
		.join( ", " );
	const sampled = `\n${"".padEnd( 13 )} poses ${eligibility.unique}: gpu ${eligibility.gpuSamples}, cpu ${
		reasons || "none"
	}`;
	if ( !eligibility.cpuModels?.length ) return sampled;
	const models = eligibility.cpuModels.slice( 0, 6 )
		.map( row => `${row.model.split( "/" ).pop()} x${row.actors} (${row.reason})` )
		.join( ", " );
	return `${sampled}\n${"".padEnd( 13 )} cpu-only models: ${models}`;
}

/*
================
gpuRow
================
*/
function gpuRow( gpu ) {
	if ( !gpu ) return "";
	const ms = value => value === null || value === undefined ? "?" : value.toFixed( 2 );
	const threads = gpu.threads.map( t => `${t.name} ${(t.busy * 100).toFixed( 0 )}%` ).join( ", " );
	return `\n${"".padEnd( 13 )} gpu process ${gpu.main?.name ?? "(no main thread)"} cpu ${
		ms( gpu.main?.cpuMsPerFrame )
	} wall ${ms( gpu.main?.wallMsPerFrame )} ms/f over ${gpu.frames} traced frames (${
		gpu.fps.toFixed( 0 )
	} fps)  | ${threads}${pageRow( gpu.pageThreads )}`;
}

/*
================
pageRow

The page's own threads (main, workers, compositor) past the busy share,
so a worker's cost is read beside the main thread's.
================
*/
function pageRow( threads ) {
	if ( !threads?.length ) return "";
	const ms = value => value === null || value === undefined ? "?" : value.toFixed( 2 );
	return `\n${"".padEnd( 13 )} page threads cpu ms/f: ${
		threads.map( t => `${t.name} ${ms( t.cpuMsPerFrame )}` ).join( ", " )
	}`;
}
