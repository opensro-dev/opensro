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
const { HUNT_BYTE_PICKUP, HUNT_BYTE_RANGE } = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );
const MOVE = 9, MOVE_RECEIPT = 10, SELECT = 0x745a, ACTION = 0x72cd;
const FIXTURE_SKILL = 700;

// Retail itemdata / skilldata identities, kinds and ranges, also exercised by weaponrange_test.go.
const RANGED_BASICS = [
	{ name: "SKILL_CH_BOW_BASE_01", id: 70, group: 217, weapon: 215, kind: 6, itemRange: 180 },
	{
		name: "SKILL_EU_CROSSBOW_BASE_01",
		id: 7909,
		group: 454,
		weapon: 10883,
		kind: 12,
		itemRange: 180,
		rangeBonus: true
	},
	{ name: "SKILL_EU_HARP_BASE_01", id: 9606, group: 589, weapon: 10991, kind: 14, itemRange: 6, range: 150 },
	{ name: "SKILL_EU_WAND_CLERIC_BASE_01", id: 9970, group: 632, weapon: 11027, kind: 15, itemRange: 6, range: 150 },
	{ name: "SKILL_EU_STAFF_BASE_01", id: 8454, group: 503, weapon: 10955, kind: 11, itemRange: 6, range: 150 },
	{ name: "SKILL_EU_WAND_WARLOCK_BASE_01", id: 9069, group: 544, weapon: 10919, kind: 10, itemRange: 6, range: 150 }
];

/*
================
huntWorld
================
*/
/**
 * @param {number} range
 * @param {boolean} stay
 * @param {boolean} distant
 * @param {{
 *   blockedTiles?: number[][],
 *   drops?: import("../../src/engine/contracts/world").EntityState[],
 *   skill?: { name: string, range: number, basicAttack?: boolean },
 *   basic?: typeof RANGED_BASICS[number],
 *   targetOffset?: [number, number],
 *   seam?: boolean,
 * }} [options]
 */
function huntWorld( range, stay, distant, options = {} ) {
	const { blockedTiles = [], drops = [], skill, basic, targetOffset = [ distant ? 120 : 4, 0 ], seam } = options;
	const local = {
		gid: 1,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "hunter",
		regionId: 257,
		x: seam ? 1880 : 300,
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
		regionId: seam ? 258 : local.regionId,
		x: seam ? 200 : local.x + targetOffset[0],
		z: local.z + targetOffset[1],
		rarity: basic ? 4 : 0
	};
	const other = { ...mob, gid: 3, x: distant ? 450 : 302 };
	const monsters = [ mob, other ];
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const g = createGameplay(
		frame => sent.push( frame ),
		() => {},
		() => {},
		gid =>
			gid === local.gid ? local : monsters.find( row => row.gid === gid ) ?? drops.find( row => row.gid === gid ),
		() => {},
		() => monsters,
		() => drops
	);
	const skillId = basic?.id ?? FIXTURE_SKILL;
	const itemBody = Buffer.alloc( 18 );
	itemBody.writeUInt32LE( basic?.weapon ?? 0, 0 );
	itemBody.writeUInt32LE( 30, 13 );
	g.bootstrap( {
		simulationProtocolVersion: 1,
		character: { hp: 100, maxHp: 100, skills: skill || basic ? [ skillId ] : [] },
		refObjSnapshot: [
			{ refObjId: local.refObjId, kind: "player", tidWord: 0, bodyRadius: 4 },
			{
				refObjId: mob.refObjId,
				kind: "monster",
				tidWord: 0,
				nameStrId: "SN_MOB_TEST",
				name: "mob",
				bodyRadius: 4
			}
		],
		refItemSnapshot: basic ?
			[ {
				refObjId: basic.weapon,
				typeFlags: 0x32c | (basic.kind << 11),
				name: basic.name,
				nativeFields: { actionRange23c: basic.itemRange }
			} ] :
			[],
		equipItems: basic ? [ { slot: 6, refObjId: basic.weapon, body: [ ...itemBody ] } ] : [],
		refSkillSnapshot: skill || basic ?
			[ {
				id: skillId,
				group: basic?.group ?? skillId,
				level: 1,
				status: false,
				effectRider: false,
				ui: {
					...(basic ?
						{
							name: basic.name,
							range: basic.range,
							rangeBonus: basic.rangeBonus,
							basicAttack: true
						} :
						skill),
					trainable: !basic,
					spCost: basic ? 0 : 1,
					targetRequired: true,
					cooldownMs: 0,
					masteries: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
					prerequisites: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
					admit: { weaponKinds: [ basic?.kind ?? 255, 255 ] }
				}
			} ] :
			[]
	} );
	g.worldReady();
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true, macroStayInCenter: stay } ) ) );
	const nav = product();
	nav.objects = [];
	if ( seam ) nav.navmesh.regions.push( { ...nav.navmesh.regions[0], dx: 1 } );
	const tiles = Buffer.from( nav.navmesh.regions[0].blockedTiles, "base64" );
	for ( const [x, z] of blockedTiles ) tiles[z * nav.navmesh.tilesPerAxis + x] = 1;
	nav.navmesh.regions[0].blockedTiles = tiles.toString( "base64" );
	g.command( { kind: "navigation", regionId: local.regionId, bundle: nav }, 0, undefined, local );
	const hunt = defaultHuntBlock();
	hunt[HUNT_BYTE_RANGE] = range;
	hunt[HUNT_BYTE_PICKUP] = drops.length ? 1 : 0;
	const attack = skill && !skill.basicAttack ? [ { slot: 0, skill: FIXTURE_SKILL } ] : [];
	g.receive( macroReplay( { huntOn: 1, skillOn: 1, hunt, buff: [], attack } ), 0 );
	return { g, local, mob, other, sent };
}

