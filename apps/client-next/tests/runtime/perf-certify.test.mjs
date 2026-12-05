/*
===========================================================================

perf-certify.test.mjs - the 500 FPS drag milestone's certification preset

fps-bench --certify fills the milestone's budget where the command line
names none, narrows the default scenarios to drag, and refuses options
whose overhead or cadence would change the figures (tools/perf/core/certify.mjs).

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { applyCertification, CERTIFY_FPS } from "../../tools/perf/core/certify.mjs";
import { parseBudget } from "../../tools/perf/core/frame-budget.mjs";

const ALL_SCENARIOS = [ "still", "drag", "move" ];

/*
================
options
================
*/
function options( extra = {} ) {
	return { cpuBudget: [], frameP99: 0, only: ALL_SCENARIOS, frameLimit: 0, ...extra };
}

test("certification fills the milestone budget and runs drag by default", () => {
	const certified = options();
	applyCertification( certified, ALL_SCENARIOS );
	assert.deepEqual( certified.only, [ "drag" ] );
	const budget = parseBudget( certified.cpuBudget, 0, { frameP99: certified.frameP99, minFps: CERTIFY_FPS } );
	assert.equal( CERTIFY_FPS, 500 );
	assert.ok( budget );
	assert.equal( budget.p99, 2 );
	assert.deepEqual( [ budget.cpuMean, budget.cpuP95, budget.cpuP99 ].map( ms => ms.toFixed( 2 ) ), [
		"1.44",
		"1.68",
		"1.92"
	] );
});

test("certification keeps what the command line names", () => {
	const named = options( { cpuBudget: [ "3", "3.5", "4" ], frameP99: 4, only: [ "still" ] } );
	applyCertification( named, ALL_SCENARIOS );
	assert.deepEqual( named.cpuBudget, [ "3", "3.5", "4" ] );
	assert.equal( named.frameP99, 4 );
	assert.deepEqual( named.only, [ "still" ] );
});

test("certification refuses profilers and pacing, naming each", () => {
	assert.throws(
		() => applyCertification( options( { cpu: true, paced: true } ), ALL_SCENARIOS ),
		/drop cpu, paced$/
	);
	assert.throws( () => applyCertification( options( { frameLimit: 240 } ), ALL_SCENARIOS ), /drop frameLimit$/ );
});
