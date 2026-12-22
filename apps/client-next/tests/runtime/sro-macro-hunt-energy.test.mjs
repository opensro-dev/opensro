/*
===========================================================================

sro-macro-hunt-energy.test.mjs - the hunt's "Use Energy of Life"

The bag holds scrolls (ITEM_ETC_SECOND_HWAN_SCROLL_01..04). A scroll puts a
buff with one charge on the bar, and the charge fills the Berserk gauge.
The macro spends both, as the v1.696 client does (6dbbd0).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { macroReplay } from "../helpers/sro-macro-frames.mjs";

const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { defaultHuntBlock } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { HUNT_BYTE_ENERGY } = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );

const ITEM_USE = 0x75bd, COUNT_JOB_USE = 0x76fd, COUNT_JOB_START = 0x3021, COUNT_JOB_END = 0x36fc;
const HWAN_LEVEL = 0x3fcb;
const COOLDOWN_GROUP = 0xc9;
const GID = 1, LEVEL = 99, BLUE_LEVEL = 1, GAUGE_FULL = 5;
const BUFF_ITEM = 640079, FIRST_SLOT = 13;
const COMPOSITE_TYPE = 0x76ec; // 3/3/13/14
const CHARGE_TYPE = 0x40ec; // 3/3/1/8

/*
================
scroll
================
*/
/**
 * @param {number} rank
 * @param {number} level
 */
function scroll( rank, level ) {
	const fields = {
		reqLevelType1: 1,
		requiredLevel: level,
		reqLevelType2: 769,
		requiredLevel2: rank,
		useCooldownGroup524: COOLDOWN_GROUP,
		useCooldownDuration528: 1
	};
	return {
		refObjId: BUFF_ITEM + rank,
		typeFlags: COMPOSITE_TYPE,
		codename: `ITEM_ETC_SECOND_HWAN_SCROLL_0${rank}`,
		name: `Energy of Life ${rank}`,
		nativeFields: fields
	};
}
const SCROLL_1 = scroll( 1, 95 ), SCROLL_2 = scroll( 2, 100 );
const QUEST_ITEM = { refObjId: 10485, typeFlags: CHARGE_TYPE, codename: "ITEM_QNO_EU_IVY_3_07", name: "Quest" };
const BUFF = {
	refObjId: BUFF_ITEM,
	typeFlags: CHARGE_TYPE,
	codename: "ITEM_ETC_SECOND_HWAN",
	name: "Energy of Life",
	nativeFields: { useCooldownGroup524: COOLDOWN_GROUP, useCooldownDuration528: 1200000 }
};

/*
================
u32
================
*/
/** @param {number} value */
function u32( value ) {
	return [ value & 0xff, value >>> 8 & 0xff, value >>> 16 & 0xff, value >>> 24 & 0xff ];
}

/*
================
energyWorld

A hunting character with the option ticked and the given bag.
================
*/
/**
 * @param {{ bag?: (typeof SCROLL_1 | typeof QUEST_ITEM)[], gauge?: number, blue?: number, body?: number,
 *   ticked?: boolean, cooldownMs?: number }} [options]
 */
