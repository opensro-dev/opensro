/*
===========================================================================

sro-macro-hunt-modes.test.mjs - the home and self-defense hunt modes

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { product } from "../helpers/navigation-fixture.mjs";
import { attachCoating, castAt, monsterHit, releaseHit } from "../helpers/sro-macro-combat-frames.mjs";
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
 *   coating?: { id: number, name: string, weapon?: number },
 *   shield?: { refObjId: number, kind: number, name: string },
 *   noSkills?: boolean,
 *   mp?: number,
 *   stacks?: readonly [slot: number, ref: typeof RETURN_SCROLL | typeof ARROWS | typeof BOLTS, count: number][],
 * }} [options]
 */
function huntWorld( range, stay, distant, options = {} ) {
	const { blockedTiles = [], drops = [], skill, basic, coating, shield, noSkills = false, targetOffset = [ distant ? 120 : 4, 0 ], seam } =
		options;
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
			...(shield ? [ { refObjId: shield.refObjId, typeFlags: 0x32c | (shield.kind << 11), name: shield.name } ] : []),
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
	g.receive( macroReplay( { huntOn: options.huntOn === false ? 0 : 1, skillOn: 1, hunt, buff, attack } ), 0 );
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

test("attack-only imbue leaves manual selection and attacks alone", () => {
	const { g, local, mob, sent } = huntWorld( 1, false, false, {
		huntOn: false,
		coating: FIRE_COATING
	} );
	g.step( 10, local );
	assert.deepEqual( macroSkillPresses( sent ), [], "idle" );
	g.command( { kind: "select", gid: mob.gid }, 11, mob, local );
	g.step( 2000, local );
	assert.deepEqual( macroSkillPresses( sent ), [], "selection is not a strike" );
	g.receive( castAt( local.gid, mob.gid, 1, 7 ), 2001 );
	g.step( 2002, local );
	assert.deepEqual( macroSkillPresses( sent ), [], "a manual cast is not an automatic attack" );
	g.receive( releaseHit( local.gid, mob.gid, 1 ), 2003 );
	g.step( 2004, local );
	assert.deepEqual( macroSkillPresses( sent ), [], "a manual hit does not trigger a late imbue" );
	g.command( { kind: "skill", skillId: FIRE_COATING.id }, 2005, undefined, local );
	assert.deepEqual( macroSkillPresses( sent ), [ FIRE_COATING.id ], "a manual imbue still works" );
	g.dispose();
});

const COATINGS = [
	FIRE_COATING,
	{ id: 107, name: "SKILL_CH_LIGHTNING_GIGONGTA_A_01" },
	{ id: 90, name: "SKILL_CH_COLD_GIGONGTA_A_01" },
	{ id: 7957, name: "SKILL_EU_ROG_POISONA_BLADE_A_01", weapon: 12 },
	{ id: 7963, name: "SKILL_EU_ROG_POISONA_BLADE_B_01", weapon: 12 }
];

for ( const coating of COATINGS ) {
	test(`${coating.name}: a basic swing waits for the server to apply its imbue`, () => {
		const basic = RANGED_BASICS[coating.weapon === 12 ? 1 : 0];
		const ammo = coating.weapon === 12 ? BOLTS : ARROWS;
		const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
			basic,
			coating,
			stacks: [ [ 7, ammo, 25 ] ]
		} );
		other.appearanceState = [ 2, 0, 0 ];
		g.step( 10, local );
		g.step( 110, local );
		const actions = () => sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] );
		assert.deepEqual( actions(), [ 4 ], "the only request at initiation is the coating" );
		g.step( 150, local );
		assert.deepEqual( actions(), [ 4 ], "waiting for the effect does not duplicate the request" );
		g.receive( castAt( local.gid, local.gid, 61, coating.id ), 200 );
		attachCoating( g, local.gid, coating.id, 61, 200 );
		g.step( 201, local );
		assert.deepEqual( actions(), [ 4, 1 ], "the first swing follows confirmed attachment" );
		assert.deepEqual( macroSkillPresses( sent ), [ coating.id ] );
		g.dispose();
	});
}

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

