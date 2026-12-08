/*
===========================================================================

modifier-keys.mjs - the port's model key dispatch against original AE0380

Run by the BSR audit (pnpm audit:bsr --verify). Each case is an authored
key set and the dispatch ranges one frame hands the emission. The
original walks the keys as its std::map
(tools/native/native-modifier-keys.py); the port's animation emission
admits particles for the same model. Both must activate the same authored
entries in the same order: allocation follows the original's time-first
key dispatch, while rendering keeps authored order.

Writes temp/artifacts/bsr-parity/modifier-keys-native.json.

===========================================================================
*/
import assert from "node:assert/strict";
import { loadClientModule, reportFolder, runOracle, writeReport } from "../harness.mjs";

const SOURCE = "src/engine/foundation/animation/animation-emission.ts";
const ORACLE = "tools/native/native-modifier-keys.py";
const REPORT = "modifier-keys-native.json";
// Authored key sets: none, one at zero, duplicates at the ends, and a
// retail set's spacing.
const KEY_SETS = [ [], [ 0 ], [ 0, 100, 100, 999, 1000 ], [ 381, 2240, 2732, 3206 ] ];
// Dispatch ranges: empty, single ms, around keys, a wrap in two ranges,
// and one range past every key.
const RANGE_SETS = [
	[ [ 0, 0 ] ],
	[ [ 0, 1 ] ],
	[ [ 0, 100 ] ],
	[ [ 100, 101 ] ],
	[ [ 0, 1000 ] ],
	[ [ 999, 1000 ], [ 0, 100 ] ],
	[ [ 0, 3300 ] ]
];
// One kind-1 modifier on state 0 of the default set, with the base words
// a retail particle modifier carries (0.5f, 1, 48, -1, 0, 0).
const SET_NAME = "default";
const MODIFIER_KIND = 1;
const BASE_WORDS = [ 1056964608, 1, 48, 4294967295, 0, 0 ];
const ENTRY_PATH = /test(\d+)/;
// The frame the emission steps: no time passes, every effect is ready,
// room for 100 emitters, night, no snapshot or age, 10 s effects.
const STEP_SECONDS = 0;
const CAPACITY = 100;
const NIGHT = true;
const EFFECT_SECONDS = 10;
const ACTOR_GID = 99;
const FUNCTIONS = [ "AE0380", "ADF890" ];
const QUALIFICATION = "Original key traversal; virtual activation receiver stubbed. " +
	"Production wrapper admission compared by authored entry.";

/*
================
authoredEntry

One modifier entry at key, named by its authored index.
================
*/
function authoredEntry( key, index ) {
	return {
		field00: 1,
		effectPath: "system/test" + index + ".efp",
		boneName: "",
		vector3c: [ 0, 0, 0 ],
		field4c: key,
		flags50: [ 0, 0, 0 ],
		flag53: 0
	};
}

/*
================
portEntries

The authored entries the port's emission activates for one case, in
allocation order.
================
*/
function portEntries( emission, { keys, ranges } ) {
	let serial = 0;
	const owner = emission.createAnimationEmission( () => ++serial ), selector = { set: SET_NAME, state: 0 };
	const sets = emission.modelAnimationParticles( [ {
		kind: MODIFIER_KIND,
		stateId: 0,
		animationSetName: SET_NAME,
		baseWords: BASE_WORDS,
		entries: keys.map( authoredEntry )
	} ] );
	const actor = {
		gid: ACTOR_GID,
		model: "body",
		pose: { regionId: 257, x: 0, y: 0, z: 0, yaw: 0 },
		scale: 1,
		clip: "stand",
		time: 0,
		loop: true,
		modelAnimation: {
			selected: selector,
			revision: 0,
			notifies: { restarted: [], dispatch: [ { selector, ranges } ] }
		}
	};
	const rows = owner.step(
		[ { actor, sets } ],
		STEP_SECONDS,
		() => true,
		CAPACITY,
		NIGHT,
		() => null,
		() => 0,
		() => EFFECT_SECONDS
	);
	return rows.sort( ( a, b ) => a.gid - b.gid ).map( row => Number( ENTRY_PATH.exec( row.model )[1] ) );
}

/*
================
main
================
*/
async function main() {
	const emission = await loadClientModule( SOURCE );
	const cases = KEY_SETS.flatMap( keys => RANGE_SETS.map( ranges => ({ keys, ranges }) ) );
	const native = runOracle( ORACLE, cases );
	assert.deepEqual( cases.map( c => portEntries( emission, c ) ), native );
	const report = { functions: FUNCTIONS, cases: cases.length, differences: 0, qualification: QUALIFICATION };
	writeReport( reportFolder( "bsr-parity" ), report, REPORT );
	console.log( JSON.stringify( report ) );
}

await main();
