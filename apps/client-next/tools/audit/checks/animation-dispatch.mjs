/*
===========================================================================

animation-dispatch.mjs - the port's timed animation dispatch against original ADD670/AE05D0/AE0450

Run by the BSR audit (pnpm audit:bsr --verify). Each case is a set of
timed layers (clip length and weight), the frame deltas they advance by
and, for some, the weights of every frame. The original group update runs
them in constructed state 3 at rate 1
(tools/native/native-animation-dispatch.py); the port's animation
dispatch steps the same layers. Every frame's dispatched [layer, from, to]
ranges must match.

One difference is sanctioned and counted: the port wraps a cursor on >=
where AE05F0 wraps on >, so when a cursor lands exactly on the clip
length the original dispatches one extra whole cycle. A frame is accepted
only when the original's ranges equal the port's with exactly one full
[0, length] cycle removed per layer; every other difference fails.

Writes temp/artifacts/bsr-parity/animation-dispatch-native.json.

===========================================================================
*/
import assert from "node:assert/strict";
import { loadClientModule, reportFolder, runOracle, writeReport } from "../harness.mjs";

const SOURCE = "src/engine/foundation/animation/animation-dispatch.ts";
const ORACLE = "tools/native/native-animation-dispatch.py";
const REPORT = "animation-dispatch-native.json";
// Two-layer clip lengths and the fixed weights each is stepped with.
const PAIR_DURATIONS = [ [ 1000, 2000 ], [ 333, 777 ], [ 1, 3 ], [ 999, 1001 ] ];
const PAIR_WEIGHTS = [ [ 1, 1 ], [ 0.1, 0.3 ], [ 0, 1 ], [ 0.33333334, 0.6666667 ], [ 0, 0 ] ];
const PAIR_STEPS = [ 0, 4, 16, 199, 500, 3000, 1, 1000 ];
// Pairs whose weights change every frame, as a crossfade does.
const FADE_DURATIONS = [ [ 1000, 2000 ], [ 333, 777 ] ];
const FADE_STEPS = [ 16, 199, 500, 4, 16, 100, 50, 3000 ];
const FADE_WEIGHTS = [ [ 1, 0 ], [ 0.9, 0.1 ], [ 0.1, 0.9 ], [ 0, 1 ], [ 0.3, 0.7 ], [ 0.8, 0.2 ], [ 1, 0 ], [
	0.5,
	0.5
] ];
// A 600 ms clip handing over to a 4000 ms one over 49 4 ms frames.
const HANDOVER_LAYERS = [ { duration: 600, weight: 1 }, { duration: 4000, weight: 0 } ];
const HANDOVER_FIRST_STEP = 350;
const HANDOVER_FRAMES = 49;
const HANDOVER_STEP = 4;
// Single clips stepped onto their exact boundaries: stationary equality
// and the overflow wrap after it.
const BOUNDARY_DURATIONS = [ 1, 333, 1000 ];
const FUNCTION_VAS = [ "ADD670", "AE05D0", "AE0450" ];
const QUALIFICATION = "Original-instruction comparison of timed-list group arithmetic, installation cursor " +
	"update and dispatch ranges in constructed state 3 at rate 1. Zero unexplained differences. " +
	"documentedDeviations counts frames where the original repeats one whole cycle after a cursor lands " +
	"exactly on the clip length (AE05F0 wraps on >, AE05BC retains modulo); the port wraps on >= so a " +
	"high-refresh delta does not repeat it every cycle. Each such frame is asserted to differ by exactly " +
	"one full cycle per layer. Key/sound/motion receivers are boundaries; event-lane lifetimes remain " +
	"presenter-owned.";

