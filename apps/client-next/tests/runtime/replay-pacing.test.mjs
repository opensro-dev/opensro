/*
===========================================================================

replay-pacing.test.mjs - game frame timing and Chrome presentation reports

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { traceFrames } from "../../tools/perf/replay/trace-frames.mjs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	collectionReport,
	collectGpuSamples,
	displaySummary,
	frameReport,
	gpuWindow,
	presentationReport
} from "../../tools/perf/replay/window-capture.mjs";

test("GC trace matches only the replay main thread and separates gap overlap from callback overlap", () => {
	const mark = { ts: 200000, pid: 3, tid: 44 };
	const event = {
		...mark,
		ts: 207000,
		name: "MajorGC",
		dur: 12000,
		ph: "X",
		args: { usedHeapSizeBefore: 9000, usedHeapSizeAfter: 5000 }
	};
	const gc = collectionReport(
		[ event, { ...event, pid: 6 }, { ...event, tid: 45 }, { ...event, name: "V8.GC_MARK_COMPACTOR" }, {
			...event,
			name: "MinorGC",
			ts: 229000,
			dur: 500
		} ],
		mark,
		[ 202, 206, 222, 226, 240 ],
		[ 5, 26 ],
		{ timeOriginMs: 1000, stageRows: [ [ 15, null, {}, 506, 917 ] ] },
		1500
	);
	assert.deepEqual( gc.pauses, [
		{ kind: "MajorGC", at: 7, ms: 12, before: 9000, after: 5000, frameId: 917, held: true },
		{ kind: "MinorGC", at: 29, ms: .5, before: 9000, after: 5000, frameId: undefined, held: false }
	] );
	assert.deepEqual( gc.gaps, [ { from: 6, to: 22, held: true, overlap: [ 7 ] }, {
		from: 26,
		to: 40,
		held: false,
		overlap: [ 29 ]
	} ] );
});

test("overlapping timestamp reads preserve early frames and join the drag by render ID", () => {
	const sample = ( sequence, ms ) => ({ sequence, frameId: sequence + 10, passes: [ { name: "main", ms } ] });
	let rows = [ sample( 1, 50 ) ], tick = () => {}, stopped = false, completed = 1;
	const finish = collectGpuSamples(
		/** @type {any} */ ({
			__benchRuntime: {
				gpuTiming: () => ({
					enabled: true,
					supported: true,
					failed: 0,
					skipped: 2,
					omittedPasses: 0,
					completed,
					samples: rows
				})
			},
			setInterval( read ) {
				tick = read;
				return 42;
			},
			clearInterval( id ) {
				assert.equal( id, 42 );
				stopped = true;
			}
		})
	);
	rows = [ sample( 3, 3 ), sample( 2, 1 ) ];
	tick();
	rows = [ sample( 2, 1 ), sample( 4, 5 ) ];
	tick();
	rows = [ sample( 5, 6 ) ];
	completed = 5;
	const timed = finish();
	assert.ok( stopped );
	assert.equal( timed.samples.length, 4 );
	assert.equal( timed.missing, 0 );
	assert.equal( timed.skipped, 0 );
	const probe = {
		timeOriginMs: 2000,
		stageRows: [ [ 1, 0, {}, 10, 12 ], [ 1, 0, {}, 20, 13 ], [ 1, 0, {}, 40, 14 ] ]
	};
	const data = gpuWindow( timed.samples, probe, { start: 2010, end: 2020 } );
	assert.equal( data.gpuTime?.meanMs, 3 );
	assert.equal( data.gpuPress?.meanMs, 2 );
	assert.deepEqual( data.gpuCoverage, { frames: 3, pressed: 2 } );
});

test("Chrome frame timing pairs only one enclosed game callback with a main commit", () => {
	const epoch = 7000;
	const mark = { pid: 7, name: "sro-replay-start", ts: 1000 };
	const events = [ mark ];
	const report = ( time, duration ) => {
		const data = { pid: 7, id2: { local: "reused" }, name: "PipelineReporter" };
		const args = { frame_reporter: { has_main_animation: true, state: "STATE_PRESENTED_ALL" } };
		const main = { ...data, name: "SendBeginMainFrameToCommit" };
		const ts = mark.ts + time * 1000;
		events.push( { ...data, ph: "b", ts, args }, { ...main, ph: "b", ts: ts + 500 }, {
			...main,
			ph: "e",
			ts: ts + duration * 1000
		}, { ...data, ph: "e", ts: ts + duration * 1000 + 500 } );
	};
	report( 1, 4 );
	report( 7, 3 );
	report( 13, 8 );
	const stageRows = [ 2, 8, 14, 18 ].map( ( start, i ) => [ i === 1 ? 3 : 1, 0, {}, start, i + 10 ] );
	const result = traceFrames( events.reverse(), epoch, { timeOriginMs: epoch, stageRows }, {
		start: epoch,
		end: epoch + 6
	} );
	assert.deepEqual( result.frames.map( row => row.frameId ), [ 10, undefined, undefined ] );
	assert.deepEqual( result.frames.map( row => row.held ), [ true, false, false ] );
	assert.equal( result.unlinked, 3 );
	assert.equal( result.unmatched, 1 );
	assert.equal( result.ambiguous, 1 );
});

