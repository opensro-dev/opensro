/*
===========================================================================

actor-slots-ingest.test.mjs - tests for the slot path of actor-snapshots.ts

The presentation publishes persistent slots with change bits
(contracts/character.ts CharacterSlot); the renderer ingests only what
moved: a clean slot is no validate and no copy, removal arrives by the
freed list, and rows come back in publication order. The foreign
publication path (update) is actor-snapshots.test.mjs's subject.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createActorSnapshots } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/characters/actor-snapshots.ts" ).href
);
const { SLOT_BORN, SLOT_RECORD, SLOT_CLOCK } = await import(
	sourceFileUrl( "src/engine/contracts/character.ts" ).href
);
const { radians } = await import( sourceFileUrl( "src/engine/foundation/math/angles.ts" ).href );

/** @typedef {import("../../src/engine/contracts/character.ts").ActorClock} ActorClock */
/** @typedef {import("../../src/engine/contracts/character.ts").CharacterSlot} CharacterSlot */
/** @typedef {import("../../src/engine/contracts/character.ts").CharacterSlots} CharacterSlots */

const actor = ( gid, over = {} ) => ({
	gid,
	model: "m" + gid,
	clip: "run",
	time: 0,
	loop: true,
	scale: 1,
	pose: { regionId: 25000, x: 0, y: 0, z: 0, yaw: radians( 0 ) },
	...over
});

/*
================
slotsPublication

One slots publication (contracts/character.ts CharacterSlots) over the
given slots, publication order as listed by their indices.
================
*/
function slotsPublication( slots, seconds, dirty, order, freed = [] ) {
	return /** @type {CharacterSlots} */ ({ seconds, slots, dirty, freed, order });
}

/*
================
slotFixture

One slot as the producer holds it (contracts/character.ts
CharacterSlot): born with no clock entry unless told otherwise. A
slot's record and entry are replaced, never written (the contract's
readonly fields), so a changed slot is a new fixture at its index.
================
*/
/**
 * @param {number} gid
 * @param {object} [actorFields]
 * @param {number} [changed]
 * @param {ActorClock} [clock]
 * @returns {CharacterSlot}
 */
function slotFixture(
	gid,
	actorFields = {},
	changed = SLOT_BORN | SLOT_RECORD | SLOT_CLOCK,
	clock = undefined
) {
	return { gid, actor: actor( gid, actorFields ), clock, changed };
}

test("born, clean, record and clock ingest", () => {
	const owner = createActorSnapshots();
	const a = slotFixture( 1 );
	const b = slotFixture( 2, { clip: "idle" } );
	/** @type {(CharacterSlot | undefined)[]} */
	const slots = [ a, b ];
	const rows = owner.updateSlots( slotsPublication( slots, 1, [ 0, 1 ], [ 0, 1 ] ) );
	assert.equal( rows.length, 2 );
	assert.equal( a.changed, 0, "ingest clears the bit it consumed" );
	assert.equal( b.changed, 0 );
	assert.equal( owner.stats().copies, 2 );
	// A clean frame: no copy, the same rows.
	const again = owner.updateSlots( slotsPublication( slots, 2, [], [ 0, 1 ] ) );
	assert.equal( again[0], rows[0] );
	assert.equal( owner.stats().copies, 2, "a clean slot is not copied" );
	// A clock-only change copies clocks, not the record.
	slots[1] = slotFixture( 2, { clip: "idle" }, SLOT_CLOCK, {
		time: 3,
		clock: undefined,
		layers: undefined,
		modelAnimation: undefined
	} );
	owner.updateSlots( slotsPublication( slots, 3, [ 1 ], [ 0, 1 ] ) );
	assert.equal( slots[1].changed, 0 );
	assert.equal( rows[1].time, 3 );
	assert.equal( owner.stats().clockCopies, 1 );
	assert.equal( owner.stats().copies, 2 );
	// A record change is the full copy again.
	slots[1] = slotFixture( 2, { clip: "run", time: 4 }, SLOT_RECORD );
	owner.updateSlots( slotsPublication( slots, 4, [ 1 ], [ 0, 1 ] ) );
	assert.equal( rows[1].clip, "run" );
	assert.equal( rows[1].time, 4, "record clocks ride the record without an entry" );
	assert.equal( owner.stats().copies, 3 );
});

