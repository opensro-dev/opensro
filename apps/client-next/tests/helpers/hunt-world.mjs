/*
===========================================================================

hunt-world.mjs - a flat field with two monsters and Auto-Hunt switched on

Shared by the hunt's mode and fallback tests. A test file must import the
native source loader before this file.

===========================================================================
*/
import { product } from "./navigation-fixture.mjs";
import { macroReplay } from "./sro-macro-frames.mjs";

const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { defaultHuntBlock } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { HUNT_BYTE_PICKUP, HUNT_BYTE_RANGE } = await import( "../../src/engine/foundation/gameplay/sro-macro-hunt.ts" );
export const FIXTURE_SKILL = 700;

// Retail itemdata / skilldata identities, kinds and ranges, also exercised by weaponrange_test.go.
export const RANGED_BASICS = [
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
 *   stacks?: readonly [slot: number, ref: { refObjId: number, typeFlags: number, name: string }, count: number][],
 * }} [options]
 */
export function huntWorld( range, stay, distant, options = {} ) {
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
				body: [ ref.refObjId & 0xff, ref.refObjId >>> 8, 0, 0, count, 0 ]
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
