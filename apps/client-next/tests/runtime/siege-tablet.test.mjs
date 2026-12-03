/*
===========================================================================

siege-tablet.test.mjs - the fortress tablets', guard scrolls' and flags' pick

A fortress tablet (TID 3/3/3/6), guard scroll (TID 3/3/3/7) or flag (TID
3/3/3/9) is judged locally (CIFInventory 560C66 / 560A72 / 5613D3): the
war participation record, the war period, the occupying guild and the
item's fortress role mask; the judged use arms the bag row and sends
nothing. The ground
click (51A150 / 51A5DA) is judged too, then sends 0x75BD with {u32
fortress, u16 region, f32 x, y, z} (696EE8 / 696E46). A refusal shows as
its 0xB5BD answer would.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const {
	SIEGE_GROUND_REFUSAL_NOT_IN_FORTRESS,
	SIEGE_GROUND_REFUSAL_NOT_HOLDER,
	SIEGE_GROUND_REFUSAL_NO_GROUND,
	SIEGE_GROUND_REFUSAL_NO_WAR,
	SIEGE_GROUND_REFUSAL_OUT_OF_RANGE,
	SIEGE_GROUND_REFUSAL_POSITION,
	SIEGE_GROUND_REFUSAL_WAR_RUNNING,
	siegeGroundClickRefusal,
	siegeGroundKind,
	siegeGroundPlan,
	siegeGroundTail
} = await import( "../../src/engine/foundation/gameplay/siege-tablet.ts" );
const { cosItemUseTail } = await import(
	"../../src/engine/foundation/gameplay/cos-item-use.ts"
);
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

const TABLET_FLAGS = flags( 3, 6 ), GUARD_FLAGS = flags( 3, 7 ), FLAG_FLAGS = flags( 3, 9 );
const POTION_FLAGS = flags( 1, 1 );

// The fortress world row (gameworlddata id 2), its fortress (siegefortress
// id 1) and two guilds: the holder and an attacker.
const WORLD = { id: 2, code: "FORTRESS_JANGAN", world: "INS_FORT_JA" };
const JANGAN = 1, HOLDER = { id: 50, name: "Keepers" }, ENEMY = { id: 60, name: "Raiders" };

/*
================
fortressState

In Jangan when local is true, at war when war is true; the holder's
guild is the war row's name.
================
*/
function fortressState( { local = true, war = true, holder = HOLDER.name } = {} ) {
	return {
		worldId: 0x10000 | (local ? WORLD.id : 99),
		worlds: [ WORLD ],
		fortresses: [ { id: JANGAN, code: WORLD.code } ],
		wars: [ { id: JANGAN, name: holder, flags: war ? 1 : 0 } ],
		registered: [],
		listId: 0
	};
}

/*
================
plan
================
*/
function plan( kind, overrides = {} ) {
	// The commander (role 1) under an item whose mask names role 1.
	return siegeGroundPlan( {
		kind,
		fortress: fortressState(),
		guild: HOLDER,
		range: 500,
		role: 1,
		roleMask: 1,
		...overrides
	} );
}

test("only TID 3/3/3/6, 3/3/3/7 and 3/3/3/9 are the fortress ground items", () => {
	assert.equal( siegeGroundKind( TABLET_FLAGS ), "tablet" );
	assert.equal( siegeGroundKind( GUARD_FLAGS ), "guard" );
	assert.equal( siegeGroundKind( FLAG_FLAGS ), "flag" );
	for ( const type of [ flags( 3, 8 ), flags( 3, 20 ), flags( 1, 6 ), flags( 13, 7 ), POTION_FLAGS ] ) {
		assert.equal( siegeGroundKind( type ), undefined );
	}
	// A wrong first band never classifies, whatever the rest says.
	assert.equal( siegeGroundKind( 1 << 2 | 3 << 5 | 3 << 7 | 6 << 11 ), undefined );
});

