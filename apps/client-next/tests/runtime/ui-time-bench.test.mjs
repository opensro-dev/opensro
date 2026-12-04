/*
===========================================================================

ui-time-bench.test.mjs - a UI phase's time is the samples with it on the stack

ui-time-bench.mjs divides each phase's inclusive profile time by the frames
drawn. A sample counts once for a phase anywhere on its stack, however
deep, and never for a phase off it.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";

const { phaseTimes } = await import( "../../tools/perf/bench/ui-time-bench.mjs" );

/*
================
node

A profile node for function name in file url, with its children.
================
*/
function node( id, name, url, children = [] ) {
	return { id, callFrame: { functionName: name, url }, children };
}

test("each phase sums the samples it is on the stack of, nested or not", () => {
	const profile = {
		nodes: [
			node( 1, "", "", [ 2 ] ),
			node( 2, "frame", "http://x/src/engine/runtime/renderer/renderer.ts?t=1", [ 3, 4 ] ),
			node( 3, "step", "http://x/src/engine/runtime/ui/ui.ts", [ 5 ] ),
			node( 4, "draw", "http://x/src/engine/runtime/ui/frame/frame.ts" ),
			node( 5, "step", "http://x/src/engine/runtime/ui/ui.ts" )
		],
		samples: [ 3, 4, 5, 1 ],
		timeDeltas: [ 1000, 2000, 500, 4000 ]
	};
	const totals = phaseTimes( profile, [ "frame renderer/renderer.ts", "step ui/ui.ts", "draw frame/frame.ts" ] );
	assert.deepEqual( totals, {
		"frame renderer/renderer.ts": 3.5,
		"step ui/ui.ts": 1.5,
		"draw frame/frame.ts": 2
	} );
});