test("a clean lined slot advances from its line", () => {
	const owner = createActorSnapshots();
	const line = { at: 10, time: 2, rate: 1, weight: 1, weightRate: 0, end: Number.MAX_VALUE };
	/** @type {(CharacterSlot | undefined)[]} */
	const slots = [
		slotFixture( 7, { time: 2, clock: line }, SLOT_BORN, {
			time: 2,
			clock: line,
			layers: undefined,
			modelAnimation: undefined
		} )
	];
	const rows = owner.updateSlots( slotsPublication( slots, 10, [ 0 ], [ 0 ] ) );
	assert.equal( rows.length, 1 );
	assert.equal( rows[0].time, 2 );
	// The line is republished each frame with no change bit: time follows.
	owner.updateSlots( slotsPublication( slots, 10.5, [], [ 0 ] ) );
	assert.equal( rows[0].time, 2.5 );
	assert.equal( owner.stats().copies, 1, "the advance is not a copy" );
});

test("a clean lined slot holds, clamps and fades on its lines", () => {
	const owner = createActorSnapshots();
	// The actor's line starts at 10 and ends at 3; its layer's line
	// blends in over two seconds and ends at 2 (sectionLine's shape).
	const line = { at: 10, time: 0, rate: 1, weight: 1, weightRate: 0, end: 3 };
	const layerLine = { at: 10, time: 0, rate: 1, weight: 0, weightRate: .5, end: 2 };
	const layer = {
		clip: "hit",
		time: 0,
		loop: false,
		weight: 0,
		lane: /** @type {const} */ ("timed"),
		clock: layerLine
	};
	/** @type {(CharacterSlot | undefined)[]} */
	const slots = [
		slotFixture( 7, { time: 0, clock: line }, SLOT_BORN, {
			time: 0,
			clock: line,
			layers: [ layer ],
			modelAnimation: undefined
		} )
	];
	const rows = owner.updateSlots( slotsPublication( slots, 10, [ 0 ], [ 0 ] ) );
	// Before the line's start the sample holds at zero: nothing moved.
	owner.updateSlots( slotsPublication( slots, 9, [], [ 0 ] ) );
	assert.equal( rows[0].time, 0, "a line holds at zero before its start" );
	assert.equal( owner.frameChanges().size, 0, "a held frame records no change" );
	// Mid-play: the actor's time follows, the layer's time and weight too.
	owner.updateSlots( slotsPublication( slots, 11, [], [ 0 ] ) );
	assert.equal( rows[0].time, 1 );
	assert.equal( rows[0].layers[0].time, 1 );
	assert.equal( rows[0].layers[0].weight, .5 );
	// A move along the published line is not a change: every reader of a
	// row's time reads it each frame, and the GPU skeleton pass evaluates the
	// same line. frameChanges names only what the producer changed.
	assert.equal( owner.frameChanges().size, 0, "a derived move records no change" );
	assert.equal( owner.stats().copies, 1, "the advance is not a copy" );
	// Past both ends: times clamp at their ends, the weight at one.
	owner.updateSlots( slotsPublication( slots, 15, [], [ 0 ] ) );
	assert.equal( rows[0].time, 3, "the actor's time clamps at its line's end" );
	assert.equal( rows[0].layers[0].time, 2, "the layer's time clamps at its line's end" );
	assert.equal( rows[0].layers[0].weight, 1, "the layer's weight clamps at one" );
});

test("freed removes and rows keep publication order", () => {
	const owner = createActorSnapshots();
	/** @type {(CharacterSlot | undefined)[]} */
	const slots = [ slotFixture( 1 ), slotFixture( 2 ), slotFixture( 3 ) ];
	const rows = owner.updateSlots( slotsPublication( slots, 1, [ 0, 1, 2 ], [ 2, 0, 1 ] ) );
	assert.deepEqual( rows.map( row => row.gid ), [ 3, 1, 2 ], "rows follow publication order" );
	const revision = owner.modelRevision();
	// gid 2 leaves; its slot is gone, the freed list names the index.
	slots[1] = undefined;
	const after = owner.updateSlots( slotsPublication( slots, 2, [], [ 2, 0 ], [ 1 ] ) );
	assert.deepEqual( after.map( row => row.gid ), [ 3, 1 ] );
	assert.equal( owner.modelRevision(), revision + 1, "the leave moved residency" );
	// A later birth into the freed index is a fresh row, not the leaver's.
	slots[1] = slotFixture( 9 );
	const reborn = owner.updateSlots( slotsPublication( slots, 3, [ 1 ], [ 2, 0, 1 ] ) );
	assert.deepEqual( reborn.map( row => row.gid ), [ 3, 1, 9 ] );
});