test("a Macro action skill starts after its imbue, not before the first hit", () => {
	const { g, local, mob, sent } = huntWorld( 1, false, false, {
		huntOn: false,
		skill: { name: "SKILL_CH_SWORD_SMASH_A_01", range: 24 },
		coating: FIRE_COATING
	} );
	g.command( { kind: "select", gid: mob.gid }, 10, mob, local );
	g.step( 11, local );
	assert.deepEqual( macroSkillPresses( sent ), [ FIRE_COATING.id ] );
	g.receive( castAt( local.gid, local.gid, 11, FIRE_COATING.id ), 20 );
	g.step( 21, local );
	assert.deepEqual( macroSkillPresses( sent ), [ FIRE_COATING.id ], "a cast-open is not an applied effect" );
	attachCoating( g, local.gid, FIRE_COATING.id, 11, 24 );
	g.step( 25, local );
	assert.deepEqual( macroSkillPresses( sent ), [ FIRE_COATING.id, FIXTURE_SKILL ] );
	g.dispose();
});

test("a refused imbue does not block or replace the initiating action skill", () => {
	const { g, local, mob, sent } = huntWorld( 1, false, false, {
		huntOn: false,
		skill: { name: "SKILL_CH_SWORD_SMASH_A_01", range: 24 },
		coating: FIRE_COATING
	} );
	g.command( { kind: "select", gid: mob.gid }, 10, mob, local );
	g.step( 11, local );
	assert.deepEqual( macroSkillPresses( sent ), [ FIRE_COATING.id ] );
	g.receive( { opcode: 0xb245, payload: Uint8Array.of( 2, 4 ) }, 20 );
	g.step( 21, local );
	assert.deepEqual( macroSkillPresses( sent ), [ FIRE_COATING.id, FIXTURE_SKILL ] );
	g.dispose();
});

test("Hunt falls back while its Attack entry cools, then queues the ready skill behind the swing", () => {
	const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
		skill: { name: "SKILL_CH_SWORD_SMASH_A_01", range: 24, cooldownMs: 600 }
	} );
	other.appearanceState = [ 2, 0, 0 ];
	g.receive( castAt( local.gid, mob.gid, 1, FIXTURE_SKILL ), 1 );
	g.receive( { opcode: 0xb505, payload: Uint8Array.of( 2, 0, 1, 0, 0, 0 ) }, 2 );
	g.step( 10, local );
	g.step( 110, local );
	const actions = () => sent.filter( row => row.opcode === ACTION ).map( row => row.payload[1] );
	assert.deepEqual( actions(), [ 1 ], "a learned but cooling entry is unavailable" );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 120 );
	g.receive( castAt( local.gid, mob.gid, 2, 7 ), 130 );
	g.step( 610, local );
	assert.deepEqual( actions(), [ 1, 4 ], "the newly ready skill takes priority while the swing is open" );
	g.dispose();
});

test("In place imbues an actual counterattack without leaving its position", () => {
	const basic = RANGED_BASICS[0];
	const { g, local, mob, sent } = huntWorld( 0, false, false, {
		basic,
		coating: FIRE_COATING,
		stacks: [ [ 7, ARROWS, 25 ] ]
	} );
	g.step( 10, local );
	assert.equal( sent.length, 0 );
	g.receive( monsterHit( mob.gid, local.gid, 1, 5 ), 20 );
	g.step( 21, local );
	g.step( 22, local );
	assert.deepEqual( macroSkillPresses( sent ), [ FIRE_COATING.id ] );
	assert.equal( sent.some( row => row.opcode === ACTION && row.payload[1] === 1 ), false );
	g.receive( castAt( local.gid, local.gid, 61, FIRE_COATING.id ), 23 );
	attachCoating( g, local.gid, FIRE_COATING.id, 61, 23 );
	g.step( 24, local );
	assert.ok( sent.some( row => row.opcode === ACTION && row.payload[1] === 1 ) );
	assert.ok( sent.every( row => row.opcode !== MOVE ) );
	g.dispose();
});