test("the completed replay shows measured presentation gaps even when the tail runs faster", () => {
	const main = { frames: 500, fps: 240, p95Ms: 4.2, maxMs: 8, over8Ms: 0 };
	const press = { ...main, fps: 215, p95Ms: 8.3, maxMs: 120, over8Ms: 19 };
	assert.match(
		displaySummary( { ...main, press }, true ),
		/During drag \/ Chrome unlocked\n215 Chrome presentations\/s\np95 8.3 ms \/ max 120 ms\n19 gaps over 8 ms/
	);
	assert.match( displaySummary( main, false ), /Whole replay \/ Display sync\n240 Chrome presentations/ );
});

test("presentation reports match full updates within the marked tab, clock window and process", () => {
	const events = [ { pid: 7, name: "sro-replay-start", ts: 1000 } ];
	const slice = ( id, ts, state = "STATE_PRESENTED_ALL", pid = 7, frame_type = "" ) => {
		const data = { name: "PipelineReporter", id2: { local: id }, pid };
		const args = { frame_reporter: { has_main_animation: true, state, frame_type } };
		events.push( { ...data, ph: "b", ts: ts - 500, args }, { ...data, ph: "e", ts } );
	};
	slice( "a", 900 );
	slice( "a", 2000 );
	slice( "b", 2000 );
	slice( "a", 3000, "STATE_DROPPED" );
	slice( "b", 3200, "STATE_PRESENTED_PARTIAL" );
	slice( "c", 3500, "STATE_PRESENTED_ALL", 8 );
	slice( "d", 3600, "STATE_PRESENTED_ALL", 7, "FORKED" );
	slice( "a", 6000 );
	slice( "b", 14000 );
	slice( "a", 20000 );
	assert.deepEqual( presentationReport( events.reverse(), 14 ), {
		...frameReport( [ 2, 6, 14 ], 0, 15 ),
		perSecond: [],
		dropped: 1
	} );
	const duringPress = presentationReport( events, 14, [ 5, 14 ] );
	assert.ok( "press" in duringPress );
	assert.deepEqual( duringPress.press, frameReport( [ 6, 14 ], 0, 15 ) );
	assert.deepEqual( duringPress.pressStampsUs, [ 0, 8000 ] );
	slice( "f", 1001000 );
	assert.deepEqual( presentationReport( events, 2100 ).perSecond, [ 4, 1 ] );
	assert.throws( () => presentationReport( [], 14 ), /Missing replay/ );
	assert.throws( () => presentationReport( events, 1 ), /No usable/ );
});

test("two seconds of finished frames include a stall before the last 120 updates and exclude hidden work", async () => {
	const { createTelemetry } = await import( pathToFileURL( "src/engine/runtime/runtime-telemetry.ts" ).href );
	const results = [];
	const clock = createTelemetry( {
		overload() {},
		gpuTiming() {},
		gpuWork: () => ({}),
		characters: () => ({}),
		visibleGroups() {},
		pingMs() {},
		build() {},
		present: value => results.push( value )
	}, false );
	clock.record( 1, 0, 1 );
	clock.record( 501, 1, 501 );
	for ( let i = 1; i <= 750; i++ ) clock.record( 501 + i * 2, 1, 501 + i * 2 );
	clock.publish( 2001, 752 );
	assert.equal( results[0].fps, 375.5 );
	assert.equal( results[0].maxFrameMs, 500 );
	assert.equal( results[0].p95FrameMs, 2 );
	clock.record( 2200, 1, undefined );
	clock.record( 5000, 1, 5000 );
	clock.record( 5010, 1, 5010 );
	clock.publish( 5010, 755 );
	assert.equal( results[1].fps, 100 );
	assert.equal( results[1].maxFrameMs, 10 );
});
