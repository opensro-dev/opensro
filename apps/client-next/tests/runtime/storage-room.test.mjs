/*
===========================================================================

storage-room.test.mjs - the NPC warehouse wire and room state

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";

const room = await import( "../../src/engine/foundation/gameplay/storage-room.ts" );
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);

// ITEM_ETC_HP_POTION_01: expendable stack class (typeFlags & 0x7E) === 0x6C.
const POTION = 3630, POTION_FLAGS = 0x6c | 0x80;
const refs = new Map( [ [ POTION, POTION_FLAGS ] ] ), caps = new Map( [ [ POTION, 50 ] ] );

/*
================
potionRow

[u8 slot][u32 ref][u16 quantity].
================
*/
function potionRow( slot, quantity ) {
	const p = new Uint8Array( 7 ), v = new DataView( p.buffer );
	p[0] = slot;
	v.setUint32( 1, POTION, true );
	v.setUint16( 5, quantity, true );
	return [ ...p ];
}

test("only an eligible personal Magic POP withdrawal consumes the one sale", () => {
	const gear = new Uint8Array( 18 ), view = new DataView( gear.buffer );
	const list = () => room.decodeStorageList( Uint8Array.of( 150, 1, 3, ...gear ), new Map( [ [ 500, 0x2c ] ] ) );
	view.setUint32( 0, 0xb00001f4, true );
	assert.equal( defined( list().items[0] ).prizeClaim, undefined );
	view.setUint32( 0, 0xf00001f4, true );
	const storage = { ...list(), gold: "0", npc: 17, phase: /** @type {const} */ ("open") };
	const item = defined( storage.items[0] );
	assert.equal( item.binding, "foreign" );
	assert.equal( item.prizeClaim, 3301805014 );
	const move = { type: 3, source: 3, destination: 14, quantity: 0, gold: 0, prizeClaim: item.prizeClaim };
	const request = room.storageMoveRequest( 17, move );
	assert.equal( request.payload.length, 11 );
	assert.equal( new DataView( request.payload.buffer ).getUint32( 7, true ), item.prizeClaim );
	assert.throws( () => room.storageMoveRequest( 17, move, true ), /Invalid Magic POP/ );
	assert.throws( () => room.storageMoveRequest( 17, { ...move, type: 2 } ), /Invalid Magic POP/ );
	const reply = { opcode: 0xb06d, payload: Uint8Array.of( 1, 3, 3, 14 ) };
	const result = defined( room.storageMoveResult( reply, storage, [], move, caps ) );
	assert.equal( result.room.items.length, 0 );
	assert.equal( defined( result.bag[0] ).binding, "character" );
	assert.equal( defined( result.bag[0] ).prizeClaim, undefined );
});

test("requests carry the native bodies", () => {
	assert.deepEqual( [ ...room.storageListRequest( 17 ).payload ], [ 17, 0, 0, 0, 0 ] );
	assert.equal( room.storageListRequest( 17 ).opcode, 0x72c3 );
	assert.deepEqual( [ ...room.storageOpenRequest( 17 ).payload ], [ 17, 0, 0, 0, 4, 0, 0, 0 ] );
	const deposit = room.storageMoveRequest( 17, { type: 2, source: 14, destination: 3, quantity: 0, gold: 0 } );
	assert.deepEqual( [ ...deposit.payload ], [ 2, 14, 3, 17, 0, 0, 0 ] );
	const inner = room.storageMoveRequest( 17, { type: 1, source: 3, destination: 4, quantity: 5, gold: 0 } );
	assert.deepEqual( [ ...inner.payload ], [ 1, 3, 4, 5, 0, 17, 0, 0, 0 ] );
	const gold = room.storageMoveRequest( 17, { type: 0x0c, source: 0, destination: 0, quantity: 0, gold: 300 } );
	assert.deepEqual( [ ...gold.payload ], [ 0x0c, 44, 1, 0, 0 ] );
});