for ( const scenario of [ "out-of-range", "dead", "low MP", "wrong weapon" ] ) {
	test(`attack-only imbue does not cast: ${scenario}`, () => {
		const { g, local, mob, other, sent } = huntWorld( 1, false, scenario === "out-of-range", {
			coating: scenario === "wrong weapon" ? COATINGS[3] : FIRE_COATING,
			mp: scenario === "low MP" ? 10 : 100
		} );
		other.appearanceState = [ 2, 0, 0 ];
		if ( scenario === "dead" ) mob.appearanceState = [ 2, 0, 0 ];
		g.step( 10, local );
		g.step( 110, local );
		if ( scenario === "low MP" || scenario === "wrong weapon" ) {
			g.receive( monsterHit( local.gid, mob.gid, 1, 5 ), 120 );
		} else g.receive( { opcode: 0xb245, payload: Uint8Array.of( 2, 6 ) }, 120 );
		g.step( 121, local );
		assert.deepEqual( macroSkillPresses( sent ), [] );
		g.dispose();
	});
}

/*
The attack-only imbue is the Macro's standard behaviour (owner 2026-12-12):
an idle skill lane never presses a coating on its own, and every other buff
still takes its ordinary turn.
*/
test("an idle skill lane holds the coating back and still presses other buffs", () => {
	const coatingPress = huntWorld( 1, false, false, { huntOn: false, coating: FIRE_COATING } );
	coatingPress.g.step( 10, coatingPress.local );
	assert.deepEqual( macroSkillPresses( coatingPress.sent ), [], "no idle coating press" );
	coatingPress.g.dispose();
	const buffPress = huntWorld( 1, false, false, {
		huntOn: false,
		coating: { id: 999, name: "SKILL_CH_FIRE_SHIELD_A_01" }
	} );
	buffPress.g.step( 10, buffPress.local );
	assert.deepEqual( macroSkillPresses( buffPress.sent ), [ 999 ], "a non-coating buff still casts" );
	buffPress.g.dispose();
});

test("custom Berserk ignores a targeted non-offensive cast and duplicate same-clock strike", () => {
	const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
		gauge: 5,
		preferences: { macroHuntPolicies: true, macroBerserkMode: "all" }
	} );
	other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	g.step( 110, local );
	const activations = () => sent.filter( frame => frame.opcode === BERSERK ).length;
	g.receive( castAt( local.gid, mob.gid, 1, 77 ), 120 );
	g.step( 121, local );
	assert.equal( activations(), 0, "targeting the monster alone is not offensive" );
	const strike = monsterHit( local.gid, mob.gid, 2, 5 );
	g.receive( strike, 130 );
	g.step( 131, local );
	assert.equal( activations(), 1 );
	g.receive( { opcode: 0xb341, payload: Uint8Array.of( 2, 1 ) }, 132 );
	g.receive( strike, 130 );
	g.step( 4000, local );
	assert.equal( activations(), 1, "a refusal does not let the same receipt re-arm Berserk" );
	g.dispose();
});

test("ranked Auto Hunt prefers a party giant, but retains an already admissible target", () => {
	const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
		preferences: { macroHuntPolicies: true, macroMonsterPriority: "strongest" }
	} );
	mob.rarity = 4;
	Object.assign( mob, { rarityAuxIcon: 1 } );
	g.step( 10, local );
	assert.equal( g.skillTarget(), mob.gid );
	other.rarity = 8;
	g.step( 200, local );
	assert.equal( g.skillTarget(), mob.gid );
	assert.equal( sent.filter( frame => frame.opcode === SELECT ).length, 1 );
	g.dispose();
});

