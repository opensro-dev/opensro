// Socket alchemy inventory shared by packet tests and rendered window tests.
import "./native-source-loader.mjs";

const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);
const { publishedSocketStones } = await import( "../../src/engine/foundation/gameplay/socket-stones.ts" );

const WEAPON = 7101, STONE = 41000;
const WEAPON_FLAGS = 0x132c, STONE_FLAGS = 0x45ec;
const WEAPON_SLOT = 13, STONE_SLOT = 14;
const SOCKETS = 0x08000000;
const ANSWER = 0xb16a;
const STONES = [ { refObjId: STONE, name: "Gold Stone", skills: [ 1, 2 ] } ];

/*
================
weaponBody

Sockets are [index, stone, level], as the server's writeSockets appends them.
================
*/
/** @param {readonly (readonly [number, number, number])[]} sockets */
export function weaponBody( sockets = [] ) {
	const tail = sockets.flatMap( ( [index, stone, level] ) => [
		index,
		stone & 0xff,
		stone >>> 8 & 0xff,
		stone >>> 16 & 0xff,
		stone >>> 24,
		level
	] );
	const body = new Uint8Array( 18 + (sockets.length ? 1 + tail.length : 0) ), view = new DataView( body.buffer );
	view.setUint32( 0, sockets.length ? WEAPON | SOCKETS : WEAPON, true );
	view.setUint32( 13, 60, true );
	if ( sockets.length ) body.set( [ sockets.length, ...tail ], 18 );
	return [ ...body ];
}

/*
================
bag

A weapon and two stones, with the Alchemy window open.
================
*/
/** @param {readonly (readonly [number, number, number])[]} sockets */
export function bag( sockets = [], stones = STONES ) {
	/** @type {number[][]} */
	const sent = [];
	const inventory = createInventory( frame => sent.push( [ frame.opcode, ...frame.payload ] ), () => {}, () => {} );
	inventory.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refItemSnapshot: [ { refObjId: WEAPON, typeFlags: WEAPON_FLAGS }, { refObjId: STONE, typeFlags: STONE_FLAGS } ],
		equipItems: [
			{ slot: WEAPON_SLOT, refObjId: WEAPON, body: weaponBody( sockets ) },
			{ slot: STONE_SLOT, refObjId: STONE, body: [ STONE & 0xff, STONE >>> 8, 0, 0, 2, 0 ] }
		]
	} );
	inventory.setSocketStones( publishedSocketStones( stones ) );
	inventory.process( { kind: "alchemy-open" }, 0 );
	return { inventory, sent, socketState: () => inventory.state().socketAlchemy };
}

/** @typedef {import("../../src/engine/contracts/item-process.ts").ItemProcessCommand} Command */

/** @type {Command} */
const insert = { kind: "alchemy-socket", action: "insert", target: WEAPON_SLOT, index: 1, stone: STONE_SLOT };

export { ANSWER, insert, STONE, STONES, STONE_SLOT, WEAPON, WEAPON_FLAGS, WEAPON_SLOT };
