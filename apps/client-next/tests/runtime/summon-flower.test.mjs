/*
===========================================================================

summon-flower.test.mjs - the Magic POP flower's TypeID, tail and placement

A right click on a 3/3/3/20 flower only arms its bag row, which the worker
publishes in the gameplay state; the next ground click sends the ordinary
0x75BD with the 14-byte placement tail, and the explicit cancel, another
item use or the row leaving or changing drops the arm with nothing sent
(port-only, not native: v1.150 has no such row).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { isSummonFlower, summonFlowerTail } = await import(
	"../../src/engine/foundation/gameplay/cos-item-use.ts"
);
const { worldCursor } = await import( "../../src/engine/foundation/ui/world-cursor.ts" );
const { worldMousedownActions } = await import( "../../src/engine/foundation/ui/mouse-modes.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

/*
================
flags

The native type word of TID1 3, TID2 3, TID3 group and TID4 subtype.
================
*/
function flags( group, subtype ) {
	return 3 << 2 | 3 << 5 | group << 7 | subtype << 11;
}

// The flower's own word (3/3/3/20), a potion's word (3/3/1/1), and a
// dungeon region whose navigation admits the cheap resident-only product.
const FLOWER_FLAGS = flags( 3, 20 );
const POTION_FLAGS = flags( 1, 1 );
const FLOWER_A = 41182, FLOWER_B = 41183, POTION = 3630;
const DUNGEON = 0x8006;
const POSE = { regionId: DUNGEON, x: 100, y: 0, z: 100, angle: 0 };

/*
================
groundQuery

A pick ray whose half-depth point is (500, 100, 0) in the dungeon's own
coordinates, the frame pick-destination.ts produces.
================
*/
const GROUND_QUERY = {
	originRegion: DUNGEON,
	ray: { start: [ 0, 100, 0 ], delta: [ 1000, 0, 0 ] },
	terrainDepth: 0.5
};

// A ray with no terrain depth and no navigation object resolves to nothing.
const NO_PICK_QUERY = {
	originRegion: DUNGEON,
	ray: { start: [ 0, 100, 0 ], delta: [ 1000, 0, 0 ] },
	terrainDepth: null
};

/*
================
itemBody

One bag row's decoded body: the item reference and the stack count.
================
*/
function itemBody( refObjId, quantity ) {
	const body = Buffer.alloc( 6 );
	body.writeUInt32LE( refObjId );
	body.writeUInt16LE( quantity, 4 );
	return [ ...body ];
}

/*
================
fixture

A gameplay owner standing in a dungeon whose navigation product is
resident-only and complete, holding two flower references (slots 13 and
14), a potion (15) and an empty slot 16.
================
*/
function fixture( flowerCount = 1 ) {
	const sent = [];
	let dead = false;
	const game = createGameplay(
		frame => sent.push( frame ),
		undefined,
		undefined,
		gid =>
			gid === 1 ? /** @type {any} */ ({ gid: 1, kind: "player", appearanceState: [ dead ? 2 : 1 ] }) : undefined
	);
	game.bootstrap( {
		simulationProtocolVersion: 1,
		refItemSnapshot: [
			{ refObjId: FLOWER_A, typeFlags: FLOWER_FLAGS },
			{ refObjId: FLOWER_B, typeFlags: FLOWER_FLAGS },
			{ refObjId: POTION, typeFlags: POTION_FLAGS, nativeFields: { maxStack: 50 } }
		],
		equipItems: [
			{ slot: 13, refObjId: FLOWER_A, body: itemBody( FLOWER_A, flowerCount ) },
			{ slot: 14, refObjId: FLOWER_B, body: itemBody( FLOWER_B, 1 ) },
			{ slot: 15, refObjId: POTION, body: itemBody( POTION, 5 ) }
		]
	} );
	game.seed( { ...POSE, gid: 1, refObjId: 1, heading: 0, kind: "local-player", name: "Flower", countryByte9c: 0 } );
	game.command(
		{ kind: "navigation", regionId: DUNGEON, bundle: { regionId: DUNGEON, complete: true, objects: [] } },
		0,
		undefined
	);
	game.take();
	sent.length = 0;
	return {
		game,
		sent,
		dead: () => {
			dead = true;
		}
	};
}