for (
	const [label, priority, farGrade, nearGrade, farX, expected] of /** @type {const} */ ([
		[ "none keeps nearest", "none", 0, 8, 320, "near" ],
		[ "weakest outranks distance", "weakest", 0, 1, 320, "far" ],
		[ "radius precedes rank", "strongest", 8, 0, 601, "near" ],
		[ "equal rank keeps nearest", "strongest", 3, 8, 320, "near" ]
	])
) {
	test(`monster priority: ${label}`, () => {
		const { g, local, mob, other } = huntWorld( 1, false, false, {
			preferences: { macroHuntPolicies: true, macroMonsterPriority: priority }
		} );
		Object.assign( mob, { rarity: farGrade, x: farX } );
		other.rarity = nearGrade;
		g.step( 10, local );
		assert.equal( g.skillTarget(), expected === "far" ? mob.gid : other.gid );
		g.dispose();
	});
}

test("monster priority does not admit a stronger bystander in In place", () => {
	const { g, local, mob, other } = huntWorld( 0, false, false, {
		preferences: { macroHuntPolicies: true, macroMonsterPriority: "strongest" }
	} );
	other.rarity = 8;
	g.receive( monsterHit( mob.gid, local.gid, 1, 5 ), 9 );
	g.step( 10, local );
	assert.equal( g.skillTarget(), mob.gid );
	g.dispose();
});

test("the opt-out keeps ordinary Berserk presses independent of the custom acknowledgement guard", () => {
	const { g, local } = huntWorld( 1, false, false, { gauge: 5 } );
	assert.equal( g.command( { kind: "berserk" }, 20, undefined, local )?.opcode, BERSERK );
	assert.equal( g.command( { kind: "berserk" }, 21, undefined, local )?.opcode, BERSERK );
	g.dispose();
});

test("custom Berserk waits for a confirmed own attack on the matching monster", () => {
	const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
		gauge: 5,
		preferences: { macroHuntPolicies: true, macroBerserkMode: "party-giant" }
	} );
	other.appearanceState = [ 2, 0, 0 ];
	mob.rarity = 4;
	Object.assign( mob, { rarityAuxIcon: 1 } );
	const activations = () => sent.filter( frame => frame.opcode === BERSERK ).length;
	g.step( 10, local );
	g.step( 110, local );
	assert.equal( activations(), 0, "selection and requests alone do not start Berserk" );
	g.receive( monsterHit( local.gid, local.gid, 1, 0 ), 120 );
	g.receive( monsterHit( mob.gid, local.gid, 2, 5 ), 130 );
	g.step( 131, local );
	assert.equal( activations(), 0, "buffs and incoming hits do not start Berserk" );
	g.receive( monsterHit( local.gid, mob.gid, 3, 5 ), 140 );
	g.step( 141, local );
	assert.equal( activations(), 1 );
	g.receive( monsterHit( local.gid, mob.gid, 4, 5 ), 240 );
	g.step( 4000, local );
	assert.equal( activations(), 1, "await the server before another activation" );
	g.dispose();
});

for (
	const [mode, grade, aux, matches] of /** @type {const} */ ([
		[ "none", 4, 0, false ],
		[ "all", 0, 0, true ],
		[ "all", 9, 0, true ],
		[ "giant", 4, 0, true ],
		[ "giant", 4, 1, false ],
		[ "party-giant", 4, 0, false ],
		[ "party-general", 0, 1, true ],
		[ "party-general", 0, 0, false ],
		[ "party-champion", 1, 1, true ],
		[ "party-champion", 1, 0, false ],
		[ "titan", 5, 0, true ],
		[ "elite-strong", 6, 0, true ],
		[ "elite-strong", 7, 0, true ],
		[ "unique", 3, 0, true ],
		[ "unique", 8, 1, true ]
	])
) {
	test(`Berserk ${mode} on grade ${grade}, aux ${aux}: ${matches ? "activate" : "skip"}`, () => {
		const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
			gauge: 5,
			preferences: { macroHuntPolicies: true, macroBerserkMode: mode }
		} );
		other.appearanceState = [ 2, 0, 0 ];
		Object.assign( mob, { rarity: grade, rarityAuxIcon: aux } );
		g.step( 10, local );
		g.step( 20, local );
		assert.ok( sent.some( row => row.opcode === ACTION ), "the hunt attempted the attack" );
		g.receive( monsterHit( local.gid, mob.gid, 1, 5 ), 21 );
		g.step( 22, local );
		assert.equal( sent.some( row => row.opcode === BERSERK ), matches );
		g.dispose();
	});
}

