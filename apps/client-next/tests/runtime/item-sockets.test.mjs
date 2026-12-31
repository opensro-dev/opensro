/*
===========================================================================

item-sockets.test.mjs - an item's sockets from the wire to the tooltip (#3911)

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { decodeInventoryItem } = await import( "../../src/engine/foundation/gameplay/inventory-item.ts" );
const { publishedSocketStones, presentedSocket } = await import(
	"../../src/engine/foundation/gameplay/socket-stones.ts"
);
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );
const { storageRow } = await import( "../../src/engine/foundation/gameplay/storage-transfer.ts" );
const { merchantBinding } = await import( "../../src/engine/foundation/ui/merchant.ts" );
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);

const WEAPON = 7101, POTION = 7102, STONE = 41000, SKILL = 36620;
const WEAPON_FLAGS = 0x132c, POTION_FLAGS = 0x8ec;
// Equipment whose tooltip needs no stat fields.
const DRESS_FLAGS = 0x2c;
const SOCKETS = 0x08000000, BOUND = 0x80000000;
const REFS = new Map( [ [ WEAPON, WEAPON_FLAGS ], [ POTION, POTION_FLAGS ] ] );
const STONES = [ { refObjId: STONE, name: "Gold Stone", icon: "gold.ddj", skills: [ SKILL - 1, SKILL ] } ];

/*
================
weapon

A weapon's body with the socket bytes the server's writeSockets appends.
================
*/
function weapon( sockets, mark = SOCKETS ) {
	const tail = sockets.flatMap( ( [index, stone, level] ) => [
		index,
		stone & 0xff,
		stone >>> 8 & 0xff,
		stone >>> 16 & 0xff,
		stone >>> 24,
		level
	] );
	const body = new Uint8Array( 18 + (mark & SOCKETS ? 1 + tail.length : 0) ), view = new DataView( body.buffer );
	view.setUint32( 0, (WEAPON | mark) >>> 0, true );
	view.setUint32( 13, 60, true );
	if ( mark & SOCKETS ) body.set( [ sockets.length, ...tail ], 18 );
	return body;
}

/*
================
decoded
================
*/
function decoded( body ) {
	const { item, next } = decodeInventoryItem( body, 0, REFS );
	assert.ok( item );
	assert.equal( next, body.length );
	return item;
}

test("the sockets follow the magic options and every byte is read", () => {
	const body = weapon( [ [ 0, STONE, 2 ], [ 2, 0, 0 ] ], (SOCKETS | BOUND) >>> 0 );
	const item = decoded( body );
	assert.equal( item.refObjId, WEAPON );
	assert.equal( item.binding, "character" );
	assert.deepEqual( item.sockets, [ { index: 0, stone: STONE, level: 2 }, { index: 2, stone: 0, level: 0 } ] );
});

test("an unmarked body reads as before", () => {
	const item = decoded( weapon( [], 0 ) );
	assert.equal( "sockets" in item, false );
});

test("a malformed socket list is refused", () => {
	for (
		const sockets of [
			[],
			[ [ 3, 0, 0 ] ],
			[ [ 1, 0, 0 ], [ 1, 0, 0 ] ],
			[ [ 0, 0, 0 ], [ 1, 0, 0 ], [ 2, 0, 0 ], [ 0, 0, 0 ] ]
		]
	) assert.throws( () => decodeInventoryItem( weapon( sockets ), 0, REFS ), /socket/ );
	assert.throws( () => decodeInventoryItem( weapon( [ [ 0, STONE, 1 ] ] ).subarray( 0, 22 ), 0, REFS ), /Truncated/ );
	const potion = new Uint8Array( 7 );
	new DataView( potion.buffer ).setUint32( 0, POTION | SOCKETS, true );
	assert.throws( () => decodeInventoryItem( potion, 0, REFS ), /Sockets on an item/ );
});

test("the shard's list names a socket's stone and its skill", () => {
	const stones = publishedSocketStones( STONES );
	assert.equal( publishedSocketStones( undefined ).size, 0 );
	assert.deepEqual( presentedSocket( { index: 0, stone: STONE, level: 2 }, stones ), {
		index: 0,
		stone: STONE,
		level: 2,
		name: "Gold Stone",
		icon: "gold.ddj",
		skill: SKILL
	} );
	const empty = { index: 1, stone: 0, level: 0 };
	assert.equal( presentedSocket( empty, stones ), empty );
	for (
		const bad of [ {}, [ null ], [ { ...STONES[0], skills: [] } ], [ { ...STONES[0], refObjId: 0 } ], [ {
			...STONES[0],
			name: 4
		} ] ]
	) {
		assert.throws( () => publishedSocketStones( bad ), /Invalid socket stone/ );
	}
});

test("the tooltip lists each made socket", () => {
	const item = decoded( weapon( [ [ 0, STONE, 2 ], [ 2, 0, 0 ] ] ) );
	const stones = publishedSocketStones( STONES );
	const shown = {
		...item,
		name: "Dress",
		typeFlags: DRESS_FLAGS,
		tooltip: { fields: {} },
		sockets: (item.sockets ?? []).map( row => presentedSocket( row, stones ) )
	};
	const words = { UIIT_CTL_SOCKET_TAP_TITLE: "Socket", UIIT_STT_SOCKET_EMPTY_SLOT: "Empty slot" };
	const lines = value =>
		itemTooltip( value, { masteries: [] }, symbol => words[symbol] ?? "" ).map( row => row.value );
	assert.deepEqual( lines( shown ).filter( line => line.startsWith( "Socket" ) ), [
		"Socket 1: Gold Stone Lv.2",
		"Socket 3: Empty slot"
	] );
	assert.equal( lines( { ...shown, sockets: undefined } ).some( line => line.startsWith( "Socket" ) ), false );
});

test("two items that differ only in a stone are not the same item", () => {
	const [one, two] = [ 1, 2 ].map( level => decoded( weapon( [ [ 0, STONE, level ] ] ) ) );
	assert.notEqual( storageRow( one ).identity, storageRow( two ).identity );
	assert.notEqual( merchantBinding( one ), merchantBinding( two ) );
});

test("the session names the stones of any item it shows, and forgets them on a shard without the setting", () => {
	const inventory = createInventory( () => {}, () => {}, () => {} );
	inventory.bootstrap( { inventorySlotCount: 109, equipmentSlotCount: 13 } );
	const item = decoded( weapon( [ [ 0, STONE, 1 ] ] ) );
	const shown = () => inventory.presented( [ item ] )[0]?.sockets?.[0];
	inventory.setSocketStones( publishedSocketStones( STONES ) );
	assert.equal( shown()?.name, "Gold Stone" );
	assert.equal( shown()?.skill, SKILL - 1 );
	inventory.setSocketStones( publishedSocketStones( undefined ) );
	assert.equal( shown()?.name, undefined );
	assert.equal( shown()?.stone, STONE );
});
