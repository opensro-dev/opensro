/*
===========================================================================

sro-macro-hunt-repair.test.mjs - what Auto-Hunt does about broken gear

Runs the gameplay worker: gear breaks while the hunt is on, and the frame it
sends is the repair hammer or the return scroll. A weapon Auto-Skills is
bound to can break and then lie in the bag, where the server refuses to
equip it again; the hunt has to mend that one too.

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
const { defaultHuntBlock, defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { brokenHuntGear } = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );
const { macroBuffSwapCandidates, macroSkillLoadout } = await import(
	"../../src/engine/foundation/gameplay/sro-macro-skill.ts"
);

const OP_ITEM_USE = 0x75bd, OP_MACRO_GEAR = 0x3fdf;
const WEAPON_SOCKET = 6, BAG = 13, WEAPON_BAG = 20;
const WHOLE = 90;
const gear = ( refObjId, canRepair = 1 ) => ({
	refObjId,
	typeFlags: 0x5b2c,
	codename: "ITEM_TEST_STAFF_" + refObjId,
	name: "Staff",
	nativeFields: { maxDurability: 120, canRepair }
});
const ATTACK = gear( 501 ), BUFF = gear( 502 ), UNMENDABLE = gear( 503, 0 );
const HAMMER = { refObjId: 3829, typeFlags: 0x3eec, codename: "ITEM_MALL_REPAIR_HAMMER", name: "Hammer" };
const SCROLL = { refObjId: 61, typeFlags: 0x9ec, codename: "ITEM_ETC_SCROLL_RETURN_01", name: "Return" };
const USE_HAMMER = [ 0xec, 0x3e ], USE_SCROLL = [ 0xec, 0x09 ];

/*
================
u32
================
*/
function u32( value ) {
	return [ value & 255, value >>> 8 & 255, value >>> 16 & 255, value >>> 24 & 255 ];
}

/*
================
equipment

One equipment row: reference, plus, variance, durability, no options.
================
*/
function equipment( slot, reference, durability ) {
	return {
		slot,
		refObjId: reference.refObjId,
		body: [ ...u32( reference.refObjId ), 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u32( durability ), 0 ]
	};
}

/*
================
usedItem

The type word of the item the hunt's first step uses, or undefined. rows
are equipment rows; stacks are the consumables in the bag.
================
*/
function usedItem( rows, stacks, gearRefs = [ 0, 0, 0, 0 ], skillOn = 1 ) {
	const local = {
		gid: 1,
		refObjId: 1907,
		kind: "local-player",
		name: "hunter",
		regionId: 257,
		x: 300,
		y: 0,
		z: 310,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const sent = [];
	const gameplay = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => gid === 1 ? local : undefined );
	gameplay.bootstrap( {
		simulationProtocolVersion: 1,
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		character: { hp: 100, maxHp: 100, mp: 100, maxMp: 100, level: 99, berserkPoints: 0 },
		refItemSnapshot: [ ATTACK, BUFF, UNMENDABLE, ...stacks ],
		equipItems: [
			...rows,
			...stacks.map( ( r, i ) => ({ slot: BAG + i, refObjId: r.refObjId, body: [ ...u32( r.refObjId ), 3, 0 ] }) )
		]
	} );
	gameplay.worldReady();
	gameplay.seed( local );
	gameplay.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	gameplay.receive( { opcode: OP_MACRO_GEAR, payload: Uint8Array.from( gearRefs.flatMap( u32 ) ) }, 0 );
	gameplay.receive( macroReplay( { huntOn: 1, skillOn, hunt: defaultHuntBlock() } ), 0 );
	gameplay.step( 10, local );
	gameplay.dispose();
	const use = sent.find( f => f.opcode === OP_ITEM_USE );
	return use && [ ...use.payload.slice( 1, 3 ) ];
}

test("worn gear that breaks is mended with the hammer, and without one the hunt returns to town", () => {
	const rows = [ equipment( WEAPON_SOCKET, ATTACK, 0 ) ];
	assert.deepEqual( usedItem( rows, [ HAMMER, SCROLL ] ), USE_HAMMER );
	assert.deepEqual( usedItem( rows, [ SCROLL ] ), USE_SCROLL );
	assert.equal( usedItem( [ equipment( WEAPON_SOCKET, ATTACK, WHOLE ) ], [ HAMMER, SCROLL ] ), undefined );
});

test("a broken attack weapon a buff swap carried into the bag is mended too", () => {
	const rows = [ equipment( WEAPON_SOCKET, BUFF, WHOLE ), equipment( WEAPON_BAG, ATTACK, 0 ) ];
	const refs = [ ATTACK.refObjId, 0, BUFF.refObjId, 0 ];
	assert.deepEqual( usedItem( rows, [ HAMMER, SCROLL ], refs ), USE_HAMMER );
	assert.deepEqual( usedItem( rows, [ SCROLL ], refs ), USE_SCROLL );
	// A broken weapon nobody is bound to is only luggage.
	assert.equal( usedItem( rows, [ HAMMER, SCROLL ] ), undefined );
	// Neither is a bound one while Auto-Skills, which swaps it in, is off.
	assert.equal( usedItem( rows, [ HAMMER, SCROLL ], refs, 0 ), undefined );
});

test("gear no hammer can mend sends the hunt to town instead of pressing the hammer for ever", () => {
	const rows = [ equipment( WEAPON_SOCKET, UNMENDABLE, 0 ) ];
	assert.deepEqual( usedItem( rows, [ HAMMER, SCROLL ] ), USE_SCROLL );
});

test("a broken bound weapon counts only while no whole copy lies beside it", () => {
	const row = ( slot, durability ) => ({
		slot,
		durability,
		refObjId: BUFF.refObjId,
		typeFlags: BUFF.typeFlags,
		tooltip: { fields: BUFF.nativeFields }
	});
	assert.equal( brokenHuntGear( [ row( 20, 0 ) ], [ 0, 0, BUFF.refObjId, 0 ] ).length, 1 );
	assert.equal( brokenHuntGear( [ row( 20, 0 ), row( 21, WHOLE ) ], [ 0, 0, BUFF.refObjId, 0 ] ).length, 0 );
});

test("Auto-Skills does not ask for a broken weapon, and asks once it is mended", () => {
	/** @type {import("../../src/engine/foundation/gameplay/sro-macro.ts").MacroSettings} */
	const settings = { ...defaultMacroSettings(), gearRefs: [ ATTACK.refObjId, 0, BUFF.refObjId, 0 ] };
	const row = ( slot, reference, durability ) => ({ slot, durability, ...reference });
	const worn = row( WEAPON_SOCKET, BUFF, WHOLE );
	assert.equal( macroSkillLoadout( settings, "attack", [ worn, row( WEAPON_BAG, ATTACK, 0 ) ] ), null );
	assert.equal(
		macroSkillLoadout( settings, "attack", [ worn, row( WEAPON_BAG, ATTACK, WHOLE ) ] )?.[0].source,
		WEAPON_BAG
	);
	const attacking = row( WEAPON_SOCKET, ATTACK, WHOLE );
	assert.deepEqual( macroBuffSwapCandidates( settings, [ attacking, row( WEAPON_BAG, BUFF, 0 ) ] ), [] );
	assert.equal( macroBuffSwapCandidates( settings, [ attacking, row( WEAPON_BAG, BUFF, WHOLE ) ] ).length, 1 );
});
