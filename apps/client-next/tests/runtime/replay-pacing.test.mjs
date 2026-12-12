/*
===========================================================================

replay-pacing.test.mjs - game frame timing and Chrome presentation reports

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	collectGpuSamples,
	frameReport,
	gpuWindow,
	presentationReport
} from "../../tools/perf/replay/window-capture.mjs";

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
	clock.record( 2200, 1, undefined );
	clock.record( 5000, 1, 5000 );
	clock.record( 5010, 1, 5010 );
	clock.publish( 5010, 755 );
	assert.equal( results[1].fps, 100 );
});
