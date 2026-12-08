/*
===========================================================================

sro-macro-hunt-modes.test.mjs - the home and self-defense hunt modes

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { product } from "../helpers/navigation-fixture.mjs";
import { macroReplay } from "../helpers/sro-macro-frames.mjs";

const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { defaultHuntBlock } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const MOVE = 9, SELECT = 0x745a, ACTION = 0x72cd;

/*
================
huntWorld
================
*/
function huntWorld( range, stay, distant ) {
	const local = {
		gid: 1,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "hunter",
		regionId: 257,
		x: 300,
		y: 0,
		z: 310,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const mob = {
		...local,
		kind: /** @type {const} */ ("monster"),
		refObjId: 2000,
		gid: 2,
		x: distant ? 420 : 304
	};
	const other = { ...mob, gid: 3, x: distant ? 450 : 302 };
	const monsters = [ mob, other ];
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const g = createGameplay(
		frame => sent.push( frame ),
		() => {},
		() => {},
		gid => gid === local.gid ? local : monsters.find( row => row.gid === gid ),
		() => {},
		() => monsters
	);
	g.bootstrap( { simulationProtocolVersion: 1, character: { hp: 100, maxHp: 100 } } );
	g.worldReady();
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true, macroStayInCenter: stay } ) ) );
	const nav = product();
	nav.objects = [];
	g.command( { kind: "navigation", regionId: local.regionId, bundle: nav }, 0, undefined, local );
	const hunt = defaultHuntBlock();
	hunt[0] = range;
	g.receive( macroReplay( { huntOn: 1, skillOn: 1, hunt, buff: [], attack: [] } ), 0 );
	return { g, local, mob, other, sent };
}

/*
================
monsterHit

A complete GameWorld cast result: one stage, one victim, packed damage.
================
*/
function monsterHit( caster, victim, token, damage ) {
	const payload = new Uint8Array( 34 ), v = new DataView( payload.buffer );
	payload[0] = 1;
	v.setUint32( 2, 7, true );
	v.setUint32( 6, caster, true );
	v.setUint32( 10, token, true );
	v.setUint32( 14, victim, true );
	payload.set( [ 1, 1, 1 ], 18 );
	v.setUint32( 21, victim, true );
	v.setUint32( 26, damage << 8, true );
	return { opcode: 0xb245, payload };
}

test("Stay in center approaches a distant in-radius monster, completes combat, then returns before selecting another", () => {
	const { g, local, mob, sent } = huntWorld( 2, true, true );
	g.step( 10, local );
	assert.equal( g.skillTarget(), mob.gid, "an in-radius monster need not already be in weapon range" );
	g.step( 110, local );
	const outbound = sent.find( frame => frame.opcode === MOVE );
	assert.ok( outbound );
	assert.equal( new DataView( outbound.payload.buffer ).getInt16( 8, true ), mob.x );
	const near = { ...local, x: mob.x - 3 };
	g.seed( near );
	sent.length = 0;
	g.step( 1500, near );
	assert.deepEqual( sent.map( row => row.opcode ), [ ACTION ], "take the fight before returning" );
	mob.appearanceState = [ 2, 0, 0 ];
	sent.length = 0;
	g.step( 1600, near );
	assert.deepEqual( sent.map( row => row.opcode ), [ MOVE ], "return before selecting another monster" );
	assert.equal( new DataView( sent[0].payload.buffer ).getInt16( 8, true ), local.x );
	g.dispose();
});

test("In place ignores unprovoked monsters, zero damage and damage to other creatures", () => {
	const { g, mob, other, local, sent } = huntWorld( 0, false, false );
	g.step( 10, local );
	g.receive( monsterHit( mob.gid, local.gid, 10, 0 ), 11 );
	g.receive( monsterHit( mob.gid, other.gid, 11, 20 ), 12 );
	g.step( 20, local );
	assert.deepEqual( sent.map( row => row.opcode ), [] );
	g.dispose();
});

test("crossing the hunt boundary drains both queued actions before walking back to the start pose", () => {
	const { g, local, sent } = huntWorld( 1, false, false );
	g.step( 10, local );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 2 ) }, 20 );
	const outside = { ...local, x: local.x + 325 };
	g.correct( outside, 30 );
	sent.length = 0;
	g.step( 40, outside );
	g.step( 41, outside );
	assert.deepEqual( sent.filter( row => row.opcode === ACTION ).map( row => [ ...row.payload ] ), [ [ 2 ] ] );
	assert.ok( sent.every( row => row.opcode !== MOVE && row.opcode !== SELECT ) );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 1 ) }, 50 );
	g.step( 60, outside );
	assert.deepEqual( sent.filter( row => row.opcode === ACTION ).map( row => [ ...row.payload ] ), [ [ 2 ], [ 2 ] ] );
	assert.ok( sent.every( row => row.opcode !== MOVE && row.opcode !== SELECT ) );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, 70 );
	g.step( 80, outside );
	const walk = sent.find( row => row.opcode === MOVE );
	assert.ok( walk );
	assert.equal( new DataView( walk.payload.buffer ).getInt16( 8, true ), local.x );
	g.dispose();
});

test("In place retaliates only against the damaging monster, without chasing or switching to a bystander", () => {
	const { g, mob, local, sent } = huntWorld( 0, true, false );
	g.receive( monsterHit( mob.gid, local.gid, 10, 20 ), 11 );
	g.step( 20, local );
	assert.equal( g.skillTarget(), mob.gid, "use actual attacker, not closest monster" );
	g.step( 30, local );
	assert.deepEqual( sent.map( row => row.opcode ), [ SELECT, ACTION ] );
	mob.x = local.x + 60;
	sent.length = 0;
	g.step( 3500, local );
	assert.equal( sent.some( row => row.opcode === MOVE ), false );
	mob.appearanceState = [ 2, 0, 0 ];
	g.step( 3600, local );
	assert.equal( sent.some( row => row.opcode === SELECT ), false, "do not switch to the bystander" );
	g.dispose();
});
