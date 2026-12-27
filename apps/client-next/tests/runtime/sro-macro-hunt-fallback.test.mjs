/*
===========================================================================

sro-macro-hunt-fallback.test.mjs - the basic-attack fallback and its coating wait

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { product } from "../helpers/navigation-fixture.mjs";
import {
	attachCoating,
	castAt,
	finishCoatingCast,
	publishCoatingEffect,
	releaseHit
} from "../helpers/sro-macro-combat-frames.mjs";
import { macroAnswer, macroReplay } from "../helpers/sro-macro-frames.mjs";

const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { defaultHuntBlock } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { HUNT_BYTE_PICKUP, HUNT_BYTE_RANGE } = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );
const MOVE = 9, MOVE_RECEIPT = 10, SELECT = 0x745a, ACTION = 0x72cd, BERSERK = 0x7341;
const FIXTURE_SKILL = 700;
// The basic attack the server runs; no fixture row describes it.
const UNKNOWN_BASIC = 7;
const ACTION_STATE = 0xb2cd;
const RETURN_SCROLL = {
	refObjId: 61,
	typeFlags: 0x09ec,
	name: "Return Scroll",
	nativeFields: { itemParam1_29c: 30000 }
};
const ARROWS = { refObjId: 62, typeFlags: 0x0a6c, name: "Arrows" };
const BOLTS = { refObjId: 63, typeFlags: 0x126c, name: "Bolts" };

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
 *   skill?: { name: string, range: number, basicAttack?: boolean, cooldownMs?: number },
 *   basic?: typeof RANGED_BASICS[number],
 *   targetOffset?: [number, number],
 *   seam?: boolean,
 *   preferences?: Record<string, unknown>,
 *   gauge?: number,
 *   huntOn?: boolean,
 *   skillOn?: boolean,
 *   coating?: { id: number, name: string, weapon?: number },
 *   shield?: { refObjId: number, kind: number, name: string },
 *   noSkills?: boolean,
 *   mp?: number,
 *   stacks?: readonly [slot: number, ref: typeof RETURN_SCROLL | typeof ARROWS | typeof BOLTS, count: number][],
 * }} [options]
 */
function huntWorld( range, stay, distant, options = {} ) {
	const {
		blockedTiles = [],
		drops = [],
		skill,
		basic,
		coating,
		shield,
		noSkills = false,
		targetOffset = [ distant ? 120 : 4, 0 ],
		seam
	} = options;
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
	const equipBody = ( refObjId ) => {
		const body = Buffer.from( itemBody );
		body.writeUInt32LE( refObjId, 0 );
		return [ ...body ];
	};
	const stacks = options.stacks ?? [];
	const stackRefs = [ ...new Set( stacks.map( ( [, ref] ) => ref ) ) ];
	g.bootstrap( {
		simulationProtocolVersion: 1,
		character: {
			hp: 100,
			maxHp: 100,
			mp: options.mp ?? 100,
			maxMp: 100,
			skills: noSkills ? [] : [ ...(skill || basic ? [ skillId ] : []), ...(coating ? [ coating.id ] : []) ],
			berserkPoints: options.gauge
		},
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
		refItemSnapshot: [
			...stackRefs,
			...(shield ?
				[ { refObjId: shield.refObjId, typeFlags: 0x32c | (shield.kind << 11), name: shield.name } ] :
				[]),
			...(basic ?
				[ {
					refObjId: basic.weapon,
					typeFlags: 0x32c | (basic.kind << 11),
					name: basic.name,
					nativeFields: { actionRange23c: basic.itemRange }
				} ] :
				[])
		],
		equipItems: [
			...(basic ? [ { slot: 6, refObjId: basic.weapon, body: equipBody( basic.weapon ) } ] : []),
			...(shield ? [ { slot: 7, refObjId: shield.refObjId, body: equipBody( shield.refObjId ) } ] : []),
			...stacks.map( ( [slot, ref, count] ) => ({
				slot,
				refObjId: ref.refObjId,
				body: [ ref.refObjId, 0, 0, 0, count, 0 ]
			}) )
		],
		refSkillSnapshot: [
			...(skill || basic ?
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
						cooldownMs: skill?.cooldownMs ?? 0,
						masteries: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
						prerequisites: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
						admit: { weaponKinds: [ basic?.kind ?? 255, 255 ] }
					}
				} ] :
				[]),
			...(coating ?
				[ {
					id: coating.id,
					group: coating.id,
					level: 1,
					status: false,
					effectRider: false,
					ui: {
						name: coating.name,
						trainable: true,
						targetRequired: false,
						haltsWalk: false,
						spCost: 1,
						mp: 20,
						cooldownMs: 10000,
						masteries: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
						prerequisites: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
						admit: {
							weaponKinds: [ 255, 255 ],
							...(coating.weapon === 12 ? { reqi: { all: false, pairs: [ [ 6, 12 ], [ 6, 13 ] ] } } : {})
						}
					}
				} ] :
				[])
		]
	} );
	g.worldReady();
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( {
		sroMacro: true,
		macroStayInCenter: stay,
		...options.preferences
	} ) ) );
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
	const buff = coating ? [ { slot: 0, skill: coating.id } ] : [];
	g.receive(
		macroReplay( {
			huntOn: options.huntOn === false ? 0 : 1,
			skillOn: options.skillOn === false ? 0 : 1,
			hunt,
			buff,
			attack
		} ),
		0
	);
	return { g, local, mob, other, sent };
}

