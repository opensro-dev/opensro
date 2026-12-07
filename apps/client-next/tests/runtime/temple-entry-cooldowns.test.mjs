/*
===========================================================================

temple-entry-cooldowns.test.mjs - Dimension Holes share the authored clock

The ordinary success answer and login replay feed the same inventory owner
and gray sweep for all 22 Hole kinds, including quickslot copies.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);
const { inventoryItemCooldownQuads, quickslotItemCooldownQuads } = await import(
	"../../src/engine/foundation/ui/quickslot-cooldown.ts"
);
const { inventoryNotice } = await import( "../../src/engine/foundation/gameplay/inventory-notices.ts" );
const HOLE_TYPE = 0x3e6c;
const HOLE_GROUP = 0x71;
const HOLE_DURATION_MS = 18000000;
const FIRST_BAG_SLOT = 13;
/** @type {[number, number, number, number]} */
const RECT = [ 0, 0, 32, 32 ];
const BANDS = [
	[ "TOGUI", "35_50", 2 ],
	[ "TOGUI", "51_60", 2 ],
	[ "TOGUI", "61_70", 2 ],
	[ "FLAME", "71_80", 4 ],
	[ "FLAME", "81_90", 4 ],
	[ "WRECK", "91_100", 4 ],
	[ "WRECK", "100_110", 4 ]
];

/*
================
holeFixture
================
*/
function holeFixture() {
	const codes = BANDS.flatMap( ( [family, band, grades] ) =>
		Array.from(
			{ length: Number( grades ) },
			( _, i ) => `ITEM_ETC_TELEPORT_HOLE_${family}_${band}_LEVEL_${i + 1}`
		)
	);
	const refs = codes.map( ( codename, i ) => ({
		refObjId: 35883 + i,
		codename,
		typeFlags: HOLE_TYPE,
		nativeFields: { useCooldownGroup524: HOLE_GROUP, useCooldownDuration528: HOLE_DURATION_MS }
	}) );
	return {
		inventorySlotCount: 45,
		equipmentSlotCount: FIRST_BAG_SLOT,
		refItemSnapshot: refs,
		equipItems: refs.map( ( ref, i ) => {
			const body = new Uint8Array( 6 );
			const view = new DataView( body.buffer );
			view.setUint32( 0, ref.refObjId, true );
			view.setUint16( 4, 2, true );
			return { refObjId: ref.refObjId, slot: FIRST_BAG_SLOT + i, body: Array.from( body ) };
		} )
	};
}

/*
================
assertEveryHoleSweeps
================
*/
function assertEveryHoleSweeps( owner, now ) {
	const state = owner.state();
	assert.equal( state.inventory.length, 22 );
	for ( const hole of state.inventory ) {
		const bag = inventoryItemCooldownQuads( state.itemCooldowns, hole, now, RECT, RECT );
		const bar = quickslotItemCooldownQuads( state.itemCooldowns, hole, now, RECT, RECT );
		assert.equal( bag.length, 1 );
		assert.ok( bag[0].texture.endsWith( "skill_delay.texture" ) );
		assert.deepEqual( bar[0], bag[0], "bag and quickslot share the gray clock frame" );
		assert.ok( bar.length > 1, "quickslots retain the ordinary countdown digits" );
	}
}

test("a successful Hole answer sweeps every Hole and a reuse refusal preserves the clock", () => {
	const sent = [], owner = createInventory( frame => sent.push( frame ) );
	owner.bootstrap( holeFixture() );
	owner.use( FIRST_BAG_SLOT, 100 );
	assert.deepEqual( owner.state().itemCooldowns, [] );
	owner.receive( 0xb5bd, Uint8Array.of( 2, 0x5b ), 101, { country: 0, abnormal: 0 } );
	assert.deepEqual( owner.state().itemCooldowns, [] );
	owner.use( FIRST_BAG_SLOT, 200 );
	owner.receive( 0xb5bd, Uint8Array.of( 1, FIRST_BAG_SLOT, 1, 0, HOLE_TYPE & 0xff, HOLE_TYPE >> 8 ), 210, {
		country: 0,
		abnormal: 0
	} );
	assert.deepEqual( owner.state().itemCooldowns, [
		{ category: 18, group: HOLE_GROUP, refObjId: 35883, startedAtMs: 210, durationMs: HOLE_DURATION_MS }
	] );
	assertEveryHoleSweeps( owner, 210 + HOLE_DURATION_MS / 2 );
	const clock = owner.state().itemCooldowns;
	owner.use( FIRST_BAG_SLOT + 1, 211 );
	owner.receive( 0xb5bd, Uint8Array.of( 2, 0x5b ), 212, { country: 0, abnormal: 0 } );
	assert.equal( sent.length, 3 );
	assert.deepEqual( owner.state().itemCooldowns, clock, "server refusal cannot refresh the sweep" );
	assertEveryHoleSweeps( owner, 213 );
	assert.equal( owner.step( 210 + HOLE_DURATION_MS ), true );
	assert.deepEqual( owner.state().itemCooldowns, [] );
});

test("login replays remaining group 0x71 time on every Hole", () => {
	const owner = createInventory( () => {} );
	const now = 1000, remainingMs = HOLE_DURATION_MS / 2;
	owner.bootstrap( { ...holeFixture(), itemCooldowns: [ { group: HOLE_GROUP, remainingMs } ] }, now );
	assert.deepEqual( owner.state().itemCooldowns, [
		{
			category: 18,
			group: HOLE_GROUP,
			startedAtMs: now - (HOLE_DURATION_MS - remainingMs),
			durationMs: HOLE_DURATION_MS
		}
	] );
	assertEveryHoleSweeps( owner, now );
	owner.step( now + remainingMs );
	assert.deepEqual( owner.state().itemCooldowns, [] );
});

test("item-use byte 0x3E reads the native cannot-be-used refusal", () => {
	// The native mapper answers 0x3E with the category-01 "cannot be used"
	// key; the client adds no Hole-specific text.
	assert.equal( inventoryNotice( 0xb5bd, Uint8Array.of( 2, 0x3e ) )?.key, "UIIT_MSG_STRGERR_CANNOT_BE_USED" );
});

test("item-use byte 0x51 reads the Dimension Hole level refusal", () => {
	// The VSRO 1.188 client prints UIIT_MGS_ERR_GOD_LEVEL for 0x1851 as a
	// guide-type-5 notice without a banner (#4949). 0x184B and 0x1852 fall
	// to its default and stay silent.
	const refused = inventoryNotice( 0xb5bd, Uint8Array.of( 2, 0x51 ) );
	assert.equal( refused?.key, "UIIT_MGS_ERR_GOD_LEVEL" );
	assert.equal( refused?.nativeType, 5 );
	assert.equal( refused?.banner, undefined );
	assert.equal( inventoryNotice( 0xb5bd, Uint8Array.of( 2, 0x4b ) ), null );
	assert.equal( inventoryNotice( 0xb5bd, Uint8Array.of( 2, 0x52 ) ), null );
});