for ( const basic of RANGED_BASICS ) {
	test(`${basic.name} walks to basic attack reach with no configured Auto-Skills`, () => {
		const { g, local, mob, other, sent } = huntWorld( 1, false, true, { basic, targetOffset: [ 221, 80 ] } );
		other.appearanceState = [ 2, 0, 0 ];
		g.step( 10, local );
		g.step( 110, local );
		assert.deepEqual( sent.map( row => row.opcode ), [ SELECT, MOVE ] );
		const walk = sent.find( frame => frame.opcode === MOVE );
		assert.ok( walk );
		const view = new DataView( walk.payload.buffer );
		const stop = { ...local, x: view.getInt16( 8, true ), z: view.getInt16( 12, true ) };
		const separation = Math.hypot( stop.x - mob.x, stop.z - mob.z );
		const admission = (basic.range ?? basic.itemRange) + 4 + 3 * 4;
		assert.ok( separation > admission - 4 && separation <= admission, `stop ${separation}, reach ${admission}` );
		g.receive( {
			opcode: MOVE_RECEIPT,
			payload: new TextEncoder().encode( JSON.stringify( {
				v: 1,
				id: view.getUint32( 1, true ),
				gid: local.gid,
				accepted: true,
				serverTimeMs: 120,
				world: {
					spawn: { ...stop, angle: local.heading },
					moveSegment: { from: { ...local, angle: local.heading }, startedAtMs: 120, arrivesAtMs: 800 }
				}
			} ) )
		}, 140 );
		sent.length = 0;
		g.step( 1500, stop );
		assert.deepEqual( sent.map( row => [ row.opcode, row.payload[1] ] ), [ [ ACTION, 1 ] ] );
		g.dispose();
	});
}

test("a ranged basic can walk a one-unit leg from just outside reach", () => {
	const basic = RANGED_BASICS[0];
	const { g, local, other, sent } = huntWorld( 1, false, true, { basic, targetOffset: [ 196.2, 0 ] } );
	other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	g.step( 110, local );
	const walk = sent.find( frame => frame.opcode === MOVE );
	assert.ok( walk );
	assert.equal( new DataView( walk.payload.buffer ).getInt16( 8, true ), local.x + 1 );
	g.dispose();
});

test("Myopia withholds an unproven ranged basic until the server clears it", () => {
	const basic = RANGED_BASICS[0];
	const { g, local, other, sent } = huntWorld( 1, false, true, { basic } );
	other.appearanceState = [ 2, 0, 0 ];
	// 0x36c7 publishes the bit, duration and grade, not the server's reach cut.
	g.receive( { opcode: 0x36c7, payload: Uint8Array.of( 0, 4, 0, 0, 100, 0, 0, 0, 1 ) }, 5 );
	g.step( 10, local );
	g.step( 110, local );
	assert.deepEqual( sent.map( row => row.opcode ), [ SELECT ] );
	g.receive( { opcode: 0x36c7, payload: new Uint8Array( 4 ) }, 120 );
	g.step( 1500, local );
	assert.deepEqual( sent.map( row => row.opcode ), [ SELECT, ACTION ] );
	g.dispose();
});

test("a ranged standoff across an outdoor seam uses the destination sector's wire coordinates", () => {
	const basic = RANGED_BASICS[0];
	const { g, local, other, sent } = huntWorld( 1, false, true, { basic, seam: true } );
	other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	g.step( 110, local );
	const walk = sent.find( frame => frame.opcode === MOVE );
	assert.ok( walk );
	const view = new DataView( walk.payload.buffer );
	assert.deepEqual( [ view.getUint16( 6, true ), view.getInt16( 8, true ) ], [ 258, 5 ] );
	g.dispose();
});