for (
	const options of [
		{ skillOn: true },
		{ skillOn: false, preferences: { macroEmptyAttackSwing: true } }
	]
) {
	test(`empty Attack uses normal hits: ${JSON.stringify( options )}`, () => {
		const { g, local, sent } = huntWorld( 1, false, false, { ...options, noSkills: true } );
		g.step( 10, local );
		g.step( 110, local );
		g.step( 210, local );
		assert.deepEqual( sent.map( row => row.opcode ), [ SELECT, ACTION ] );
		assert.equal( sent[1].payload[1], 1 );
		g.dispose();
	});
}
for (
	const options of [
		{ huntOn: false },
		{ skillOn: false, skill: { name: "SKILL_CH_SWORD_SMASH_A_01", range: 24 } },
		// Native: with the custom row off, Auto-Skills off means no attacks.
		{ skillOn: false, noSkills: true }
	]
) {
	test(`no unintended swing: ${JSON.stringify( options )}`, () => {
		const { g, local, sent } = huntWorld( 1, false, false, options );
		g.step( 10, local );
		g.step( 110, local );
		assert.ok( !sent.some( row => row.opcode === ACTION ) );
		g.dispose();
	});
}

// BR-261213-2023-0C86: a walking monster outran the stepwise melee
// approach and was followed without a swing. Inside the hunt circle a
// moving target gets the attack command and the server's pursuit, as a
// native basic attack does; a standing one is still walked up to.
for ( const moving of [ true, false ] ) {
	test(`a melee hunt ${moving ? "attacks" : "walks up to"} a ${moving ? "walking" : "standing"} target`, () => {
		const { g, local, mob, sent } = huntWorld( 1, false, true, { noSkills: true, targetOffset: [ 40, 0 ] } );
		Object.assign( mob, { moving } );
		g.step( 10, local );
		g.step( 110, local );
		g.step( 210, local );
		assert.equal( sent[0].opcode, SELECT );
		assert.equal( sent[1].opcode, moving ? ACTION : MOVE );
		g.dispose();
	});
}
test("a walking target outside the hunt circle is not chased by the server", () => {
	const { g, local, mob, sent } = huntWorld( 1, false, true, { noSkills: true, targetOffset: [ 40, 0 ] } );
	g.step( 10, local );
	Object.assign( mob, { x: local.x + 400, moving: true } );
	g.step( 110, local );
	g.step( 210, local );
	assert.ok( !sent.some( row => row.opcode === ACTION ) );
	g.dispose();
});

// BR-261227-0635-9E77: a bow outreaches its skills. A target knocked back past
// their range but still inside the bow's kept the server's basic attack alive,
// which refuses the hunt's own walk, so no skill was pressed again until the
// player walked by hand. The press goes behind the running attack instead, and
// the server's pursuit closes the gap.
for (
	const { name, attacked, before, distance = 40, pressed } of [
		{
			name: "presses a skill at the target its basic attack already fights",
			attacked: 2,
			pressed: [ FIXTURE_SKILL ]
		},
		{ name: "does not chase a far target while it still fights another", attacked: 3, pressed: [] },
		{ name: "forgets an older shot once it fights another", attacked: 3, before: 2, pressed: [] },
		{ name: "presses after an older shot at another", attacked: 2, before: 3, pressed: [ FIXTURE_SKILL ] },
		{ name: "lets a target knocked out of its circle go", attacked: 2, distance: 400, pressed: [] }
	]
) {
	test(`the hunt ${name}`, () => {
		const { g, local, mob, other, sent } = huntWorld( 1, false, true, {
			skill: { name: "SKILL_CH_BOW_CALL_A_01", range: 24 },
			targetOffset: [ 4, 0 ]
		} );
		other.appearanceState = [ 2, 0, 0 ];
		g.receive( { opcode: ACTION_STATE, payload: Uint8Array.of( 1, 1 ) }, 1 );
		if ( before ) {
			g.receive( castAt( local.gid, before, 8, UNKNOWN_BASIC ), 2 );
			g.receive( releaseHit( local.gid, before, 8 ), 2 );
		}
		g.receive( castAt( local.gid, attacked, 9, UNKNOWN_BASIC ), 3 );
		g.command( { kind: "select", gid: mob.gid }, 5, mob, local );
		mob.x = local.x + distance;
		for ( const at of [ 10, 110, 1010, 2010 ] ) g.step( at, local );
		assert.deepEqual( macroSkillPresses( sent ), pressed );
		assert.ok( !sent.some( row => row.opcode === MOVE ), "the server walks, not the client" );
		g.dispose();
	});
}

