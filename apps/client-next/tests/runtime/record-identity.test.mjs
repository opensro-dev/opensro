/*
===========================================================================

record-identity.test.mjs - unchanged parts keep their objects; motion is not dress

A moving entity arrives as a fresh clone every update and is copied every
frame with its drawn pose. The world keeps the objects of its unchanged
parts (record-identity.ts keepUnchanged), and the appearance stamp treats
records that differ only in motion as the same input
(presentation-due.ts sameAppearanceEntity), so a walker's dress is not
resolved again each frame. Any other change must still count.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const {
	ENTITY_MOTION_FIELDS,
	ENTITY_POSE_FIELDS,
	keepUnchanged,
	sameFieldsExcept,
	sameValue
} = await import(
	"../../src/engine/foundation/world/record-identity.ts"
);
const { ENTITY_MOTION_FIELD_SET, ENTITY_POSE_FIELD_SET, sameAppearanceEntity, sameMotionStamp } = await import(
	"../../src/engine/runtime/characters/presentation-due.ts"
);
const { createPresentation } = await import( "../../src/engine/runtime/presentation/presentation.ts" );

/*
================
walker

A character record as the worker sends it: equipment, avatars and an
appearance state beside its motion. Every call builds new objects, as a
structured clone does. Invented fields stand in for a real record's, so
the literal is typed through unknown.
================
*/
/**
 * @param {number} x
 * @param {number} [plus]
 * @returns {import("../../src/engine/contracts/world.ts").EntityState}
 */
function walker( x, plus = 0 ) {
	return /** @type {import("../../src/engine/contracts/world.ts").EntityState} */ (/** @type {unknown} */ ({
		gid: 7,
		refObjId: 1907,
		kind: "character",
		name: "walker",
		regionId: 25000,
		x,
		y: 0,
		z: 10,
		heading: 0,
		poseAtMs: x * 100,
		moving: true,
		movementPath: [ { x: x + 10, z: 10 } ],
		equipment: [ { slot: 1, refObjId: 3600, plus } ],
		avatars: [ { refObjId: 9000, typeFlags: 0 } ],
		appearanceState: { pvpCape: 0 }
	}));
}

test("structural equality covers arrays, typed arrays and plain objects, undefined as absent", () => {
	assert.ok( sameValue( { a: [ 1, { b: 2 } ] }, { a: [ 1, { b: 2 } ] } ) );
	assert.ok( sameValue( Float32Array.of( 1, 2 ), Float32Array.of( 1, 2 ) ) );
	assert.ok( !sameValue( Float32Array.of( 1, 2 ), Float64Array.of( 1, 2 ) ) );
	assert.ok( !sameValue( [ 1 ], { 0: 1 } ) );
	assert.ok( sameValue( { a: 1, b: undefined }, { a: 1 } ) );
	assert.ok( !sameValue( { a: 1 }, { a: 1, b: 2 } ) );
	assert.ok( sameValue( { a: 1, pose: 1 }, { a: 1, pose: 2 }, new Set( [ "pose" ] ) ) );
});

test("an update keeps the objects of unchanged parts and takes the changed ones", () => {
	const first = walker( 1 ), moved = keepUnchanged( first, walker( 2 ) );
	assert.equal( moved.equipment, first.equipment );
	assert.equal( moved.avatars, first.avatars );
	assert.equal( moved.appearanceState, first.appearanceState );
	assert.notEqual( moved.movementPath, first.movementPath, "the path changed" );
	assert.equal( moved.x, 2 );
	const upgraded = keepUnchanged( moved, walker( 3, 1 ) );
	assert.notEqual( upgraded.equipment, moved.equipment, "a changed plus is a new equipment list" );
	assert.deepEqual( upgraded.equipment, [ { slot: 1, refObjId: 3600, plus: 1 } ] );
	assert.deepEqual( keepUnchanged( undefined, first ), first );
});

test("the world projection keeps a moving entity's dress objects across updates", () => {
	const world = createPresentation();
	world.apply( { sequence: 1, events: [ { kind: "spawn", entity: walker( 1 ) } ] } );
	const [before] = world.entities();
	world.apply( { sequence: 2, events: [ { kind: "state", entity: walker( 2 ) } ] } );
	const [after] = world.entities();
	assert.notEqual( after, before );
	assert.equal( after.equipment, before.equipment );
	assert.equal( after.avatars, before.avatars );
	assert.ok( Object.isFrozen( after ) );
	world.dispose();
});