test("the list decodes rows inside the capacity and refuses a stray byte", () => {
	const list = Uint8Array.from( [ 150, 2, ...potionRow( 4, 20 ), ...potionRow( 0, 7 ) ] );
	const decoded = room.decodeStorageList( list, refs );
	assert.equal( decoded.capacity, 150 );
	assert.deepEqual( decoded.items.map( row => [ row.slot, row.quantity ] ), [ [ 0, 7 ], [ 4, 20 ] ] );
	assert.throws( () => room.decodeStorageList( Uint8Array.from( [ ...list, 0 ] ), refs ), /length/ );
	assert.throws( () => room.decodeStorageList( Uint8Array.from( [ 2, 1, ...potionRow( 5, 1 ) ] ), refs ), /row/ );
});

test("the owner lists, opens, and applies acknowledged moves", () => {
	const sent = [], owner = room.createStorageRoom( frame => sent.push( frame ) );
	owner.open( 17 );
	assert.equal( sent.at( -1 ).opcode, 0x72c3 );
	const gold = new Uint8Array( 8 );
	new DataView( gold.buffer ).setBigUint64( 0, 500n, true );
	owner.receive( { opcode: 0x3126, payload: gold }, refs );
	owner.receive( { opcode: 0x321a, payload: Uint8Array.from( [ 150, 1, ...potionRow( 0, 30 ) ] ) }, refs );
	assert.equal( sent.at( -1 ).opcode, 0x7338, "the list is followed by the storage function" );
	owner.receive( { opcode: 0xb338, payload: Uint8Array.from( [ 1, 4, 0, 0, 0 ] ) }, refs );
	const open = defined( owner.state() );
	assert.equal( open.phase, "open" );
	assert.equal( open.gold, "500" );

	// The bag rows share the decoded CSOItem shape.
	const bag = room.decodeStorageList( Uint8Array.from( [ 109, 1, ...potionRow( 14, 30 ) ] ), refs ).items;
	const withdraw = { type: 3, source: 0, destination: 15, quantity: 0, gold: 0 };
	const result = defined( room.storageMoveResult(
		{ opcode: 0xb06d, payload: Uint8Array.from( [ 1, 3, 0, 15 ] ) },
		open,
		bag,
		withdraw,
		caps
	) );
	assert.equal( result.room.items.length, 0 );
	assert.deepEqual( result.bag.map( row => row.slot ), [ 14, 15 ] );
	const refused = defined( room.storageMoveResult(
		{ opcode: 0xb06d, payload: Uint8Array.from( [ 2, 3 ] ) },
		open,
		bag,
		withdraw,
		caps
	) );
	assert.equal( refused.room, open, "a refusal changes nothing" );

	owner.close();
});

test("every visit lists the room again, so a sibling character's withdrawal shows", () => {
	// Two characters of one account (port-only): the first loads and closes
	// the room, the second empties it, and the first's next visit must draw
	// the room the server lists, not the rows it held before.
	const sent = [], owner = room.createStorageRoom( frame => sent.push( frame ) );
	owner.open( 17 );
	owner.receive( { opcode: 0x321a, payload: Uint8Array.from( [ 150, 1, ...potionRow( 0, 30 ) ] ) }, refs );
	owner.receive( { opcode: 0xb338, payload: Uint8Array.from( [ 1, 4, 0, 0, 0 ] ) }, refs );
	assert.equal( defined( owner.state() ).items.length, 1 );
	owner.close();

	owner.open( 17 );
	assert.equal( sent.at( -1 ).opcode, 0x72c3, "the second visit asks for the list, not the function" );
	assert.equal( defined( owner.state() ).items.length, 0, "no stale row is drawn while it lists" );
	owner.receive( { opcode: 0x321a, payload: Uint8Array.from( [ 150, 0 ] ) }, refs );
	assert.equal( sent.at( -1 ).opcode, 0x7338 );
	owner.receive( { opcode: 0xb338, payload: Uint8Array.from( [ 1, 4, 0, 0, 0 ] ) }, refs );
	const reopened = defined( owner.state() );
	assert.equal( reopened.phase, "open" );
	assert.deepEqual( reopened.items, [], "the emptied room shows empty" );
});

test("a refused open releases the room and leaves the notice to the caller", () => {
	const owner = room.createStorageRoom( () => {} );
	owner.open( 17 );
	const handled = owner.receive( { opcode: 0xb338, payload: Uint8Array.from( [ 2, 4 ] ) }, refs );
	assert.equal( handled, false, "the gameplay owner still shows the too-far notice" );
	assert.equal( owner.state(), null );
});