test("a starter warrior swings at a walking monster inside body reach instead of chasing its centre", () => {
	const basic = { name: "SKILL_EU_TSWORD_BASE_01", id: 7128, group: 407, weapon: 10731, kind: 8, itemRange: 18 };
	const { g, local, mob, other, sent } = huntWorld( 1, false, true, { basic, targetOffset: [ 18, 5 ] } );
	other.appearanceState = [ 2, 0, 0 ];
	Object.assign( mob, { rarity: 0, moving: true } );
	g.step( 10, local );
	g.step( 110, local );
	assert.deepEqual( sent.map( row => row.opcode ), [ SELECT, ACTION ] );
	assert.equal( sent[1].payload[1], 1 );
	g.dispose();
});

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

/*
The player removed every skill from the character, so the client holds no
basic-attack binding; the equipped rod still is a ranged caster weapon and
the catalogue carries its basic row. The fallback must swing all the same.
*/
test("a rod and shield still basic-attack when the character has no skills bound", () => {
	const basic = RANGED_BASICS[3];
	const { g, local, sent } = huntWorld( 1, false, false, {
		basic,
		noSkills: true,
		shield: { refObjId: 11200, kind: 1, name: "EU_CLERIC_SHIELD_01" },
		targetOffset: [ 4, 0 ]
	} );
	g.step( 10, local );
	g.step( 110, local );
	assert.deepEqual(
		sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] ),
		[ 1 ],
		"the swing goes out without a bound basic-attack row"
	);
	g.dispose();
});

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

const FIRE_COATING = { id: 124, name: "SKILL_CH_FIRE_GIGONGTA_A_01" };

/*
================
macroSkillPresses
================
*/
/** @param {{opcode: number, payload: Uint8Array}[]} sent */
function macroSkillPresses( sent ) {
	return sent.filter( ( { opcode, payload } ) => opcode === ACTION && payload[1] === 4 )
		.map( ( { payload } ) => new DataView( payload.buffer, payload.byteOffset ).getUint32( 2, true ) );
}

/*
The player removed every skill from the character, so the client holds no
basic-attack binding; the equipped rod still is a ranged caster weapon and
the catalogue carries its basic row. The fallback must swing all the same.
*/
test("a rod and shield still basic-attack when the character has no skills bound", () => {
	const basic = RANGED_BASICS[3];
	const { g, local, sent } = huntWorld( 1, false, false, {
		basic,
		noSkills: true,
		shield: { refObjId: 11200, kind: 1, name: "EU_CLERIC_SHIELD_01" },
		targetOffset: [ 4, 0 ]
	} );
	g.step( 10, local );
	g.step( 110, local );
	assert.deepEqual(
		sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] ),
		[ 1 ],
		"the swing goes out without a bound basic-attack row"
	);
	g.dispose();
});

test("an unanswered imbue costs one attack, then never delays another on that target", () => {
	const basic = RANGED_BASICS[0];
	const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
		basic,
		coating: FIRE_COATING,
		stacks: [ [ 7, ARROWS, 25 ] ]
	} );
	other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	g.step( 110, local );
	const actions = () => sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] );
	const presses = () => macroSkillPresses( sent ).filter( skill => skill === FIRE_COATING.id ).length;
	assert.deepEqual( actions(), [ 4 ], "the coating is the first request" );
	// The server never opens or applies it. A short, coating-specific wait ends
	// and the swing goes out; every later swing follows without another try.
	g.step( 750, local );
	assert.deepEqual( actions(), [ 4, 1 ], "one short wait, then the attack" );
	assert.equal( presses(), 1 );
	g.step( 4000, local );
	assert.equal( actions().filter( value => value === 1 ).length, 2, "the next swing is not held" );
	assert.equal( presses(), 1, "the unanswered coating is parked for this target" );
	g.step( 7000, local );
	g.step( 10000, local );
	assert.equal( actions().filter( value => value === 1 ).length >= 3, true, "swings keep coming" );
	assert.equal( presses(), 1 );
	g.dispose();
});

