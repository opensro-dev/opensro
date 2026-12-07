/*
===========================================================================

collection-book-gameplay.test.mjs - using a talisman in the world lane

#4898 (a v1.188 port): a confirmed talisman use is the ordinary item use
(finding section 1: the server finds the theme and slot from the
codename). Its 0xB5BD answer prints the book's own line - RECORD_FINISH
on success, RECORD_ERR for the already-registered refusal (the low byte
of the native 0x1818, section 2) - and the port's 0x3FD4 snapshot is
published to the HUD. The v1.150 notice table is silent at both codes;
the text lives in the lane, keyed on the use in flight (as the
name-change scroll's does).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createGameplay } = await import(
	sourceFileUrl( "src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts" ).href
);

// TID 3/3/12/5 packed as the client's type word.
const TALISMAN_FLAGS = 3 << 2 | 3 << 5 | 12 << 7 | 5 << 11;
const u16 = n => [ n & 255, n >>> 8 & 255 ];
const u32 = n => [ n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 & 255 ];
const SLOT = 20;
const REF = 32944;

/*
================
world

A local player (gid 1) whose bag holds one talisman at SLOT.
================
*/
function world() {
	const sent = [],
		game = createGameplay( f => sent.push( f ), () => {}, () => {}, undefined );
	game.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refObjSnapshot: [],
		refItemSnapshot: [ { refObjId: REF, typeFlags: TALISMAN_FLAGS, nativeFields: { maxStack: 50 } } ],
		equipItems: [ {
			slot: SLOT,
			refObjId: REF,
			body: [ ...u32( REF ), ...u16( 5 ) ]
		} ]
	} );
	game.seed( { gid: 1, regionId: 1, x: 0, y: 0, z: 0, heading: 0 } );
	return { game, sent };
}

/*
================
success

The ordinary item-use success body: u8 1, slot, u16 quantity, u16 type.
================
*/
function success( quantity = 4 ) {
	return Uint8Array.from( [ 1, SLOT, ...u16( quantity ), ...u16( TALISMAN_FLAGS ) ] );
}

/*
================
noticeKeys

The keys of the notices one frame published.
================
*/
function noticeKeys( game ) {
	return (game.take()?.notices ?? []).map( notice => notice.key );
}

test("a confirmed talisman use sends the ordinary item use", () => {
	const { game, sent } = world();
	const frame = game.command( { kind: "item-use", slot: SLOT, collectionBook: true }, 1 );
	assert.equal( frame.opcode, 0x75bd );
	assert.deepEqual( [ ...frame.payload ], [ SLOT, ...u16( TALISMAN_FLAGS ) ] );
	assert.equal( sent.length, 1 );
});

test("its success answer prints the book's finish line once", () => {
	const { game } = world();
	game.command( { kind: "item-use", slot: SLOT, collectionBook: true }, 1 );
	game.receive( { opcode: 0xb5bd, payload: success() }, 2 );
	assert.deepEqual( noticeKeys( game ), [ "UIIT_MSG_COLLECTION_WINDOW_RECORD_FINISH" ] );
	// The flight is retired: another use's answer adds no second line.
	game.receive( { opcode: 0xb5bd, payload: success() }, 3 );
	assert.deepEqual( noticeKeys( game ), [ "UIIT_MSG_COLLECTION_WINDOW_RECORD_FINISH" ] );
});

test("the already-registered refusal prints the book's error line", () => {
	const { game } = world();
	game.command( { kind: "item-use", slot: SLOT, collectionBook: true }, 1 );
	game.receive( { opcode: 0xb5bd, payload: Uint8Array.from( [ 2, 0x18 ] ) }, 2 );
	assert.deepEqual( noticeKeys( game ), [ "UIIT_MSG_COLLECTION_WINDOW_RECORD_ERR" ] );
});

test("an ordinary talisman use, no confirm, prints no book line", () => {
	const { game } = world();
	game.command( { kind: "item-use", slot: SLOT }, 1 );
	game.receive( { opcode: 0xb5bd, payload: success() }, 2 );
	assert.deepEqual( noticeKeys( game ), [] );
});

test("a character switch retires the use in flight", () => {
	const { game } = world();
	game.command( { kind: "item-use", slot: SLOT, collectionBook: true }, 1 );
	// The character leaves; the next one's unrelated item-use refusal
	// carries the same low byte 0x18 (the thief-den notice), so the old
	// flight must never print the book's error line against it.
	game.reset();
	game.receive( { opcode: 0xb5bd, payload: Uint8Array.from( [ 2, 0x18 ] ) }, 2 );
	assert.deepEqual( noticeKeys( game ), [] );
});

test("the port's snapshot publishes the character's book", () => {
	const { game } = world();
	assert.equal( game.take()?.collectionBook, undefined, "no snapshot, the shard does not run it" );
	const body = Uint8Array.from( [ 2, ...u32( 1 ), ...u32( 0b101 ), ...u32( 3 ), ...u32( 0x80 ) ] );
	game.receive( { opcode: 0x3fd4, payload: body }, 2 );
	const book = game.take()?.collectionBook;
	assert.deepEqual( [ ...book.themes ], [ { themeId: 1, mask: 5 }, { themeId: 3, mask: 0x80 } ] );
	assert.equal( book.revision, 1 );
});