test("only the 3/3/13/10 type word is the warehouse ticket", () => {
	const word = ( t1, t2, t3, t4 ) => (t1 & 7) << 2 | (t2 & 3) << 5 | (t3 & 15) << 7 | (t4 & 31) << 11;
	assert.equal( room.isWarehouseTicket( word( 3, 3, 13, 10 ) ), true );
	assert.equal( room.isWarehouseTicket( word( 3, 3, 13, 7 ) ), false ); // the repair hammer
	assert.equal( room.isWarehouseTicket( word( 3, 3, 12, 10 ) ), false );
	assert.equal( room.isWarehouseTicket( word( 3, 3, 13, 10 ) | 2 ), false );
});

test("a listed room row is named and drawn like the bag's (BUG-069)", () => {
	// After a login every row comes from the list, which carries only the
	// reference id; the opcode 14 references ahead of it name and draw it.
	const inventory = createInventory( () => {} );
	inventory.bootstrap( { inventorySlotCount: 45, equipmentSlotCount: 13, refItemSnapshot: [], equipItems: [] } );
	inventory.references( [ {
		refObjId: POTION,
		typeFlags: POTION_FLAGS,
		name: "HP Recovery Potion (Small)",
		icon: "item/etc/hp_potion_01.ddj"
	} ] );
	const listed = room.decodeStorageList( Uint8Array.from( [ 150, 1, ...potionRow( 0, 30 ) ] ), refs ).items;
	assert.equal( listed[0]?.icon, undefined, "the wire row has no icon of its own" );
	const [shown] = inventory.presented( listed );
	assert.equal( shown?.icon, "item/etc/hp_potion_01.ddj" );
	assert.equal( shown?.name, "HP Recovery Potion (Small)" );
	assert.equal( shown?.quantity, 30 );
});

test("a stored pickup pet's summoner lists with its pet (BR-261010-1435-63E3)", () => {
	// The incident's last row: slot 14, summoner 0x1D41, state 3, pet 0x1D45
	// (a time-limited pickup pet, TypeID 1/2/... TID4 4), empty name, the
	// remaining seconds and no rentals.
	const SUMMONER = 0x1d41, PET = 0x1d45;
	const row = new Uint8Array( 17 ), v = new DataView( row.buffer );
	row[0] = 14;
	v.setUint32( 1, SUMMONER, true );
	row[5] = 3;
	v.setUint32( 6, PET, true );
	v.setUint16( 10, 0, true );
	v.setInt32( 12, 2401324, true );
	row[16] = 0;
	const list = Uint8Array.from( [ 150, 1, ...row ] );
	const itemRefs = new Map( [ [ SUMMONER, 0xcc | (2 << 11) ] ] ), objRefs = new Map( [ [ PET, 0x1c6 | (4 << 11) ] ] );
	// A reference the snapshot does not carry cannot fail the list either:
	// the item subtype fixes the class of pet it summons, so the record's
	// layout is known and the room decodes the same bytes with no pet
	// references at all.
	const unlisted = defined( room.decodeStorageList( list, itemRefs ).items[0] );
	assert.deepEqual( [ unlisted.summon?.state, unlisted.summon?.refObjId, unlisted.summon?.remainingSeconds ], [
		3,
		PET,
		2401324
	] );
	// A reference the snapshot does know, in the wrong family, still fails.
	assert.throws(
		() => room.decodeStorageList( list, itemRefs, new Map( [ [ PET, 0x1c6 | (1 << 11) ] ] ) ),
		/Invalid summoned object family/
	);
	const listed = defined( room.decodeStorageList( list, itemRefs, objRefs ).items[0] );
	assert.deepEqual( [ listed.slot, listed.refObjId, listed.summon?.state, listed.summon?.refObjId ], [
		14,
		SUMMONER,
		3,
		PET
	] );
	assert.equal( listed.summon?.remainingSeconds, 2401324 );
	// The room owner passes them through its receive path too.
	const sent = [], owner = room.createStorageRoom( frame => sent.push( frame ) );
	owner.open( 7 );
	assert.equal( owner.receive( { opcode: room.OP_STORAGE_LIST, payload: list }, itemRefs, objRefs ), true );
});