/*
================
buildCases
================
*/
function buildCases() {
	const cases = [];
	for ( const durations of PAIR_DURATIONS ) {
		cases.push( ...PAIR_WEIGHTS.map( weights => ({
			layers: durations.map( ( duration, i ) => ({ duration, weight: weights[i] }) ),
			steps: PAIR_STEPS
		}) ) );
	}
	cases.push( ...FADE_DURATIONS.map( durations => ({
		layers: durations.map( duration => ({ duration, weight: 1 }) ),
		steps: FADE_STEPS,
		weights: FADE_WEIGHTS
	}) ) );
	const handover = Array.from( { length: HANDOVER_FRAMES }, ( _, i ) => (i + 1) / (HANDOVER_FRAMES + 1) );
	cases.push( {
		layers: HANDOVER_LAYERS,
		steps: [ HANDOVER_FIRST_STEP, ...handover.map( () => HANDOVER_STEP ) ],
		weights: [ [ 1, 0 ], ...handover.map( share => [ 1 - share, share ] ) ]
	} );
	cases.push( ...BOUNDARY_DURATIONS.map( duration => ({
		layers: [ { duration, weight: 1 } ],
		steps: [ duration - 1, 1, 0, 1, 1, duration, 0 ]
	}) ) );
	return cases;
}

/*
================
portFrames

The [layer, from, to] ranges the port dispatches on every frame of one
case.
================
*/
function portFrames( dispatch, c ) {
	const owner = dispatch.createAnimationDispatch();
	const layers = c.layers.map( ( layer, i ) => ({
		clip: String( i ),
		time: 0,
		weight: layer.weight,
		loop: true,
		lane: "timed",
		activation: Object.freeze( { started: 0 } )
	}) );
	const length = clip => c.layers[Number( clip )].duration;
	return c.steps.map( ( delta, frame ) => {
		if ( c.weights ) setWeights( layers, c.weights[frame] );
		return owner.step( layers, delta, length ).flatMap( layerRanges );
	} );
}

/*
================
setWeights
================
*/
function setWeights( layers, weights ) {
	for ( let i = 0; i < layers.length; i++ ) layers[i].weight = weights[i];
}

/*
================
layerRanges

One dispatched row as [layer, from, to] ranges.
================
*/
function layerRanges( row ) {
	return row.ranges.map( ( [from, to] ) => [ Number( row.layer.clip ), from, to ] );
}

/*
================
byLayer
================
*/
function byLayer( rows ) {
	const grouped = new Map();
	for ( const row of rows ) grouped.set( row[0], [ ...(grouped.get( row[0] ) ?? []), row ] );
	return grouped;
}

/*
================
isRepeatedCycle

Whether the original's frame equals the port's with exactly one whole
[0, length] cycle removed from every layer.
================
*/
function isRepeatedCycle( want, got, durations ) {
	const wanted = byLayer( want ), gotten = byLayer( got );
	for ( const layer of new Set( [ ...wanted.keys(), ...gotten.keys() ] ) ) {
		const rows = [ ...(wanted.get( layer ) ?? []) ];
		const cycle = rows.findIndex( ( [, from, to] ) => from === 0 && to === durations[layer] );
		if ( cycle < 0 ) return false;
		rows.splice( cycle, 1 );
		if ( JSON.stringify( rows ) !== JSON.stringify( gotten.get( layer ) ?? [] ) ) return false;
	}
	return true;
}

/*
================
countDeviations

Compares every frame; returns how many differ by the sanctioned
repeated cycle and fails on any other difference.
================
*/
function countDeviations( cases, expected, actual ) {
	const frames = cases.flatMap( ( c, ci ) => c.steps.map( ( _, fi ) => [ ci, fi ] ) );
	let deviations = 0;
	for ( const [ci, fi] of frames ) {
		const want = expected[ci][fi], got = actual[ci][fi];
		if ( JSON.stringify( want ) === JSON.stringify( got ) ) continue;
		const durations = cases[ci].layers.map( layer => layer.duration );
		assert.ok(
			isRepeatedCycle( want, got, durations ),
			`case ${ci} frame ${fi} differs beyond the equality-boundary repeated cycle`
		);
		deviations++;
	}
	return deviations;
}

/*
================
main
================
*/
async function main() {
	const dispatch = await loadClientModule( SOURCE );
	const cases = buildCases();
	const expected = runOracle( ORACLE, cases );
	const actual = cases.map( c => portFrames( dispatch, c ) );
	const report = {
		functionVas: FUNCTION_VAS,
		cases: cases.length,
		frames: cases.reduce( ( n, c ) => n + c.steps.length, 0 ),
		differences: 0,
		documentedDeviations: countDeviations( cases, expected, actual ),
		qualification: QUALIFICATION
	};
	writeReport( reportFolder( "bsr-parity" ), report, REPORT );
	console.log( JSON.stringify( report ) );
}

await main();