/*
================
stateOf

The state the worker published, or a failure: the arm and the pending lane
are published fields, so a null take means the test expected none.
================
*/
function stateOf( game ) {
	const state = game.take();
	if ( !state ) throw new Error( "the worker published no state" );
	return state;
}

/*
================
uses

The item-use frames sent so far.
================
*/
function uses( sent ) {
	return sent.filter( frame => frame.opcode === 0x75bd );
}

test("only 3/3/3/20 enters the flower's placement mode", () => {
	assert.equal( isSummonFlower( FLOWER_FLAGS ), true );
	for ( const type of [ flags( 3, 19 ), flags( 3, 23 ), flags( 13, 20 ), flags( 1, 20 ), POTION_FLAGS ] ) {
		assert.equal( isSummonFlower( type ), false );
	}
});

test("the tail is region u16 then x, y, z f32 little-endian", () => {
	const tail = summonFlowerTail( 0x6a48, 12.5, -3.25, 700.125 );
	assert.equal( tail.length, 14 );
	const view = new DataView( tail.buffer, tail.byteOffset, tail.byteLength );
	assert.equal( view.getUint16( 0, true ), 0x6a48 );
	assert.equal( view.getFloat32( 2, true ), 12.5 );
	assert.equal( view.getFloat32( 6, true ), -3.25 );
	assert.equal( view.getFloat32( 10, true ), 700.125 );
});

test("a malformed region or point refuses instead of sending", () => {
	assert.throws( () => summonFlowerTail( 0, 0, 0, 0 ), /region/ );
	assert.throws( () => summonFlowerTail( 0x10000, 0, 0, 0 ), /region/ );
	assert.throws( () => summonFlowerTail( 1, Number.NaN, 0, 0 ), /point/ );
	assert.throws( () => summonFlowerTail( 1, 0, Number.POSITIVE_INFINITY, 0 ), /point/ );
});

test("placement mode draws the placement cursor over any hover", () => {
	assert.equal( worldCursor( undefined, undefined, false, false, true ), 0x96 );
	assert.equal( worldCursor( undefined, undefined, false, false ), 0x95 );
});

test("the right click publishes the arm, the ground click sends the placement tail", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	assert.deepEqual( uses( sent ), [] );
	assert.deepEqual( stateOf( game ).summonFlowerPlacement, { slot: 13, refObjId: FLOWER_A } );

	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	const use = uses( sent ).at( -1 );
	assert.ok( use, "the ground click sent no item use" );
	assert.equal( use.payload.length, 3 + 14 );
	assert.equal( use.payload[0], 13 );
	const view = new DataView( use.payload.buffer, use.payload.byteOffset, use.payload.byteLength );
	assert.equal( view.getUint16( 1, true ), FLOWER_FLAGS );
	assert.equal( view.getUint16( 3, true ), DUNGEON );
	assert.equal( view.getFloat32( 5, true ), 500 );
	assert.equal( view.getFloat32( 9, true ), 100 );
	assert.equal( view.getFloat32( 13, true ), 0 );
	const after = game.take();
	assert.ok( after );
	assert.equal( after.summonFlowerPlacement, null );
	game.dispose();
});

test("a background command such as navigation never drops the arm", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	game.command(
		{ kind: "navigation", regionId: DUNGEON, bundle: { regionId: DUNGEON, complete: true, objects: [] } },
		10,
		undefined
	);
	assert.deepEqual( stateOf( game ).summonFlowerPlacement, { slot: 13, refObjId: FLOWER_A } );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.equal( uses( sent ).length, 1, "the navigation cancelled the placement" );
	game.dispose();
});

test("the explicit cancel leaves the arm with nothing sent", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	game.command( { kind: "summon-flower-cancel" }, 10, undefined );
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent ), [] );
	game.dispose();
});

test("an emptied slot cancels the placement instead of sending", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	// The bag row leaves before the click: the use's answer empties the slot.
	game.receive(
		{ opcode: 0xb5bd, payload: Uint8Array.of( 1, 13, 0, 0, FLOWER_FLAGS & 0xff, FLOWER_FLAGS >> 8 ) },
		10
	);
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent ), [] );
	game.dispose();
});

test("another item's use clears the arm with nothing placed", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	game.command( { kind: "item-use", slot: 15 }, 10, undefined );
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent ).filter( frame => frame.payload[0] === 13 ), [] );
	game.dispose();
});