test("custom Berserk does not apply the current target's grade to a strike on a bystander", () => {
	const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
		gauge: 5,
		preferences: { macroHuntPolicies: true, macroBerserkMode: "giant" }
	} );
	g.command( { kind: "select", gid: mob.gid }, 9, mob, local );
	mob.rarity = 4;
	g.step( 10, local );
	assert.equal( g.skillTarget(), mob.gid );
	g.receive( monsterHit( local.gid, other.gid, 1, 5 ), 11 );
	g.step( 12, local );
	assert.ok( sent.every( row => row.opcode !== BERSERK ) );
	g.receive( monsterHit( local.gid, mob.gid, 2, 5 ), 13 );
	g.step( 14, local );
	assert.equal( sent.filter( row => row.opcode === BERSERK ).length, 1 );
	g.dispose();
});

test("Berserk does not fire during pursuit or with a partial gauge", () => {
	const { g, local, mob, other, sent } = huntWorld( 1, false, true, {
		gauge: 5,
		basic: RANGED_BASICS[0],
		targetOffset: [ 240, 0 ],
		preferences: { macroHuntPolicies: true, macroBerserkMode: "all" }
	} );
	other.appearanceState = [ 2, 0, 0 ];
	g.step( 10, local );
	g.step( 110, local );
	assert.deepEqual( sent.map( row => row.opcode ), [ SELECT, MOVE ] );
	const inReach = { ...local, x: local.x + 180 };
	g.correct( inReach, 150 );
	g.receive( { opcode: 0x30b3, payload: Uint8Array.of( 4, 4, 0, 0, 0, 0 ) }, 151 );
	g.receive( monsterHit( local.gid, mob.gid, 1, 5 ), 152 );
	g.step( 153, inReach );
	assert.ok( sent.every( row => row.opcode !== BERSERK ) );
	g.dispose();
});

for ( const basic of RANGED_BASICS.slice( 0, 2 ) ) {
	const ammo = basic.kind === 6 ? ARROWS : BOLTS;
	const otherAmmo = ammo === ARROWS ? BOLTS : ARROWS;
	for ( const quantity of [ 0, 9, 10 ] ) {
		test(`${basic.name}: return scroll at ${quantity} usable munition despite wrong-kind stock`, () => {
			/** @type {NonNullable<Parameters<typeof huntWorld>[3]>["stacks"]} */
			const stacks = quantity ?
				[
					[ 7, ammo, 4 ],
					[ 14, ammo, 3 ],
					[ 15, ammo, quantity - 7 ],
					[ 16, otherAmmo, 100 ],
					[ 13, RETURN_SCROLL, 1 ]
				] :
				[ [ 7, otherAmmo, 4 ], [ 14, otherAmmo, 100 ], [ 13, RETURN_SCROLL, 1 ] ];
			const { g, local, sent } = huntWorld( 1, false, false, {
				basic,
				stacks,
				preferences: { macroMunitionReturn: true }
			} );
			g.step( 10, local );
			if ( quantity < 10 ) {
				assert.deepEqual( sent.map( row => row.opcode ), [ 0x75bd, 0x7554 ] );
				assert.deepEqual( sent[0]?.payload, Uint8Array.of( 13, 0xec, 9 ) );
				assert.deepEqual( sent[1]?.payload, Uint8Array.of( 0, 2, 0 ) );
				g.receive( macroAnswer( 0, 2, 1, 0, 0 ), 11 );
				g.receive( { opcode: 0xb5bd, payload: Uint8Array.of( 1, 13, 0, 0, 0xec, 9 ) }, 12 );
				const state = g.take();
				assert.ok( state );
				assert.equal( state.sroMacro?.huntOn, false );
				assert.equal( state.returnScroll?.refObjId, RETURN_SCROLL.refObjId );
			} else {
				assert.deepEqual( sent.map( row => row.opcode ), [ SELECT ] );
			}
			g.dispose();
		});
	}
}

