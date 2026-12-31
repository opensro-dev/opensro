// Awaken Stone inventory shared by the packet tests and the rendered page's.
import "./native-source-loader.mjs";

const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);

const SWORD = 7101, NEXT_SWORD = 7102, STONE = 41100;
const SWORD_FLAGS = 0x132c, STONE_FLAGS = 0x75ec;
const SWORD_SLOT = 13, STONE_SLOT = 14;
const REQUEST = 0x7568, ANSWER = 0xb568;
const BODY_LENGTH = 18, PLUS_AT = 4, DURABILITY_AT = 13;
const STONES = 2;

/*
================
swordBody

The server's equipment record without options.
================
*/
export function swordBody( refObjId = SWORD, plus = 0 ) {
	const body = new Uint8Array( BODY_LENGTH ), view = new DataView( body.buffer );
	view.setUint32( 0, refObjId, true );
	view.setUint8( PLUS_AT, plus );
	view.setUint32( DURABILITY_AT, 60, true );
	return [ ...body ];
}

/*
================
answer

A finished upgrade: the stones left, then the new item if one was made.
================
*/
/** @param {number} left @param {number[] | null} made */
export function answer( left, made ) {
	const result = [ made ? 1 : 0, 0, 0, 0 ];
	return Uint8Array.of( 1, 0x14, 1, 1, STONE_SLOT, left, 0, ...result, SWORD_SLOT, STONE_SLOT, ...(made ?? []) );
}

/*
================
bag

A sword at +5 and two stones, with the Alchemy window open.
================
*/
export function bag( enabled = true ) {
	/** @type {number[][]} */
	const sent = [];
	/** @type {string[]} */
	const played = [];
	const inventory = createInventory(
		frame => sent.push( [ frame.opcode, ...frame.payload ] ),
		cue => played.push( cue ),
		() => {}
	);
	inventory.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refItemSnapshot: [
			{ refObjId: SWORD, typeFlags: SWORD_FLAGS },
			{ refObjId: NEXT_SWORD, typeFlags: SWORD_FLAGS },
			{ refObjId: STONE, typeFlags: STONE_FLAGS }
		],
		equipItems: [
			{ slot: SWORD_SLOT, refObjId: SWORD, body: swordBody( SWORD, 5 ) },
			{ slot: STONE_SLOT, refObjId: STONE, body: [ STONE & 0xff, STONE >>> 8, 0, 0, STONES, 0 ] }
		]
	} );
	inventory.setAwakenStones( enabled );
	inventory.process( { kind: "alchemy-open" }, 0 );
	return { inventory, sent, played, state: () => inventory.state().awakenStones };
}

/** @typedef {import("../../src/engine/contracts/item-process.ts").ItemProcessCommand} Command */

/** @type {Command} */
const upgrade = { kind: "alchemy-awaken", target: SWORD_SLOT, stone: STONE_SLOT };

export { ANSWER, NEXT_SWORD, REQUEST, STONE, STONE_FLAGS, STONE_SLOT, SWORD, SWORD_FLAGS, SWORD_SLOT, upgrade };
