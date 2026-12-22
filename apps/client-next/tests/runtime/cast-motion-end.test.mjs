/*
===========================================================================

cast-motion-end.test.mjs - a skill decoration ends with its last clip

The server publishes no close at the natural end of an action; the client
ends the cast on its own last motion stage (8E60C0 -> 8DCF40). These tests
pin the motion-end owner: a drawn cast holds until the presentation reports
its clip's end, an undrawn one ends after its authored window, and the
action lock follows the clip rather than the data window.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createCastMotionEnds } = await import( "../../src/engine/foundation/gameplay/cast-motion-end.ts" );
const { createCastMotionLock } = await import( "../../src/engine/foundation/gameplay/cast-motion-lock.ts" );

const LOCAL = 7;
// Soul Spear - Emperor: a chain root whose one clip carries both stages.
const SOUL_SPEAR = 19134;
const SOUL_SPEAR_ACTION_MS = 2000;
const WALL = 500;

/*
================
cast
================
*/
/** @param {number} token @param {number} skill @param {object} [extra] */
function cast( token, skill, extra = {} ) {
	return { token, caster: LOCAL, skill, receivedAtMs: 1000, ...extra };
}

/*
================
windows
================
*/
/** @param {number} skill */
function windows( skill ) {
	if ( skill === SOUL_SPEAR ) return { actionMs: SOUL_SPEAR_ACTION_MS };
	if ( skill === WALL ) return { actionMs: 1000, holdsCaster: true };
	return undefined;
}

test("a drawn cast runs until its reported clip end, past its data window", () => {
	const ends = createCastMotionEnds(), c = cast( 1, SOUL_SPEAR );
	ends.report( [ { token: 1 } ] );
	assert.equal( ends.running( c, 1000 + SOUL_SPEAR_ACTION_MS + 500, windows( SOUL_SPEAR ) ), true );
	assert.deepEqual( ends.due( [ c ], 1000 + SOUL_SPEAR_ACTION_MS + 500, windows ), [] );
	ends.report( [ { token: 1, atMs: 4700 } ] );
	assert.equal( ends.running( c, 4699, windows( SOUL_SPEAR ) ), true );
	assert.equal( ends.running( c, 4700, windows( SOUL_SPEAR ) ), false );
	assert.deepEqual( ends.due( [ c ], 4700, windows ), [ { token: 1, atMs: 4700 } ] );
});

test("the first reported end wins; a later report does not move it", () => {
	const ends = createCastMotionEnds(), c = cast( 2, SOUL_SPEAR );
	ends.report( [ { token: 2, atMs: 3000 } ] );
	ends.report( [ { token: 2, atMs: 9000 } ] );
	assert.deepEqual( ends.due( [ c ], 3000, windows ), [ { token: 2, atMs: 3000 } ] );
});

test("an undrawn cast ends after its window plus slack, counted from its last stage", () => {
	const ends = createCastMotionEnds();
	const root = cast( 3, SOUL_SPEAR, { continuedAtMs: 2000 } );
	assert.deepEqual( ends.due( [ root ], 2000 + SOUL_SPEAR_ACTION_MS + 999, windows ), [] );
	const due = ends.due( [ root ], 2000 + SOUL_SPEAR_ACTION_MS + 1000, windows );
	assert.deepEqual( due, [ { token: 3, atMs: 2000 + SOUL_SPEAR_ACTION_MS + 1000 } ] );
	assert.equal( ends.running( root, 2000 + SOUL_SPEAR_ACTION_MS - 1, windows( SOUL_SPEAR ) ), true );
	assert.equal( ends.running( root, 2000 + SOUL_SPEAR_ACTION_MS, windows( SOUL_SPEAR ) ), false );
});

test("a held wall, a cancelled cast and a result-only instance never end by timer", () => {
	const ends = createCastMotionEnds(), late = 1e9;
	const casts = [
		cast( 4, WALL ),
		cast( 5, SOUL_SPEAR, { cancelledAtMs: 1500 } ),
		cast( 6, SOUL_SPEAR, { resultOnly: true } ),
		cast( 7, 999 )
	];
	assert.deepEqual( ends.due( casts, late, windows ), [] );
});

test("prune forgets tokens that left the cast table", () => {
	const ends = createCastMotionEnds(), c = cast( 8, SOUL_SPEAR );
	ends.report( [ { token: 8, atMs: 5000 } ] );
	ends.prune( [] );
	// Forgotten: the cast, were it still published, is undrawn again.
	assert.equal( ends.running( c, 1500, windows( SOUL_SPEAR ) ), true );
	assert.equal( ends.running( c, 1000 + SOUL_SPEAR_ACTION_MS, windows( SOUL_SPEAR ) ), false );
});

test("the action lock follows the drawn clip, a chain root included", () => {
	const lock = createCastMotionLock(), ends = createCastMotionEnds();
	const none = { ID: 0, Level: 0 };
	lock.catalog( [ {
		id: SOUL_SPEAR,
		group: 1,
		level: 1,
		name: "SKILL_CH_SPEAR_STUN_D",
		spCost: 0,
		trainable: false,
		targetRequired: true,
		cooldownMs: 0,
		masteries: [ none, none ],
		prerequisites: [ none, none, none ],
		actionMs: SOUL_SPEAR_ACTION_MS,
		chain: true
	} ] );
	const c = cast( 9, SOUL_SPEAR );
	ends.report( [ { token: 9 } ] );
	assert.equal( lock.locked( [ c ], LOCAL, 1000 + SOUL_SPEAR_ACTION_MS + 1500, false, ends.running ), true );
	ends.report( [ { token: 9, atMs: 4700 } ] );
	assert.equal( lock.locked( [ c ], LOCAL, 4699, false, ends.running ), true );
	assert.equal( lock.locked( [ c ], LOCAL, 4700, false, ends.running ), false );
});