test("the judgement refuses in the native order", () => {
	// No war participation record first, whatever else is wrong.
	assert.deepEqual(
		plan( "tablet", { fortress: fortressState( { local: false, war: false } ), role: 0 } ),
		{ refusal: SIEGE_GROUND_REFUSAL_NOT_IN_FORTRESS }
	);
	// The period: a tablet needs the war, a guard scroll needs its absence.
	assert.deepEqual( plan( "tablet", { fortress: fortressState( { war: false } ) } ), {
		refusal: SIEGE_GROUND_REFUSAL_NO_WAR
	} );
	assert.deepEqual( plan( "guard", { guild: ENEMY } ), { refusal: SIEGE_GROUND_REFUSAL_WAR_RUNNING } );
	// Then the occupying guild, for guard scrolls only.
	assert.deepEqual( plan( "guard", { fortress: fortressState( { war: false } ), guild: ENEMY } ), {
		refusal: SIEGE_GROUND_REFUSAL_NOT_HOLDER
	} );
	assert.deepEqual( plan( "guard", { fortress: fortressState( { war: false, holder: "Others" } ) } ), {
		refusal: SIEGE_GROUND_REFUSAL_NOT_HOLDER
	} );
	// Then the item's role mask (5529E0), for both: a member with no
	// fortress role is refused before arming, and so is a role the
	// mask does not name; a named role arms.
	assert.deepEqual( plan( "tablet", { role: 0 } ), { refusal: SIEGE_GROUND_REFUSAL_POSITION } );
	assert.deepEqual(
		plan( "guard", { fortress: fortressState( { war: false } ), role: 0 } ),
		{ refusal: SIEGE_GROUND_REFUSAL_POSITION }
	);
	assert.deepEqual( plan( "tablet", { role: 2 } ), { refusal: SIEGE_GROUND_REFUSAL_POSITION } );
	assert.deepEqual( plan( "tablet", { role: 2, roleMask: 2 } ), { fortress: JANGAN, range: 500 } );
	assert.deepEqual( plan( "tablet", { role: 4, roleMask: 5 } ), { fortress: JANGAN, range: 500 } );
	// A judged use arms under its fortress with the item's Range.
	assert.deepEqual( plan( "tablet" ), { fortress: JANGAN, range: 500 } );
	assert.deepEqual( plan( "guard", { fortress: fortressState( { war: false } ) } ), {
		fortress: JANGAN,
		range: 500
	} );
});

test("a flag is judged as a tablet: the record, the running war, the role mask", () => {
	// 5613D3: no occupying-guild check and no war-not-running check, so an
	// attacking guild's flag arms while the war runs.
	assert.deepEqual(
		plan( "flag", { fortress: fortressState( { local: false, war: false } ), role: 0 } ),
		{ refusal: SIEGE_GROUND_REFUSAL_NOT_IN_FORTRESS }
	);
	assert.deepEqual( plan( "flag", { fortress: fortressState( { war: false } ), role: 0 } ), {
		refusal: SIEGE_GROUND_REFUSAL_NO_WAR
	} );
	assert.deepEqual( plan( "flag", { role: 0 } ), { refusal: SIEGE_GROUND_REFUSAL_POSITION } );
	assert.deepEqual( plan( "flag", { guild: ENEMY } ), { fortress: JANGAN, range: 500 } );
	assert.deepEqual( plan( "flag", { fortress: fortressState( { holder: "Others" } ) } ), {
		fortress: JANGAN,
		range: 500
	} );
});

test("the click refuses no ground and an out-of-Range point", () => {
	const pose = { regionId: 0x8006, x: 0, y: 0, z: 0 };
	const at = ( x, y = 0, z = 0 ) => ({ regionId: 0x8006, x, y, z });
	assert.equal( siegeGroundClickRefusal( pose, null, 100 ), SIEGE_GROUND_REFUSAL_NO_GROUND );
	// On the player: a squared distance of 0.25 still refuses.
	assert.equal( siegeGroundClickRefusal( pose, at( 0.5 ), 100 ), SIEGE_GROUND_REFUSAL_NO_GROUND );
	assert.equal( siegeGroundClickRefusal( pose, at( 0.75 ), 100 ), 0 );
	// Range less 5.0 is the reach, and its boundary sends.
	assert.equal( siegeGroundClickRefusal( pose, at( 95 ), 100 ), 0 );
	assert.equal( siegeGroundClickRefusal( pose, at( 96 ), 100 ), SIEGE_GROUND_REFUSAL_OUT_OF_RANGE );
});

test("the tail is fortress u32, region u16, then x, y, z f32 little-endian", () => {
	const tail = siegeGroundTail( JANGAN, 0x8006, 500, 100, 0 );
	assert.equal( tail.length, 18 );
	const view = new DataView( tail.buffer, tail.byteOffset, tail.byteLength );
	assert.equal( view.getUint32( 0, true ), JANGAN );
	assert.equal( view.getUint16( 4, true ), 0x8006 );
	assert.equal( view.getFloat32( 6, true ), 500 );
	assert.equal( view.getFloat32( 10, true ), 100 );
	assert.equal( view.getFloat32( 14, true ), 0 );
	assert.throws( () => siegeGroundTail( -1, 0x8006, 0, 0, 0 ), /fortress/ );
	assert.throws( () => siegeGroundTail( 1, 0, 0, 0, 0 ), /region/ );
	assert.throws( () => siegeGroundTail( 1, 1, Number.NaN, 0, 0 ), /point/ );
});

