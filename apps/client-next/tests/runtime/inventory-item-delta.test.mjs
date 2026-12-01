/*
===========================================================================

inventory-item-delta.test.mjs - the 0x3040 item delta in inventory.ts

The reference server re-sends an item's options when a repair spends a
MATTR_REPAIR charge (0x3040, mask 0x20). The v1.150 client registers no
handler for it; this client applies the option list to the item it holds,
and drops an update for a slot it no longer holds (#2877).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);

/*
================
equipment

An equipment body carrying `charges` of magic option 7 ('rep').
================
*/
function equipment( charges ) {
	const p = Buffer.alloc( 26 );
	p.writeUInt32LE( 1 );
	p.writeUInt32LE( 71, 13 );
	p[17] = 1;
	p.writeBigUInt64LE( BigInt( charges ) << 32n | 7n, 18 );
	return [ ...p ];
}

/*
================
delta

The 0x3040 options delta for a slot: [slot][0x20][count][records].
================
*/
function delta( slot, charges ) {
	const p = Buffer.alloc( 11 );
	p[0] = slot;
	p[1] = 0x20;
	p[2] = 1;
	p.writeBigUInt64LE( BigInt( charges ) << 32n | 7n, 3 );
	return p;
}

test("a spent repair charge updates the item's option count", () => {
	const owner = createInventory( () => {}, () => {} );
	owner.bootstrap( {
		refItemSnapshot: [ { refObjId: 1, typeFlags: 0x2c } ],
		equipItems: [ { slot: 0, refObjId: 1, body: equipment( 2 ) } ]
	} );
	const row = () => owner.state().inventory.find( row => row.slot === 0 );
	assert.deepEqual( row()?.magic, [ (2n << 32n | 7n).toString() ] );
	assert.equal( owner.receive( 0x3040, delta( 0, 1 ) ), true );
	assert.deepEqual( row()?.magic, [ (1n << 32n | 7n).toString() ] );
	// Only the options moved: the rest of the record is untouched.
	assert.equal( row()?.durability, 71 );
});

test("a malformed delta ends the read; an unheld slot's is dropped", () => {
	const owner = createInventory( () => {}, () => {} );
	owner.bootstrap( {
		refItemSnapshot: [ { refObjId: 1, typeFlags: 0x2c } ],
		equipItems: [ { slot: 0, refObjId: 1, body: equipment( 2 ) } ]
	} );
	const before = owner.state().inventory;
	const wrongMask = delta( 0, 1 );
	wrongMask[1] = 0x10;
	assert.throws( () => owner.receive( 0x3040, wrongMask ) );
	assert.throws( () => owner.receive( 0x3040, Buffer.alloc( 4 ) ) );
	// A delta for a slot this client does not hold is dropped and
	// reported, like the durability arm's (#2877).
	assert.equal( owner.receive( 0x3040, delta( 12, 1 ) ), true );
	assert.deepEqual( owner.state().inventory, before );
	const degraded = owner.takeDegradations();
	assert.equal( degraded.length, 1 );
	assert.equal( degraded[0]?.code, "item-delta-unknown-slot" );
});
