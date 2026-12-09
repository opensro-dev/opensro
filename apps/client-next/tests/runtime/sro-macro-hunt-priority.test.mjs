/*
===========================================================================

sro-macro-hunt-priority.test.mjs - attacker tiers before custom monster rank

The caller supplies already-admissible monsters and confirmed local damage
sources; grade and distance may only break ties within an attacker tier.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { huntPreferredMonster } = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );
const POSE = { regionId: 257, x: 300, y: 0, z: 310, angle: 0 };

/*
================
monster
================
*/
/** @returns {import("../../src/engine/contracts/world").EntityState} */
function monster( gid, rarity, x ) {
	return { ...POSE, heading: POSE.angle, gid, rarity, x, refObjId: 2000, kind: "monster", name: "fixture" };
}

for ( const priority of /** @type {const} */ ([ "none", "weakest", "strongest" ]) ) {
	test(`monster priority ${priority}: confirmed local attacker precedes a preferred neutral`, () => {
		const attacker = monster( 2, priority === "strongest" ? 0 : 4, 320 );
		const neutral = monster( 3, priority === "strongest" ? 8 : 0, 302 );
		assert.equal(
			huntPreferredMonster( [ neutral, attacker ], POSE, priority, new Set( [ attacker.gid ] ) )?.gid,
			attacker.gid
		);
	});
}

for ( const priority of /** @type {const} */ ([ "none", "weakest", "strongest" ]) ) {
	test(`monster priority ${priority}: grade and distance compare inside the attacker tier`, () => {
		const general = monster( 2, 0, 320 );
		const giant = monster( 3, 4, 310 );
		const neutral = monster( 4, 8, 301 );
		const expected = priority === "weakest" ? general : giant;
		assert.equal(
			huntPreferredMonster( [ neutral, general, giant ], POSE, priority, new Set( [ 2, 3 ] ) )?.gid,
			expected.gid
		);
	});

	test(`monster priority ${priority}: missing or off-plane attacker does not suppress admissible neutrals`, () => {
		const neutral = monster( 2, 0, 302 );
		const offPlane = { ...monster( 3, 4, 301 ), regionId: 32769 };
		assert.equal(
			huntPreferredMonster( [ neutral, offPlane ], POSE, priority, new Set( [ 3, 99 ] ) )?.gid,
			neutral.gid
		);
	});
}

test("monster priority: equal attacker grades keep the nearest monster", () => {
	const far = monster( 2, 4, 320 );
	const near = monster( 3, 4, 302 );
	assert.equal(
		huntPreferredMonster( [ far, near ], POSE, "strongest", new Set( [ 2, 3 ] ) )?.gid,
		near.gid
	);
});

test("monster priority: unclassified attacker still precedes classified neutral", () => {
	const attacker = monster( 2, 9, 320 );
	const neutral = monster( 3, 0, 302 );
	assert.equal(
		huntPreferredMonster( [ neutral, attacker ], POSE, "weakest", new Set( [ 2 ] ) )?.gid,
		attacker.gid
	);
});
