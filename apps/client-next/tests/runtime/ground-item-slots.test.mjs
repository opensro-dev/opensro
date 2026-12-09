/*
===========================================================================

ground-item-slots.test.mjs - a lying ground item keeps its published actor

A ground item republishes the actor it published last while nothing it
was built from changes, and its advancing time reaches the renderer as a
clock line (actor-appearance.ts groundActor, createTimeEntries). Its slot
stays clean (character-slots.ts): the renderer neither validates nor
copies a lying item again. A loot field in the live-fight replay
published about 200 such items as new actors every frame (2026-12-09).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { entity, fixture } from "../helpers/presentation-fixture.mjs";

const GID = 1, WARM_FRAMES = 30, FRAME_SECONDS = 0.01, STEADY_FRAMES = 10;

/*
================
recordingFixture

A drops fixture on the slot publication whose renderer port records, for
each publication, the ground item's slot: its actor, whether it was
dirty, and its clock entry's time.
================
*/
function recordingFixture( seen ) {
	const wrap = port => ({
		...port,
		setCharacterSlots( value, portraits ) {
			const index = value.slots.findIndex( slot => slot?.actor.gid === GID );
			const slot = value.slots[index];
			if ( slot ) {
				seen.push( { actor: slot.actor, dirty: value.dirty.includes( index ), time: slot.clock?.time } );
			}
			port.setCharacterSlots( value, portraits );
		}
	});
	return fixture(
		{},
		2,
		true,
		false,
		false,
		false,
		false,
		false,
		false,
		false,
		undefined,
		undefined,
		undefined,
		{},
		{},
		{ slots: true, wrap }
	);
}

test("a lying ground item republishes its actor clean while its clock line advances", () => {
	const seen = [];
	const f = recordingFixture( seen );
	const body = entity( GID, { kind: "ground-item", groundItem: { typeFlags: 0x4ec, tint: 0 } } );
	for ( let i = 0; i < WARM_FRAMES; i++ ) f.step( [ body ], i * FRAME_SECONDS );
	assert.equal( f.presentation.error(), null );
	const start = seen.length;
	for ( let i = 0; i < STEADY_FRAMES; i++ ) f.step( [ body ], (WARM_FRAMES + i) * FRAME_SECONDS );
	const steady = seen.slice( start );
	assert.equal( steady.length, STEADY_FRAMES, "the item is published every frame" );
	assert.ok( steady.every( row => row.actor === steady[0].actor ), "one actor for the lying item" );
	assert.ok( steady.every( row => !row.dirty ), "its slot stays clean" );
	assert.ok( steady.at( -1 ).time > steady[0].time, "its time still advances through its clock" );
	const moved = { ...body, x: body.x + 1 };
	f.step( [ moved ], (WARM_FRAMES + STEADY_FRAMES) * FRAME_SECONDS );
	assert.notEqual( seen.at( -1 ).actor, steady[0].actor, "a moved item publishes a new actor" );
	assert.equal( seen.at( -1 ).actor.pose.x, moved.x );
	f.dispose();
});