test("a target switch keeps the in-flight imbue but never parks a new target for an old timeout", () => {
	for ( const attached of [ false, true ] ) {
		const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
			basic: RANGED_BASICS[0],
			coating: FIRE_COATING,
			stacks: [ [ 7, ARROWS, 25 ] ]
		} );
		const actions = () => sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] );
		other.appearanceState = [ 2, 0, 0 ];
		g.step( 10, local );
		g.step( 110, local );
		mob.appearanceState = [ 2, 0, 0 ];
		other.appearanceState = [ 1, 0, 0 ];
		g.step( 220, local );
		g.step( 340, local );
		assert.deepEqual( actions(), [ 4 ], "do not duplicate a pending self buff" );
		if ( attached ) {
			g.receive( castAt( local.gid, local.gid, 61, FIRE_COATING.id ), 410 );
			finishCoatingCast( g, local.gid, 61, 420 );
			publishCoatingEffect( g, local.gid, FIRE_COATING.id, 61, 530 );
		}
		g.step( 750, local );
		assert.deepEqual( actions(), attached ? [ 4, 1 ] : [ 4, 4 ] );
		g.dispose();
	}
});

test("an admitted imbue holds the first swing past the no-answer deadline", () => {
	const { g, local, other, sent } = huntWorld( 1, false, false, {
		basic: RANGED_BASICS[0],
		coating: FIRE_COATING,
		stacks: [ [ 7, ARROWS, 25 ] ]
	} );
	other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	g.step( 110, local );
	const actions = () => sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] );
	assert.deepEqual( actions(), [ 4 ] );
	g.receive( castAt( local.gid, local.gid, 61, FIRE_COATING.id ), 610 );
	finishCoatingCast( g, local.gid, 61, 620 );
	g.step( 750, local );
	assert.deepEqual( actions(), [ 4 ], "admission extends the wait but cannot release the first swing" );
	publishCoatingEffect( g, local.gid, FIRE_COATING.id, 61, 1010 );
	g.step( 1011, local );
	assert.deepEqual( actions(), [ 4, 1 ], "only the attachment releases the swing" );
	g.step( 4011, local );
	assert.deepEqual( actions(), [ 4, 1, 1 ], "an attached coating is not recast on a later swing" );
	g.receive( { opcode: 0xb6a0, payload: Uint8Array.of( 1, 62, 0, 0, 0 ) }, 10200 );
	g.step( 12000, local );
	assert.deepEqual( actions(), [ 4, 1, 1, 4 ], "expiry re-arms the coating on the same monster" );
	g.dispose();
});

test("an imbue that attaches and expires between hunt ticks can be recast at the same target", () => {
	const { g, local, other, sent } = huntWorld( 1, false, false, {
		basic: RANGED_BASICS[0],
		coating: FIRE_COATING,
		stacks: [ [ 7, ARROWS, 25 ] ]
	} );
	other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	g.step( 110, local );
	g.receive( castAt( local.gid, local.gid, 61, FIRE_COATING.id ), 150 );
	attachCoating( g, local.gid, FIRE_COATING.id, 61, 200 );
	g.receive( { opcode: 0xb6a0, payload: Uint8Array.of( 1, 62, 0, 0, 0 ) }, 10200 );
	g.step( 10201, local );
	assert.deepEqual( macroSkillPresses( sent ), [ FIRE_COATING.id, FIRE_COATING.id ] );
	assert.deepEqual( sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] ), [ 4, 4 ] );
	g.dispose();
});

test("an admitted imbue without an attachment still has a bounded wait", () => {
	const { g, local, other, sent } = huntWorld( 1, false, false, {
		basic: RANGED_BASICS[0],
		coating: FIRE_COATING,
		stacks: [ [ 7, ARROWS, 25 ] ]
	} );
	other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	g.step( 110, local );
	const actions = () => sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] );
	g.receive( castAt( local.gid, local.gid, 61, FIRE_COATING.id ), 610 );
	finishCoatingCast( g, local.gid, 61, 620 );
	g.step( 8609, local );
	assert.deepEqual( actions(), [ 4 ] );
	g.step( 8610, local );
	assert.deepEqual( actions(), [ 4, 1 ], "the attachment wait ends even if the effect never arrives" );
	g.step( 12000, local );
	assert.deepEqual( actions(), [ 4, 1, 1 ], "the same target is not delayed again" );
	g.dispose();
});
