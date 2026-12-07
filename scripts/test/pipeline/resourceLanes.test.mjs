/*
===========================================================================

resourceLanes.test.mjs - a lane's key holds the code the lane runs, and no more

A lane of the asset build is keyed by what its function reaches
(resourceLanes.mjs, codeStamp.mjs exportsCodeHash): through the lane's
own step table into its steps. Two things would break that, and nothing
else would notice either:

  - a lane calling a step that is not in its own table runs code its key
    does not hold, so a change to that step would replay a stale lane
    (the old module lists had this hole: the world lane ran the animated
    objects and the lizard, and neither was in its key);
  - the lanes' module importing the build's orchestration would put the
    orchestration back into every lane's key, which is the cost this
    design removed: resourceBuild.mjs changed in 16 commits in 14 days
    and each one reran all eight lanes.

===========================================================================
*/
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import * as resourceLanes from "../../build/resourceLanes.mjs";
import { RESOURCE_BUILD_STEPS } from "../../build/resourceBuild.mjs";
import { codeClosure, exportsCodeHash, SETTINGS_TABLE } from "../../build/shared/codeStamp.mjs";

const BUILD_ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../../build" );
const LANES_MODULE = path.join( BUILD_ROOT, "resourceLanes.mjs" );
const ORCHESTRATION = path.join( BUILD_ROOT, "resourceBuild.mjs" );
// How a lane function is told from the module's other exports.
const LANE_NAME = /Lane$/;
const LANE_COUNT = 8;
// What every stubbed step returns: enough of each real result's shape
// for the lane that takes it to go on (a text catalog, a title manifest
// and its scenes, a region's area).
const STEP_RESULT = { textCatalog: {}, primary: { area: "title" }, manifests: [ { area: "title" } ], area: "title" };

/*
================
lanes

The module's lane functions.
================
*/
function lanes() {
	return Object.values( resourceLanes ).filter( value => LANE_NAME.test( value?.name ?? "" ) );
}

/*
================
calledSteps

Runs a lane over stub steps and returns the names of the steps it
called: any name it asks its table for answers with a stub.
================
*/
async function calledSteps( lane ) {
	const called = new Set();
	const stub = ( name ) => async () => {
		called.add( name );
		return STEP_RESULT;
	};
	const steps = new Proxy( {}, { get: ( _target, name ) => stub( name ) } );
	const run = { timed: ( _label, task ) => task(), fanOut: ( tasks ) => Promise.all( tasks.map( task => task() ) ) };
	await lane( run, steps );
	return [ ...called ].sort();
}

test("the build has its eight lanes, each with a key of its own", async () => {
	const keys = [];
	// The keys the lanes run under: the memo stops the settings table
	// (laneMemo.mjs CODE_STOPS), whose answers are a lane part of their
	// own, so the table's bytes are no part of these keys (#5569).
	for ( const lane of lanes() ) {
		keys.push( await exportsCodeHash( resourceLanes.laneSeeds( lane ), undefined, [ SETTINGS_TABLE ] ) );
	}
	assert.equal( keys.length, LANE_COUNT );
	assert.equal( new Set( keys ).size, LANE_COUNT, "no two lanes reach the same code" );
});

test("every step a lane calls is in the table its key reaches", async () => {
	for ( const lane of lanes() ) {
		const allowed = resourceLanes.laneStepNames( lane );
		const outside = (await calledSteps( lane )).filter( name => !allowed.includes( name ) );
		assert.deepEqual( outside, [], `${lane.name} calls steps its key does not hold: ${outside.join( ", " )}` );
	}
});

test("every lane step is the build's step of that name", () => {
	for ( const [name, step] of Object.entries( resourceLanes.LANE_STEPS ) ) {
		assert.equal( RESOURCE_BUILD_STEPS[name], step, `${name} has one production function, named beside its lane` );
	}
});

test("the lanes' module does not reach the build's orchestration", async () => {
	const closure = await codeClosure( LANES_MODULE );
	assert.ok( closure.includes( LANES_MODULE ) );
	assert.equal( closure.includes( ORCHESTRATION ), false, "resourceBuild.mjs would join every lane's key again" );
});
