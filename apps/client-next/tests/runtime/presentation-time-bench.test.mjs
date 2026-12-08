/*
===========================================================================

presentation-time-bench.test.mjs - the census bench's reading of a profile

presentation-time-bench.mjs steps census scenarios under the V8 profiler
and divides each presentation owner's inclusive time by the frames
stepped (tools/perf/bench/ui-time-bench.mjs phaseTimes). The owners are
keyed as "function file": these tests pin the bench's arguments, its
printed line, and that a sample under an owner counts for that owner.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";

const { parseArgs, formatRow, PHASES } = await import( "../../tools/perf/bench/presentation-time-bench.mjs" );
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

test("the bench defaults to the census pair and takes its windows from flags", () => {
	assert.deepEqual( parseArgs( [] ), {
		warmup: 1500,
		frames: 240,
		seed: 1,
		out: "",
		scenarios: [ "standing", "walkers" ]
	} );
	assert.deepEqual( parseArgs( [ "--warmup", "10", "--frames", "30", "--seed", "7", "--out", "prof", "combat" ] ), {
		warmup: 10,
		frames: 30,
		seed: 7,
		out: "prof",
		scenarios: [ "combat" ]
	} );
	assert.throws( () => parseArgs( [ "no-such-census" ] ), /unknown scenario no-such-census/ );
});

test("a sample under an owner counts for that owner, and only there", () => {
	const profile = {
		nodes: [
			node( 1, "", "", [ 2 ] ),
			node( 2, "step", "x/tools/perf/presentation/harness.mjs", [ 3, 4 ] ),
			node( 3, "advanceEmitter", "x/renderer/characters/character-emitters.ts", [ 5 ] ),
			node( 4, "prepareGroup", "x/renderer/characters/character-draws.ts" ),
			node( 5, "holderSocket", "x/renderer/characters/actor-transforms.ts" )
		],
		samples: [ 3, 4, 5 ],
		timeDeltas: [ 1000, 2000, 500 ]
	};
	const totals = phaseTimes( profile, PHASES.map( ( [, key] ) => key ) );
	assert.deepEqual( totals, {
		"advanceEmitter characters/character-emitters.ts": 1.5,
		"holderSocket characters/actor-transforms.ts": 0.5,
		"prepareGroup characters/character-draws.ts": 2,
		"presentActors characters/characters.ts": 0,
		"present characters/actor-motion.ts": 0,
		"resolve characters/actor-appearance.ts": 0
	} );
});

test("the printed line names the scenario, its frames, wall and owners", () => {
	const line = formatRow( {
		scenario: "standing",
		frames: 240,
		wallPerFrame: 21.04,
		perFrame: { emitters: 3.512, "batch groups": 0 }
	} );
	assert.match(
		line,
		/^standing +240 frames  wall 21\.0 ms\/frame  ms\/frame: emitters 3\.512, batch groups 0\.000$/
	);
});