test("a second flower reference re-arms to its own row", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	game.command( { kind: "item-use", slot: 14 }, 10, undefined );
	assert.deepEqual( stateOf( game ).summonFlowerPlacement, { slot: 14, refObjId: FLOWER_B } );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	const use = uses( sent ).at( -1 );
	assert.equal( use.payload[0], 14 );
	const view = new DataView( use.payload.buffer, use.payload.byteOffset, use.payload.byteLength );
	assert.equal( view.getUint16( 1, true ), FLOWER_FLAGS );
	game.dispose();
});

test("a busy inventory keeps the arm instead of throwing, and retrying after settle places", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	// A move in flight holds the inventory lane.
	game.command( { kind: "inventory-move", source: 15, destination: 16, quantity: 1 }, 10, undefined );
	assert.equal( stateOf( game ).inventoryPending, true );
	assert.doesNotThrow( () => game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined ) );
	assert.deepEqual( uses( sent ), [] );
	assert.deepEqual( stateOf( game ).summonFlowerPlacement, { slot: 13, refObjId: FLOWER_A } );
	// Settle the inventory move (0xB06D [1, 0, src=15, dst=16, qty=1u16, submoveCount=0]) and retry placement.
	game.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 15, 16, 1, 0, 0 ) }, 120 );
	assert.equal( stateOf( game ).inventoryPending, false );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 150, undefined );
	assert.equal( uses( sent ).length, 1 );
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	// A rapid follow-up ground-move right after the retry send is dropped (no walk).
	const sentBefore = sent.length;
	assert.equal( game.command( { kind: "ground-move", query: GROUND_QUERY }, 200, undefined ), null );
	assert.equal( sent.length, sentBefore );
	game.dispose();
});

test("double-click ground-moves right after placement are dropped instead of walking", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.equal( uses( sent ).length, 1 );
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	const sentAfterUse = sent.length;
	// Within the 500 ms window, ground-move is dropped and sends nothing.
	assert.equal( game.command( { kind: "ground-move", query: GROUND_QUERY }, 200, undefined ), null );
	assert.equal( game.command( { kind: "ground-move", query: GROUND_QUERY }, 599, undefined ), null );
	assert.equal( sent.length, sentAfterUse );
	// At or past the window, a ground-move walks normally (not another 0x75BD).
	const walk = game.command( { kind: "ground-move", query: GROUND_QUERY }, 600, undefined );
	assert.ok( walk );
	assert.equal( sent.length, sentAfterUse + 1 );
	assert.equal( uses( sent ).length, 1 );
	game.dispose();
});

test("re-arming the same slot after placement places again even within the double-click window", () => {
	const { game, sent } = fixture( 2 );
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.equal( uses( sent ).length, 1 );
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	// Server confirms one consumed (quantity 1 remains in slot 13).
	game.receive(
		{ opcode: 0xb5bd, payload: Uint8Array.of( 1, 13, 1, 0, FLOWER_FLAGS & 0xff, FLOWER_FLAGS >> 8 ) },
		150
	);
	assert.equal( stateOf( game ).inventoryPending, false );
	// Re-arm the same slot and place at t = 250 (< 100 + 500): placement is served, not dropped.
	game.command( { kind: "item-use", slot: 13 }, 200, undefined );
	assert.deepEqual( stateOf( game ).summonFlowerPlacement, { slot: 13, refObjId: FLOWER_A } );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 250, undefined );
	assert.equal( uses( sent ).length, 2 );
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	game.dispose();
});

test("a ground click with no pick cancels with nothing sent", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	game.take();
	game.command( { kind: "ground-move", query: NO_PICK_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent ), [] );
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	game.dispose();
});

test("an armed placement's secondary button cancels without the mode's quickslot", () => {
	// Mouse mode 1's shortcut button is the secondary one; an arm suppresses it.
	assert.deepEqual( worldMousedownActions( 1, 2, false, true ), { cancel: true, shortcut: false } );
	// Unarmed, the secondary button is mode 1's quickslot, not a cancel.
	assert.deepEqual( worldMousedownActions( 1, 2, false, false ), { cancel: false, shortcut: true } );
	// Mode 0's shortcut is the wheel; the secondary button only cancels.
	assert.deepEqual( worldMousedownActions( 0, 1, false, true ), { cancel: false, shortcut: false } );
	assert.deepEqual( worldMousedownActions( 0, 2, false, true ), { cancel: true, shortcut: false } );
	assert.deepEqual( worldMousedownActions( 0, 2, false, false ), { cancel: false, shortcut: false } );
	// A UI-covered press is the UI's.
	assert.deepEqual( worldMousedownActions( 1, 2, true, false ), { cancel: false, shortcut: false } );
});