test("the item-use tail carries the pick, and only the pick", () => {
	const point = { fortress: JANGAN, region: 0x8006, x: 500, y: 100, z: 0 };
	for ( const type of [ TABLET_FLAGS, GUARD_FLAGS, FLAG_FLAGS ] ) {
		assert.deepEqual(
			[ ...cosItemUseTail( type, [], { records: [], siegePoint: point } ) ],
			[ ...siegeGroundTail( JANGAN, 0x8006, 500, 100, 0 ) ]
		);
		assert.throws( () => cosItemUseTail( type, [], { records: [] } ), /Pick a point/ );
	}
});

const TABLET = 33001, GUARD = 33002, FLAG = 33003, POTION = 3630;
const DUNGEON = 0x8006;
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
resident-only and complete, entered into Jangan's fortress world,
holding a tablet (slot 13), a guard scroll (slot 14), a potion (15) and a
flag (16).
================
*/
function fixture() {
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
			{ refObjId: TABLET, typeFlags: TABLET_FLAGS },
			{ refObjId: GUARD, typeFlags: GUARD_FLAGS },
			{ refObjId: POTION, typeFlags: POTION_FLAGS, nativeFields: { maxStack: 50 } },
			{ refObjId: FLAG, typeFlags: FLAG_FLAGS }
		],
		equipItems: [
			{ slot: 13, refObjId: TABLET, body: itemBody( TABLET, 3 ) },
			{ slot: 14, refObjId: GUARD, body: itemBody( GUARD, 3 ) },
			{ slot: 15, refObjId: POTION, body: itemBody( POTION, 5 ) },
			{ slot: 16, refObjId: FLAG, body: itemBody( FLAG, 3 ) }
		],
		localPlayerEntry: { fortressWorld: 0x10000 | WORLD.id },
		gameWorldData: [ { gameWorldId: WORLD.id, warName: WORLD.code, codeName: WORLD.world } ],
		siegeFortressData: [ { fortressId: JANGAN, codeName: WORLD.code } ]
	} );
	game.seed( {
		regionId: DUNGEON,
		x: 100,
		y: 0,
		z: 100,
		gid: 1,
		refObjId: 1,
		heading: 0,
		kind: "local-player",
		name: "Siege",
		countryByte9c: 0
	} );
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
uses

The item-use frames sent so far, optionally for one bag slot.
================
*/
function uses( sent, slot ) {
	return sent.filter( frame => frame.opcode === 0x75bd && (slot === undefined || frame.payload[0] === slot) );
}

/*
================
lastNoticeKey
================
*/
function lastNoticeKey( game ) {
	return game.take()?.notices?.at( -1 )?.key;
}

test("every local refusal shows its native line and sends nothing", () => {
	/** @type {[number, string][]} */
	const lines = [
		[ 0xe1, "UIIT_STT_FORT_ITEMUSE_ERROR_FORTIN" ],
		[ 0xe2, "UIIT_STT_FORT_ITEMUSE_ERROR_FORTPERIOD" ],
		[ 0xe5, "UIIT_STT_FORT_ITEMUSE_ERROR_ONLY_DEFENGUILD" ],
		[ 0xee, "UIIT_MSG_FORT_GUARD_SET_FAIL_03" ],
		[ 0xe0, "UIIT_STT_FORT_ITEMUSE_ERROR_POSITION" ]
	];
	for ( const [code, key] of lines ) {
		const { game, sent } = fixture();
		assert.equal(
			game.command( { kind: "item-use", slot: 13, siegeArm: { refusal: code } }, 0, undefined ),
			null
		);
		assert.deepEqual( sent, [], `refusal ${code} sent a frame` );
		assert.equal( lastNoticeKey( game ), key );
		game.dispose();
	}
});

test("a judged tablet arms, and the ground click sends the tail bytes", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13, siegeArm: { fortress: JANGAN, range: 500 } }, 0, undefined );
	assert.deepEqual( sent, [], "the tablet's activation sent a use" );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	const use = uses( sent ).at( -1 );
	assert.ok( use, "the ground click sent no item use" );
	// [u8 slot][u16 type][u32 fortress][u16 region][f32 x][f32 y][f32 z]
	assert.equal( use.payload.length, 3 + 18 );
	assert.equal( use.payload[0], 13 );
	const view = new DataView( use.payload.buffer, use.payload.byteOffset, use.payload.byteLength );
	assert.equal( view.getUint16( 1, true ), TABLET_FLAGS );
	assert.equal( view.getUint32( 3, true ), JANGAN );
	assert.equal( view.getUint16( 7, true ), DUNGEON );
	assert.equal( view.getFloat32( 9, true ), 500 );
	assert.equal( view.getFloat32( 13, true ), 100 );
	assert.equal( view.getFloat32( 17, true ), 0 );
	// The arm is spent: a second click walks and sends no second use.
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 200, undefined );
	assert.equal( uses( sent ).length, 1 );
	game.dispose();
});

