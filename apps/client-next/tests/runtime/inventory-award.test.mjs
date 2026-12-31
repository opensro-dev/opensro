/*
===========================================================================

inventory-award.test.mjs - complete award rows repair stale bag views

The live Tiger Girl reward was Sabakun's Jewel in slot 19. The error
journal did not capture the displaced reference, so use a synthetic
stack and make sure neither its quantity nor its binding survives.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);
const { pickupNotice } = await import( "../../src/engine/foundation/gameplay/pickup-notice.ts" );
const ITEM_RESULT = 0xb06d;
const JEWEL = 51685;
const SLOT = 19;
const OTHER_SLOT = 20;
const DESTINATION = 21;
const STALE_REF = 1;
const STALE_TYPE = 0x8ec;
const JEWEL_TYPE = 0xd6c;
const JEWEL_AWARD = Uint8Array.of( 1, 14, SLOT, 0, 0xe5, 0xc9, 0, 0, 1, 0 );

/*
================
fixture

A full row in the client cache the server has already replaced.
================
*/
function fixture() {
	const owner = createInventory( () => {} );
	owner.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refItemSnapshot: [
			{ refObjId: STALE_REF, typeFlags: STALE_TYPE, name: "Herb", nativeFields: { maxStack: 50 } },
			{ refObjId: JEWEL, typeFlags: JEWEL_TYPE, name: "Sabakun's Jewel" }
		],
		equipItems: [
			{ slot: SLOT, refObjId: STALE_REF, body: [ STALE_REF, 0, 0, 0x80, 10, 0 ] },
			{ slot: OTHER_SLOT, refObjId: STALE_REF, body: [ STALE_REF, 0, 0, 0, 10, 0 ] }
		]
	} );
	return owner;
}

test("a full Unique reward replaces a stale reference once, including on replay", () => {
	const owner = fixture();
	const before = defined( owner.bag().find( item => item.slot === SLOT ) );
	assert.equal( before.binding, "character" );
	owner.move( OTHER_SLOT, DESTINATION, 1, 0 );
	assert.ok( owner.receive( ITEM_RESULT, JEWEL_AWARD ) );
	const after = defined( owner.bag().find( item => item.slot === SLOT ) );
	assert.deepEqual( [ after.refObjId, after.quantity, after.binding ], [ JEWEL, 1, undefined ] );
	assert.equal( pickupNotice( before, after, true )?.value, 1 );
	assert.equal( pickupNotice( before, after )?.value, 1 );
	const report = defined( owner.takeDegradations()[0] );
	assert.equal( report.code, "inventory-award-bag-mismatch" );
	assert.match( report.message, /slot 19.*ref 1.*ref 51685/ );
	assert.deepEqual( report.frame, { opcode: ITEM_RESULT, payload: JEWEL_AWARD } );
	assert.ok( owner.receive( ITEM_RESULT, JEWEL_AWARD ) );
	assert.deepEqual( owner.takeDegradations(), [] );
	assert.deepEqual( owner.bag().find( item => item.slot === SLOT ), after );
	assert.equal( pickupNotice( after, after, true ), null );
	assert.throws( () => owner.move( OTHER_SLOT, DESTINATION, 1, 1 ), /pending|unavailable|busy/i );
	owner.receive( ITEM_RESULT, Uint8Array.of( 1, 0, OTHER_SLOT, DESTINATION, 1, 0, 0 ) );
	assert.equal( owner.bag().find( item => item.slot === OTHER_SLOT )?.quantity, 9 );
});

test("a malformed or unknown reward cannot replace an existing item", () => {
	const owner = fixture();
	const before = owner.bag();
	for (
		const payload of [
			JEWEL_AWARD.slice( 0, -1 ),
			Uint8Array.of( ...JEWEL_AWARD, 0 ),
			Uint8Array.of( 1, 14, SLOT, 0, 99, 0, 0, 0, 1, 0 )
		]
	) {
		assert.throws( () => owner.receive( ITEM_RESULT, payload ) );
		assert.deepEqual( owner.bag(), before );
		assert.deepEqual( owner.takeDegradations(), [] );
	}
});

test("ordinary and alternate pickup rows repair stale slots with the same diagnostics", () => {
	for ( const pickupType of [ 6, 0x1c ] ) {
		const owner = fixture();
		const payload = Uint8Array.of( 1, pickupType, SLOT, ...JEWEL_AWARD.slice( 4 ) );
		assert.ok( owner.receive( ITEM_RESULT, payload ) );
		assert.equal( owner.bag().find( item => item.slot === SLOT )?.refObjId, JEWEL );
		assert.deepEqual( owner.takeDegradations().map( d => d.code ), [ "inventory-award-bag-mismatch" ] );
	}
});