for (
	const [name, options] of /** @type {const} */ ([
		[ "wall between hunter and stop", { targetOffset: [ 240, 0 ], blockedTiles: [ [ 16, 15 ] ] } ],
		[ "monster outside hunting radius", { targetOffset: [ 301, 0 ], blockedTiles: [] } ]
	])
) {
	test(`ranged fallback rejects a ${name}`, () => {
		const basic = RANGED_BASICS[0];
		const { g, local, mob, other, sent } = huntWorld( 1, true, true, {
			basic,
			targetOffset: [ ...options.targetOffset ],
			blockedTiles: options.blockedTiles.map( tile => [ ...tile ] )
		} );
		other.appearanceState = [ 2, 0, 0 ];
		g.step( 10, local );
		g.step( 110, local );
		assert.notEqual( g.skillTarget(), mob.gid );
		assert.deepEqual( sent.map( row => row.opcode ), [] );
		g.dispose();
	});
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

test("return home can take a first leg away from home to exit a U-shaped obstacle", () => {
	const tiles = [ [ 17, 14 ], [ 17, 15 ], [ 17, 16 ] ];
	for ( let x = 17; x <= 20; x++ ) tiles.push( [ x, 13 ], [ x, 17 ] );
	const { g, local, mob, other, sent } = huntWorld( 1, true, false, { blockedTiles: tiles } );
	mob.appearanceState = other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	let at = { ...local, x: 380 };
	g.seed( at );
	for ( let leg = 0; leg < 5 && (at.x !== local.x || at.z !== local.z); leg++ ) {
		sent.length = 0;
		g.step( 1000 * (leg + 1), at );
		const walk = sent.find( frame => frame.opcode === MOVE );
		assert.ok( walk, "the return stays active and finds a collision-free step" );
		const v = new DataView( walk.payload.buffer );
		at = { ...at, x: v.getInt16( 8, true ), z: v.getInt16( 12, true ) };
		if ( leg === 0 ) assert.ok( Math.hypot( at.x - local.x, at.z - local.z ) > 80 );
		g.seed( at );
	}
	assert.deepEqual( [ at.x, at.z ], [ local.x, local.z ] );
	g.dispose();
});

test("blocked loot does not preempt selection of a reachable monster", () => {
	const drop = {
		gid: 4,
		refObjId: 1,
		kind: /** @type {const} */ ("ground-item"),
		name: "loot",
		regionId: 257,
		x: 365,
		y: 0,
		z: 310,
		heading: 0,
		groundItem: { typeFlags: 0, goldAmount: 1, tint: 0 }
	};
	const { g, local, other, sent } = huntWorld( 1, false, false, {
		blockedTiles: [ [ 17, 15 ] ],
		drops: [ drop ]
	} );
	g.step( 10, local );
	assert.deepEqual( sent.map( row => row.opcode ), [ SELECT ] );
	assert.equal( g.skillTarget(), other.gid );
	g.dispose();
});

test("In place does not send an attack outside the learned basic row's authored range", () => {
	const { g, mob, local, sent } = huntWorld( 0, false, false, {
		skill: { name: "SKILL_BASIC_TEST", range: 2, basicAttack: true }
	} );
	g.receive( monsterHit( mob.gid, local.gid, 10, 20 ), 11 );
	g.step( 20, local );
	g.step( 30, local );
	assert.deepEqual( sent.map( row => row.opcode ), [] );
	g.dispose();
});

test("In place falls back to a basic attack instead of pressing a configured splash", () => {
	const { g, mob, local, sent } = huntWorld( 0, false, false, {
		skill: { name: "SKILL_EU_WARLOCK_DOTA_DISEASE_B_01", range: 40 }
	} );
	g.receive( monsterHit( mob.gid, local.gid, 10, 20 ), 11 );
	g.step( 20, local );
	g.step( 30, local );
	assert.deepEqual( sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] ), [ 1 ] );
	g.dispose();
});

test("In place withholds basic attacks while a known chaining imbue is active", () => {
	const { g, mob, local, sent } = huntWorld( 0, false, false, {
		skill: { name: "SKILL_CH_LIGHTNING_GIGONGTA_A_01", range: 40 }
	} );
	const payload = new Uint8Array( 12 ), v = new DataView( payload.buffer );
	v.setUint32( 0, local.gid, true );
	v.setUint32( 4, FIXTURE_SKILL, true );
	v.setUint32( 8, 77, true );
	g.receive( { opcode: 0xb419, payload }, 5 );
	g.receive( monsterHit( mob.gid, local.gid, 10, 20 ), 11 );
	g.step( 20, local );
	g.step( 30, local );
	assert.ok( sent.every( row => row.opcode !== ACTION ) );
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
