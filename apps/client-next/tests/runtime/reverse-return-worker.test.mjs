// Reverse Return worker login and packet tests.
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";

const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

// An etc item (3/3) of type 3, type 4 = 3.
const REVERSE_SCROLL = 3 << 2 | 3 << 5 | 3 << 7 | 3 << 11;

/*
================
seedReverseWorker

Reset the worker as a new login would, including the scroll and local player.
================
*/
function seedReverseWorker( gameplay, rules ) {
	gameplay.bootstrap( {
		...rules,
		refItemSnapshot: [ { refObjId: 3795, typeFlags: REVERSE_SCROLL } ],
		equipItems: [ { refObjId: 3795, slot: 21, body: [ 0xd3, 0x0e, 0, 0, 2, 0 ] } ]
	} );
	gameplay.seed( {
		gid: 1,
		refObjId: 1,
		kind: "local-player",
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		name: "Author"
	} );
}

test("the worker sends the point as the byte after the type word", () => {
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ) );
	seedReverseWorker( gameplay, {} );
	gameplay.command( { kind: "item-use", slot: 21, reverseChoice: 2 }, 1, undefined );
	assert.deepEqual( sent, [ {
		opcode: 0x75bd,
		payload: Uint8Array.of( 21, REVERSE_SCROLL & 255, REVERSE_SCROLL >>> 8, 2 )
	} ] );
	gameplay.dispose();
});

test("the worker sends choice 7 and the point id as a u32 after the type word", () => {
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ) );
	seedReverseWorker( gameplay, {
		reverseMapPoints: [ { id: 1, name: "Jangan", regionId: 25000, x: 900, y: 0, z: 900 } ]
	} );
	gameplay.command( { kind: "item-use", slot: 21, reverseChoice: 7, reverseMapPoint: 0x01020304 }, 1, undefined );
	assert.deepEqual( sent, [ {
		opcode: 0x75bd,
		payload: Uint8Array.of( 21, REVERSE_SCROLL & 255, REVERSE_SCROLL >>> 8, 7, 4, 3, 2, 1 )
	} ] );
	gameplay.dispose();
});

test("a bootstrap with no party flag clears the previous offer and rejects a stale worker command", () => {
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ) );
	try {
		seedReverseWorker( gameplay, { reverseReturnParty: true } );
		assert.equal( gameplay.take()?.reverseReturnParty, true );
		seedReverseWorker( gameplay, {} );
		assert.equal( defined( gameplay.take() ).reverseReturnParty, undefined );
		gameplay.command( { kind: "item-use", slot: 21, reverseChoice: 4, reversePartyGid: 42 }, 1, undefined );
		assert.equal( sent.length, 0 );
	} finally {
		gameplay.dispose();
	}
});

test("the worker sends the party, user and enroll choices as their tails", () => {
	const sent = [];
	const gameplay = createGameplay( frame => sent.push( frame ) );
	seedReverseWorker( gameplay, { reverseReturnParty: true } );
	const word = [ REVERSE_SCROLL & 255, REVERSE_SCROLL >>> 8 ];
	gameplay.command( { kind: "item-use", slot: 21, reverseChoice: 4, reversePartyGid: 0x01020304 }, 1, undefined );
	assert.deepEqual( sent.at( -1 ), { opcode: 0x75bd, payload: Uint8Array.of( 21, ...word, 4, 4, 3, 2, 1 ) } );
	// The party flight's refusal byte reads as the left-party line; the
	// same byte with no flight is the native mapper's business.
	gameplay.receive( { opcode: 0xb5bd, payload: Uint8Array.of( 2, 0xf6 ) }, 1 );
	assert.equal(
		defined( defined( gameplay.take() ).notices ).at( -1 )?.key,
		"UIIT_MSG_REVERSE_RETRUN_SCROLL_PARTY_MOVE"
	);
	gameplay.command( { kind: "item-use", slot: 21, reverseChoice: 5 }, 1, undefined );
	assert.deepEqual( sent.at( -1 ), { opcode: 0x75bd, payload: Uint8Array.of( 21, ...word, 5 ) } );
	gameplay.receive( { opcode: 0xb5bd, payload: Uint8Array.of( 2, 0xfa ) }, 1 );
	assert.equal(
		defined( defined( gameplay.take() ).notices ).at( -1 )?.key,
		"UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_MOVE_FAIL_2"
	);
	gameplay.command( { kind: "item-use", slot: 21, reverseChoice: 6 }, 1, undefined );
	assert.deepEqual( sent.at( -1 ), { opcode: 0x75bd, payload: Uint8Array.of( 21, ...word, 6 ) } );
	// An enroll's success answer is the set line (and spends nothing).
	gameplay.receive( { opcode: 0xb5bd, payload: Uint8Array.of( 1, 21, 2, 0, ...word ) }, 1 );
	assert.equal(
		defined( defined( gameplay.take() ).notices ).at( -1 )?.key,
		"UIIT_MSG_REVERSE_RETRUN_SCROLL_USER_APPOINT_SELECTION_END"
	);
	assert.throws( () => gameplay.command( { kind: "item-use", slot: 21, reverseChoice: 4 }, 1, undefined ) );
	gameplay.dispose();
});