test("records that differ only in motion are the same appearance input; anything else is not", () => {
	const world = createPresentation();
	world.apply( { sequence: 1, events: [ { kind: "spawn", entity: walker( 1 ) } ] } );
	const [before] = world.entities();
	world.apply( { sequence: 2, events: [ { kind: "state", entity: walker( 2 ) } ] } );
	const [after] = world.entities();
	// The presentation's per-frame copy at the drawn pose.
	const drawn = { ...after, regionId: 25001, x: 2.5, heading: 1 };
	assert.ok( sameAppearanceEntity( before, after ) );
	assert.ok( sameAppearanceEntity( before, drawn ) );
	assert.ok( !sameAppearanceEntity( before, { ...after, guildId: 3 } ), "a new field counts" );
	assert.ok(
		!sameAppearanceEntity( before, { ...after, equipment: [ ...(after.equipment ?? []) ] } ),
		"a new list counts"
	);
	assert.ok( !sameAppearanceEntity( before, { ...after, refObjId: 1908 } ) );
	world.dispose();
});

test("a motion input is the same while only the pose sample moves; a path or mode change is not", () => {
	const world = createPresentation();
	world.apply( { sequence: 1, events: [ { kind: "spawn", entity: walker( 1 ) } ] } );
	const [before] = world.entities();
	world.apply( { sequence: 2, events: [ { kind: "state", entity: walker( 1 ) } ] } );
	const [after] = world.entities();
	// The world keeps an equal path's object, so the motion input holds.
	assert.equal( after.movementPath, before.movementPath );
	const stamp = entity => /** @type {any} */ ({ entity, glb: "body", clips: [] });
	const same = ( a, b ) => {
		const x = stamp( a ), y = { ...stamp( b ), clips: x.clips };
		return sameMotionStamp( x, y );
	};
	assert.ok( same( before, { ...after, x: 3, z: 4, heading: 9, regionId: 25001, poseAtMs: 77 } ) );
	assert.ok( !same( before, { ...after, movementPath: [ { x: 99, z: 10 } ] } ), "a new path decides again" );
	assert.ok( !same( before, { ...after, movementRevision: 2 } ) );
	assert.ok( !same( before, { ...after, moving: false } ) );
	// A gate opening while seen (4F7BF0): only its gate motion changes, and
	// a stamp blind to it kept the shut decision until the gate respawned.
	const shut = { open: false, started: 0 }, opening = { open: true, transition: "idle122", started: 5 };
	const gated = { ...stamp( before ), gate: shut };
	assert.ok( sameMotionStamp( gated, { ...gated } ) );
	assert.ok( !sameMotionStamp( gated, { ...gated, gate: opening } ), "a gate state change decides again" );
	assert.ok( sameFieldsExcept( { a: 1, b: 2 }, { a: 1, b: 3 }, new Set( [ "b" ] ) ) );
	assert.ok( !sameFieldsExcept( { a: 1 }, { a: 1, b: 2 }, new Set( [ "b" ] ) ), "a new key counts" );
	assert.deepEqual(
		[ ...ENTITY_POSE_FIELD_SET ].sort(),
		Object.keys( ENTITY_POSE_FIELDS ).sort(),
		"the pose set is the pose record"
	);
	assert.deepEqual(
		[ ...ENTITY_MOTION_FIELD_SET ].sort(),
		Object.keys( ENTITY_MOTION_FIELDS ).sort(),
		"the motion set is the motion record"
	);
	world.dispose();
});

test("only an owned worker copy can be adopted in place", () => {
	const first = walker( 1 ), copy = walker( 2 ), equipment = copy.equipment;
	assert.notEqual( keepUnchanged( first, copy ), copy );
	assert.equal( copy.equipment, equipment );
	const kept = keepUnchanged( first, copy, true );
	assert.equal( kept, copy );
	assert.equal( kept.equipment, first.equipment );
	assert.notEqual( kept.movementPath, first.movementPath );
	assert.notEqual( keepUnchanged( first, Object.freeze( copy ), true ), copy );
});