test("a born gid live at another index is an identity violation", () => {
	const owner = createActorSnapshots();
	/** @type {(CharacterSlot | undefined)[]} */
	const slots = [ slotFixture( 1 ), slotFixture( 1 ) ];
	assert.throws(
		() => owner.updateSlots( slotsPublication( slots, 1, [ 0, 1 ], [ 0, 1 ] ) ),
		/Character identity violation/
	);
	// A born gid already live from an earlier frame is one too.
	const owner2 = createActorSnapshots();
	/** @type {(CharacterSlot | undefined)[]} */
	const first = [ slotFixture( 1 ) ];
	owner2.updateSlots( slotsPublication( first, 1, [ 0 ], [ 0 ] ) );
	first[1] = slotFixture( 1 );
	assert.throws(
		() => owner2.updateSlots( slotsPublication( first, 2, [ 1 ], [ 0, 1 ] ) ),
		/Character identity violation/
	);
});

test("the ingest records what changed and what left", () => {
	const owner = createActorSnapshots();
	/** @type {(CharacterSlot | undefined)[]} */
	const slots = [ slotFixture( 1 ), slotFixture( 2 ) ];
	owner.updateSlots( slotsPublication( slots, 1, [ 0, 1 ], [ 0, 1 ] ) );
	assert.equal( owner.frameChanges().get( 1 ), SLOT_BORN | SLOT_RECORD | SLOT_CLOCK );
	assert.deepEqual( owner.frameFreed(), [] );
	// A clean frame records nothing.
	owner.updateSlots( slotsPublication( slots, 2, [], [ 0, 1 ] ) );
	assert.equal( owner.frameChanges().size, 0 );
	// A clock bit records as a clock change, a leave as freed.
	slots[1] = slotFixture( 2, {}, SLOT_CLOCK, {
		time: 5,
		clock: undefined,
		layers: undefined,
		modelAnimation: undefined
	} );
	owner.updateSlots( slotsPublication( slots, 3, [ 1 ], [ 0, 1 ] ) );
	assert.equal( owner.frameChanges().get( 2 ), SLOT_CLOCK );
	slots[0] = undefined;
	owner.updateSlots( slotsPublication( slots, 4, [], [ 1 ], [ 0 ] ) );
	assert.deepEqual( owner.frameFreed(), [ 1 ] );
	assert.equal( owner.frameChanges().size, 0 );
});

test("the foreign path records changes in the same bits", () => {
	const owner = createActorSnapshots();
	owner.update( [ actor( 1 ) ] );
	assert.equal( owner.frameChanges().get( 1 ), SLOT_BORN | SLOT_RECORD );
	owner.update( [ actor( 1, { clip: "hit" } ) ] );
	assert.equal( owner.frameChanges().get( 1 ), SLOT_RECORD );
	owner.update( [] );
	assert.deepEqual( owner.frameFreed(), [ 1 ] );
});

test("an invalid record changes no snapshot", () => {
	const owner = createActorSnapshots();
	const good = slotFixture( 1 );
	owner.updateSlots( slotsPublication( [ good ], 1, [ 0 ], [ 0 ] ) );
	const rowBefore = owner.updateSlots( slotsPublication( [ good ], 2, [], [ 0 ] ) )[0];
	const bad = slotFixture( 2, { opacity: 2 } );
	const moved = slotFixture( 1, { clip: "hit" }, SLOT_RECORD );
	assert.throws(
		() => owner.updateSlots( slotsPublication( [ moved, bad ], 3, [ 0, 1 ], [ 0, 1 ] ) ),
		/Invalid character opacity/
	);
	assert.equal( rowBefore.clip, "run", "validation precedes any apply" );
	assert.equal( moved.changed, SLOT_RECORD, "an unconsumed bit stays set for the retry" );
	assert.equal( bad.changed, SLOT_BORN | SLOT_RECORD | SLOT_CLOCK );
});
