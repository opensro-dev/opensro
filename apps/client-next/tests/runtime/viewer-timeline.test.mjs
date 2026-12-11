/*
===========================================================================

viewer-timeline.test.mjs - the viewer's load report says where time went

Each stage is marked once, on the page's clock; the worker's download
records, stamped on the epoch clock, land on the same clock through the
page's origin; the summary line names every reached stage and the
downloads, and only a traced page logs each mark and the slowest reads.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createViewerTimeline, downloadsOf, viewerTraceRequested } = await import(
	"../../src/engine/runtime/viewer/viewer-timeline.ts"
);

// The page's epoch origin in the fakes below.
const ORIGIN = 1_700_000_000_000;

/*
================
download

One worker download record, started at page millisecond startMs.
================
*/
/**
 * @param {string} path
 * @param {number} startMs
 * @param {number} durationMs
 * @param {number} bytes
 * @returns {import("../../src/engine/contracts/assets.ts").AssetRequestTiming}
 */
function download( path, startMs, durationMs, bytes ) {
	return { path, startedAtMs: ORIGIN + startMs, firstByteMs: 5, durationMs, bytes, outcome: "ok" };
}

/*
================
fakeClock

A page clock the test moves by hand, and the lines it logged.
================
*/
function fakeClock() {
	const clock = { at: 0, lines: /** @type {string[]} */ ([]) };
	return {
		clock,
		ports: { now: () => clock.at, origin: ORIGIN, log: line => clock.lines.push( line ) }
	};
}

test("a stage is marked once, at its first arrival", () => {
	const { clock, ports } = fakeClock();
	const timeline = createViewerTimeline( false, ports );
	clock.at = 120;
	timeline.mark( "entry" );
	clock.at = 900;
	timeline.mark( "entry" );
	timeline.mark( "renderer" );
	assert.deepEqual( timeline.report( [] ).marks, { entry: 120, renderer: 900 } );
	assert.equal( timeline.has( "catalogue" ), false );
});

test("downloads land on the page's clock: first start, last end, slowest first", () => {
	const downloads = downloadsOf( [
		download( "/a.bin", 400, 100, 1000 ),
		download( "/b.bin", 250, 600, 3000 ),
		{ path: "/old.bin", firstByteMs: 1, durationMs: 9, bytes: 24, outcome: /** @type {const} */ ("ok") }
	], ORIGIN );
	assert.equal( downloads.count, 3 );
	assert.equal( downloads.bytes, 4024 );
	assert.equal( downloads.firstStartMs, 250 );
	assert.equal( downloads.lastEndMs, 850 );
	assert.deepEqual( downloads.slowest.map( slow => slow.path ), [ "/b.bin", "/a.bin" ] );
});

test("every page logs one summary line; a traced page logs each mark and the slowest reads", () => {
	for ( const trace of [ false, true ] ) {
		const { clock, ports } = fakeClock();
		const timeline = createViewerTimeline( trace, ports );
		clock.at = 300;
		timeline.mark( "renderer" );
		clock.at = 700;
		timeline.mark( "picture" );
		timeline.report( [ download( "/packs/manifest.json", 310, 200, 2 * 1024 * 1024 ) ] );
		const summary = clock.lines.find( line => line.includes( "ms:" ) );
		assert.equal( summary, "[viewer] ms: renderer 300, picture 700; 1 downloads, 2.0 MB from 310 to 510" );
		assert.equal( clock.lines.length, trace ? 4 : 1, clock.lines.join( "\n" ) );
	}
});

test("trace=1 in the query turns the trace on", () => {
	assert.equal( viewerTraceRequested( "?look=abc&trace=1" ), true );
	assert.equal( viewerTraceRequested( "?look=abc" ), false );
});