test("death clears the arm, so the next click sends nothing", () => {
	const { game, sent, dead } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	assert.deepEqual( stateOf( game ).summonFlowerPlacement, { slot: 13, refObjId: FLOWER_A } );
	dead();
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent ), [] );
	game.dispose();
});

test("die() immediately clears an armed flower and ignores item-use while dead", () => {
	const { game, sent, dead } = fixture();
	game.command( { kind: "item-use", slot: 13 }, 0, undefined );
	assert.deepEqual( stateOf( game ).summonFlowerPlacement, { slot: 13, refObjId: FLOWER_A } );
	game.die( 1, 10 );
	assert.equal( stateOf( game ).summonFlowerPlacement, null );
	// Once dead, a subsequent item-use on a flower returns null early even while
	// inventoryPending is true (never falls through to throw Inventory is busy)
	// and cannot re-arm; a ground-move hits the dead-movement guard instead of placing.
	dead();
	game.command( { kind: "inventory-move", source: 15, destination: 16, quantity: 1 }, 15, undefined );
	assert.equal( stateOf( game ).inventoryPending, true );
	assert.equal( game.command( { kind: "item-use", slot: 13 }, 20, undefined ), null );
	assert.equal( game.take()?.summonFlowerPlacement ?? null, null );
	assert.throws(
		() => game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined ),
		/Movement while dead/
	);
	assert.deepEqual( uses( sent ), [] );
	game.dispose();
});

/*
================
monsterRow

One standing monster create row: the fields the client's monster leg
reads, then the name mask, the optional attack-flags word and rarity.
================
*/
/**
 * @param {{ mask: number, attackFlags?: number, rarity?: number }} row
 */
function monsterRow( { mask, attackFlags, rarity = 3 } ) {
	const parts = [];
	const push = ( bytes ) => parts.push( Buffer.from( bytes ) );
	const u8 = n => [ n ];
	const u16 = n => {
		const b = Buffer.alloc( 2 );
		b.writeUInt16LE( n );
		return b;
	};
	const u32 = n => {
		const b = Buffer.alloc( 4 );
		b.writeUInt32LE( n );
		return b;
	};
	const f32 = n => {
		const b = Buffer.alloc( 4 );
		b.writeFloatLE( n );
		return b;
	};
	push( u32( 41226 ) );
	push( u32( 400002 ) );
	push( u16( 0x655e ) );
	push( f32( 960 ) );
	push( f32( 20 ) );
	push( f32( 458 ) );
	push( u16( 0 ) );
	push( u8( 0 ) );
	push( u8( 2 ) );
	push( u8( 0 ) );
	push( u16( 0 ) );
	push( u8( 0 ) );
	push( u8( 0 ) );
	push( u8( 2 ) );
	push( f32( 0 ) );
	push( f32( 0 ) );
	push( f32( 100 ) );
	push( u8( 0 ) );
	push( u8( mask ) );
	const name = Buffer.from( "Flower" );
	push( u16( name.length ) );
	push( name );
	if ( attackFlags !== undefined ) push( u32( attackFlags ) );
	push( u8( rarity ) );
	// The single-spawn form's trailing appearance selector.
	push( u8( 0 ) );
	return Buffer.concat( parts );
}

test("a protected flower's spawn publishes no attack flag", async () => {
	const { decodeCharacterSpawn } = await import( "../../src/engine/foundation/gameplay/character-spawn.ts" );
	const flower = decodeCharacterSpawn( monsterRow( { mask: 3, attackFlags: 0 } ), "monster", 0x00c6, true );
	assert.equal( flower.kind, "monster" );
	assert.equal( flower.name, "Flower" );
	assert.equal( flower.attackFlags, 0 );
	assert.equal( flower.rarity, 3 );
	// An ordinary monster keeps the client's default attack flag.
	const ordinary = decodeCharacterSpawn( monsterRow( { mask: 1 } ), "monster", 0x00c6, true );
	assert.equal( ordinary.attackFlags, 0x10 );
});