for (
	const [label, enabled, ranged, hasScroll] of [
		[ "disabled option", false, true, true ],
		[ "no scroll", true, true, false ],
		[ "melee weapon", true, false, true ]
	]
) {
	test(`low munition does not return: ${label}`, () => {
		const basic = ranged ?
			RANGED_BASICS[0] :
			{ name: "SKILL_CH_SWORD_BASE_01", id: 2, group: 2, weapon: 1, kind: 2, itemRange: 6 };
		const { g, local, sent } = huntWorld( 1, false, false, {
			basic,
			preferences: { macroMunitionReturn: enabled },
			stacks: hasScroll ? [ [ 13, RETURN_SCROLL, 1 ] ] : []
		} );
		g.step( 10, local );
		assert.deepEqual( sent.map( row => row.opcode ), [ SELECT ] );
		g.dispose();
	});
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

for ( const priority of [ "none", "weakest", "strongest" ] ) {
	test(`radius hunting ${priority} selects the local attacker before a neutral`, () => {
		const { g, local, mob, other } = huntWorld( 1, false, false, {
			preferences: { macroHuntPolicies: true, macroMonsterPriority: priority }
		} );
		mob.rarity = priority === "strongest" ? 0 : 4;
		other.rarity = priority === "strongest" ? 8 : 0;
		g.receive( monsterHit( mob.gid, local.gid, 1, 5 ), 9 );
		g.step( 10, local );
		assert.equal( g.skillTarget(), mob.gid );
		g.dispose();
	});
}

test("an admitted attacker preempts an already selected neutral monster", () => {
	const { g, local, mob, other } = huntWorld( 1, false, false, {
		preferences: { macroHuntPolicies: true, macroMonsterPriority: "weakest" }
	} );
	mob.rarity = 4;
	g.step( 10, local );
	assert.equal( g.skillTarget(), other.gid );
	g.receive( monsterHit( mob.gid, local.gid, 1, 5 ), 20 );
	g.step( 2000, local );
	assert.equal( g.skillTarget(), mob.gid );
	g.dispose();
});

test("a fresh attacker preempts a former attacker that stayed visible after its last hit", () => {
	const { g, local, mob, other } = huntWorld( 1, false, false, {
		preferences: { macroHuntPolicies: true, macroMonsterPriority: "weakest" }
	} );
	mob.rarity = 4;
	g.receive( monsterHit( other.gid, local.gid, 1, 5 ), 9 );
	g.step( 10, local );
	assert.equal( g.skillTarget(), other.gid );
	g.receive( monsterHit( mob.gid, local.gid, 2, 5 ), 20_000 );
	g.step( 20_001, local );
	assert.equal( g.skillTarget(), mob.gid );
	g.dispose();
});

test("weakest radius hunt keeps an attacking giant when a neutral General appears", () => {
	const { g, local, mob, other, sent } = huntWorld( 1, false, false, {
		preferences: { macroHuntPolicies: true, macroMonsterPriority: "weakest" }
	} );
	mob.rarity = 4;
	other.appearanceState = [ 2, 0, 0 ];
	g.receive( monsterHit( mob.gid, local.gid, 1, 5 ), 9 );
	g.step( 10, local );
	assert.equal( g.skillTarget(), mob.gid );
	other.appearanceState = [ 1, 0, 0 ];
	g.step( 20, local );
	assert.equal( g.skillTarget(), mob.gid );
	assert.equal( sent.filter( row => row.opcode === SELECT ).length, 1 );
	g.dispose();
});