test("a judged guard scroll sends its own row and type word", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 14, siegeArm: { fortress: JANGAN, range: 500 } }, 0, undefined );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	const use = uses( sent, 14 ).at( -1 );
	assert.ok( use, "the ground click sent no guard use" );
	const view = new DataView( use.payload.buffer, use.payload.byteOffset, use.payload.byteLength );
	assert.equal( view.getUint16( 1, true ), GUARD_FLAGS );
	assert.equal( view.getUint32( 3, true ), JANGAN );
	game.dispose();
});

test("a judged flag arms with no confirm, and the ground click sends its tail bytes", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 16, siegeArm: { fortress: JANGAN, range: 500 } }, 0, undefined );
	assert.deepEqual( sent, [], "the flag's activation sent a use" );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	const use = uses( sent, 16 ).at( -1 );
	assert.ok( use, "the ground click sent no flag use" );
	assert.equal( use.payload.length, 3 + 18 );
	const view = new DataView( use.payload.buffer, use.payload.byteOffset, use.payload.byteLength );
	assert.equal( view.getUint16( 1, true ), FLAG_FLAGS );
	assert.equal( view.getUint32( 3, true ), JANGAN );
	assert.equal( view.getUint16( 7, true ), DUNGEON );
	assert.equal( view.getFloat32( 9, true ), 500 );
	assert.equal( view.getFloat32( 13, true ), 100 );
	assert.equal( view.getFloat32( 17, true ), 0 );
	game.dispose();
});

test("a flag's click past its Range or off the ground refuses and sends nothing", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 16, siegeArm: { fortress: JANGAN, range: 300 } }, 0, undefined );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent ), [] );
	assert.equal( lastNoticeKey( game ), "UIIT_MSG_FORT_NOT_USE_ITEM" );
	game.command( { kind: "item-use", slot: 16, siegeArm: { fortress: JANGAN, range: 500 } }, 200, undefined );
	game.command( { kind: "ground-move", query: NO_PICK_QUERY }, 300, undefined );
	assert.deepEqual( uses( sent ), [] );
	assert.equal( lastNoticeKey( game ), "UIIT_MSG_FORT_NOT_USE_ITEM" );
	game.dispose();
});

test("an out-of-Range click refuses, keeps the arm, and a later click is refused again", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13, siegeArm: { fortress: JANGAN, range: 300 } }, 0, undefined );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent ), [] );
	assert.equal( lastNoticeKey( game ), "UIIT_MSG_FORT_NOT_USE_ITEM" );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 200, undefined );
	assert.deepEqual( uses( sent ), [] );
	assert.equal( game.take()?.notices?.filter( n => n.key === "UIIT_MSG_FORT_NOT_USE_ITEM" ).length, 2 );
	game.dispose();
});

test("a click with no ground refuses and the arm still places after", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13, siegeArm: { fortress: JANGAN, range: 500 } }, 0, undefined );
	game.command( { kind: "ground-move", query: NO_PICK_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent ), [] );
	assert.equal( lastNoticeKey( game ), "UIIT_MSG_FORT_NOT_USE_ITEM" );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 200, undefined );
	assert.equal( uses( sent ).length, 1, "the refused click dropped the arm" );
	game.dispose();
});

test("another item's use and the explicit cancel each drop the arm", () => {
	const { game, sent } = fixture();
	game.command( { kind: "item-use", slot: 13, siegeArm: { fortress: JANGAN, range: 500 } }, 0, undefined );
	game.command( { kind: "item-use", slot: 15 }, 10, undefined );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined );
	assert.deepEqual( uses( sent, 13 ), [], "the potion's use left the tablet armed" );
	game.command( { kind: "item-use", slot: 13, siegeArm: { fortress: JANGAN, range: 500 } }, 200, undefined );
	game.command( { kind: "summon-flower-cancel" }, 210, undefined );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 300, undefined );
	assert.deepEqual( uses( sent, 13 ), [], "the cancel left the tablet armed" );
	game.dispose();
});

test("death drops the arm, so the next click sends no use", () => {
	const { game, sent, dead } = fixture();
	game.command( { kind: "item-use", slot: 13, siegeArm: { fortress: JANGAN, range: 500 } }, 0, undefined );
	game.die( 1, 10 );
	dead();
	assert.throws(
		() => game.command( { kind: "ground-move", query: GROUND_QUERY }, 100, undefined ),
		/Movement while dead/
	);
	assert.deepEqual( uses( sent ), [] );
	game.dispose();
});