function energyWorld( options = {} ) {
	const { bag = [ SCROLL_1 ], gauge = 0, blue = BLUE_LEVEL, body = 0, ticked = true, cooldownMs = 0 } = options;
	const local = {
		gid: GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "hunter",
		regionId: 257,
		x: 300,
		y: 0,
		z: 310,
		heading: 0,
		appearanceState: [ 1, 0, body ]
	};
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const g = createGameplay( frame => sent.push( frame ), () => {}, () => {}, gid => gid === GID ? local : undefined );
	g.bootstrap( {
		simulationProtocolVersion: 1,
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		character: { hp: 100, maxHp: 100, mp: 100, maxMp: 100, level: LEVEL, berserkPoints: gauge },
		refItemSnapshot: [ SCROLL_1, SCROLL_2, QUEST_ITEM, BUFF ],
		itemCooldowns: cooldownMs ? [ { group: COOLDOWN_GROUP, remainingMs: cooldownMs } ] : [],
		equipItems: bag.map( ( ref, index ) => ({
			slot: FIRST_SLOT + index,
			refObjId: ref.refObjId,
			body: [ ...u32( ref.refObjId ), 3, 0 ]
		}) )
	} );
	g.worldReady();
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	if ( blue ) g.receive( { opcode: HWAN_LEVEL, payload: Uint8Array.of( ...u32( GID ), blue ) }, 0 );
	const hunt = defaultHuntBlock();
	hunt[HUNT_BYTE_ENERGY] = ticked ? 1 : 0;
	g.receive( macroReplay( { huntOn: 1, skillOn: 1, hunt } ), 0 );
	const uses = () =>
		sent.filter( row => row.opcode === ITEM_USE || row.opcode === COUNT_JOB_USE )
			.map( row => row.opcode === ITEM_USE ? [ "scroll", row.payload[0] ] : [ "charge", ...row.payload ] );
	return { g, local, uses };
}

/*
================
buffFrame
================
*/
function buffFrame( uses = 1 ) {
	const payload = Uint8Array.of( ...u32( SCROLL_1.refObjId ), ...u32( 3600 ), ...u32( BUFF_ITEM ), uses );
	return { opcode: COUNT_JOB_START, payload };
}
const CHARGE = [ "charge", ...u32( SCROLL_1.refObjId ), ...u32( BUFF_ITEM ) ];

test("the hunt uses an Energy of Life scroll from the bag", () => {
	const { g, local, uses } = energyWorld();
	g.step( 10, local );
	assert.deepEqual( uses(), [ [ "scroll", FIRST_SLOT ] ] );
	g.dispose();
});

test("a buff already on the bar is spent before another scroll", () => {
	const { g, local, uses } = energyWorld();
	g.receive( buffFrame(), 0 );
	g.step( 10, local );
	assert.deepEqual( uses(), [ CHARGE ] );
	// One request a second: a refusal is asked again, not every tick.
	g.step( 500, local );
	assert.equal( uses().length, 1 );
	g.step( 1100, local );
	assert.deepEqual( uses(), [ CHARGE, CHARGE ] );
	g.dispose();
});

test("a spent buff still on the bar blocks a second scroll until it leaves", () => {
	const { g, local, uses } = energyWorld();
	g.receive( buffFrame( 0 ), 0 );
	g.step( 10, local );
	assert.deepEqual( uses(), [] );
	g.receive( {
		opcode: COUNT_JOB_END,
		payload: Uint8Array.of( ...u32( SCROLL_1.refObjId ), ...u32( BUFF_ITEM ) )
	}, 20 );
	g.step( 1200, local );
	assert.deepEqual( uses(), [ [ "scroll", FIRST_SLOT ] ] );
	g.dispose();
});

test("a scroll the character cannot use yet is skipped for one it can", () => {
	const { g, local, uses } = energyWorld( { bag: [ SCROLL_2, SCROLL_1 ] } );
	g.step( 10, local );
	assert.deepEqual( uses(), [ [ "scroll", FIRST_SLOT + 1 ] ] );
	g.dispose();
});

for (
	const [why, options] of /** @type {[string, Parameters<typeof energyWorld>[0]][]} */ ([
		[ "the option is off", { ticked: false } ],
		[ "the gauge is full", { gauge: GAUGE_FULL } ],
		[ "the character is Berserk", { body: 1 } ],
		[ "the Blue Berserk level is missing", { blue: 0 } ],
		[ "the shared cooldown runs", { cooldownMs: 60000 } ],
		[ "the bag holds only a quest item of the buff's type", { bag: [ QUEST_ITEM ] } ]
	])
) {
	test(`no Energy of Life is used while ${why}`, () => {
		const { g, local, uses } = energyWorld( options );
		g.step( 10, local );
		g.step( 1200, local );
		assert.deepEqual( uses(), [] );
		g.dispose();
	});
}
