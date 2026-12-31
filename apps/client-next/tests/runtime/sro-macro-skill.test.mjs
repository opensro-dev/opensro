/*
===========================================================================

sro-macro-skill.test.mjs - the SRO Macro's auto-skill loop

Port-only, not native (#3907): the v1.696 buff and attack steps
(00686bc0, 00687520), their cursors and cast re-arm, the Weapon / Shield
bag binds (tags 3/4, 0068ede0), and the worker running the loop only with
the Experimental row on and the server's Auto-Skills ON.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { macroAnswer, macroReplay } from "../helpers/sro-macro-frames.mjs";

const loop = await import( "../../src/engine/foundation/gameplay/sro-macro-skill.ts" );
const codec = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { createSroMacroHud } = await import( "../../src/engine/runtime/ui/hud/sro-macro-hud.ts" );
const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

const BUFF = 10;
const ATTACK = 11;
const SKILL_PRESS_OPCODE = 0x72cd;
const ITEM_MOVE_OPCODE = 0x706d;
const LOCAL_GID = 1;
const MONSTER_GID = 2;
const WEAPON_REF = 50;
const OTHER_WEAPON_REF = 52;
// Published v1.150 rank-one IDs, in single/area order for each family.
const WARLOCK_DOTS = {
	burn: { single: 9105, area: 9134, code: "BURN" },
	poison: { single: 9152, area: 9180, code: "POISON" },
	bleeding: { single: 9196, area: 9221, code: "BLOODING" },
	disease: { single: 9234, area: 9255, code: "DISEASE" }
};
const WARLOCK_FAMILIES = [ "burn", "poison", "bleeding", "disease" ];
const SECOND_MONSTER_GID = 3;
const OTHER_PLAYER_GID = 4;
const DOT_DURATION_MS = 12000;
// TID4 3 sword-class; bare hand counts as TID4 1, so a skill that wants 3
// refuses until this bag weapon is equipped.
const WEAPON_TYPE = 0x2c | (6 << 7) | (3 << 11);
const OTHER_WEAPON_TYPE = 0x2c | (6 << 7) | (2 << 11);
const SHIELD_TYPE = 0x2c | (4 << 7) | (1 << 11);
const CONSUMABLE_TYPE = 0x6c | (1 << 7);
const SWORD_ADMIT = {
	weaponKinds: [ 3, 3 ],
	reqi: undefined
};
// An attack row's published replacement descriptor. With no effect attached
// it admits, but the presence of `replace` makes the press unknown while the
// caster's own cast runs (press-admission decideReplacement).
const REPLACE_ADMIT = {
	weaponKinds: [ 255, 255 ],
	replace: { category: 1, group: 40, rank: 1, states: 0, ovl2: 0, cbuf: false, undecided: false }
};

/*
================
lists
================
*/
function lists( buff = [ { slot: 0, skill: BUFF } ], attack = [ { slot: 0, skill: ATTACK } ] ) {
	return { buff, attack };
}

test("the buff step walks one entry a tick and rewinds before the attack step runs", () => {
	let state = loop.emptyMacroSkillLoop();
	const skills = lists( [ { slot: 0, skill: BUFF }, { slot: 1, skill: BUFF + 1 } ], [ { slot: 0, skill: ATTACK } ] );

	let pick = loop.pickMacroSkill( state, skills, 0, true );
	assert.ok( "entry" in pick );
	assert.equal( pick.list, "buff" );
	assert.equal( pick.entry.skill, BUFF );
	state = pick.loop;

	pick = loop.pickMacroSkill( state, skills, 0, true );
	assert.ok( "entry" in pick );
	assert.equal( pick.list, "buff" );
	assert.equal( pick.entry.skill, BUFF + 1 );
	state = pick.loop;

	pick = loop.pickMacroSkill( state, skills, 0, true );
	assert.ok( "entry" in pick );
	assert.equal( pick.list, "attack" );
	assert.equal( pick.entry.skill, ATTACK );
	assert.equal( pick.loop.buff, 0, "a finished buff pass rewinds" );
});

test("without a living monster the attack step passes and keeps its cursor", () => {
	let state = loop.emptyMacroSkillLoop();
	const skills = lists( [], [ { slot: 0, skill: ATTACK } ] );
	const idle = loop.pickMacroSkill( state, skills, 0, false );
	assert.equal( "entry" in idle, false );
	assert.equal( idle.loop.attack, 0 );

	state = loop.macroSkillCast( idle.loop, 0, 100 );
	assert.equal( "entry" in loop.pickMacroSkill( state, skills, 499, true ), false, "re-arm holds at least 500 ms" );
	const ready = loop.pickMacroSkill( state, skills, 500, true );
	assert.ok( "entry" in ready );
	assert.equal( ready.entry.skill, ATTACK );
});

test("a cast arms the loop for at least 500 ms", () => {
	const armed = loop.macroSkillCast( loop.emptyMacroSkillLoop(), 1000, 200 );
	assert.equal( armed.readyAt, 1500 );
	const long = loop.macroSkillCast( loop.emptyMacroSkillLoop(), 1000, 900 );
	assert.equal( long.readyAt, 1900 );
});

/*
================
skillRef
================
*/
/**
 * @param {number} id
 * @param {{
 *   targetRequired?: boolean,
 *   targetSelf?: boolean,
 *   targets?: number,
 *   name?: string,
 *   actionMs?: number,
 *   group?: number,
 *   level?: number,
 *   admit?: object,
 *   basicAttack?: boolean,
 *   cooldownMs?: number,
 *   effectRider?: boolean,
 *   effectDurationMs?: number
 * }} [over]
 */
function skillRef( id, over = {} ) {
	return {
		id,
		group: over.group ?? id,
		level: over.level ?? 1,
		status: false,
		effectRider: over.effectRider === true,
		...(over.effectDurationMs !== undefined ? { effectDurationMs: over.effectDurationMs } : {}),
		ui: {
			name: over.name ?? `SKILL_${id}`,
			trainable: true,
			spCost: 1,
			targetRequired: over.targetRequired === true,
			...(over.targetSelf !== undefined ? { targetSelf: over.targetSelf } : {}),
			...(over.targets !== undefined ? { targets: over.targets } : {}),
			// These fixtures exercise cast order with the nearby monster in reach.
			...(over.targetRequired ? { range: 40 } : {}),
			cooldownMs: over.cooldownMs ?? 0,
			actionMs: over.actionMs ?? 600,
			...(over.basicAttack ? { basicAttack: true } : {}),
			masteries: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
			prerequisites: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
			...(over.admit ? { admit: over.admit } : {})
		}
	};
}

/*
================
weaponBody
================
*/
/** @param {number} id */
function weaponBody( id ) {
	const p = Buffer.alloc( 18 );
	p.writeUInt32LE( id, 0 );
	p.writeUInt32LE( 30, 13 );
	return [ ...p ];
}

/*
================
u32le
================
*/
/** @param {number} n */
function u32le( n ) {
	return [ n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 & 255 ];
}

/*
================
macroWorld

A world with one buff and one attack skill learned, Auto-Skills ON when
asked, and an optional living monster already selected.
================
*/
/**
 * @param {{
 *   row: boolean,
 *   skillOn: number,
 *   huntOn?: number,
 *   dotLimit?: boolean,
 *   selectMonster?: boolean,
 *   splashMonsterGid?: number,
 *   refs?: object[],
 *   known?: number[],
 *   attack?: object,
 *   attacks?: {slot: number, skill: number}[],
 *   items?: {refObjId: number, typeFlags: number}[],
 *   equipped?: {slot: number, refObjId: number, body: number[]}[],
 *   buffs?: {slot: number, skill: number}[]
 * }} setup
 */
function macroWorld( setup ) {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const monster = {
		gid: MONSTER_GID,
		refObjId: 2000,
		kind: /** @type {const} */ ("monster"),
		name: "mob",
		regionId: 257,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	entities.set( MONSTER_GID, monster );
	const splash = setup.splashMonsterGid ? { ...monster, gid: setup.splashMonsterGid, x: 25 } : undefined;
	if ( splash ) entities.set( splash.gid, splash );
	const g = createGameplay(
		f => sent.push( f ),
		() => {},
		() => {},
		gid => entities.get( gid ),
		() => {},
		() => splash ? [ monster, splash ] : [ monster ]
	);
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: setup.known ?? [ BUFF, ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( BUFF, { actionMs: 100 } ),
			skillRef( ATTACK, { targetRequired: true, actionMs: 100, ...setup.attack } ),
			...(setup.refs ?? [])
		],
		refItemSnapshot: setup.items,
		equipItems: setup.equipped
	} );
	g.worldReady();
	// seed's last entity owns localGid; the monster must not overwrite it.
	g.seed( monster );
	g.seed( local );
	g.experimental(
		experimentalGameplay( experimentalOptions( { sroMacro: setup.row, macroDotLimit: setup.dotLimit } ) )
	);
	g.receive(
		macroReplay( {
			skillOn: setup.skillOn,
			huntOn: setup.huntOn,
			...(setup.huntOn ? { hunt: [ 1, ...Array( 11 ).fill( 0 ) ] } : {}),
			buff: setup.buffs ?? [ { slot: 0, skill: BUFF } ],
			attack: setup.attacks ?? [ { slot: 0, skill: ATTACK } ]
		} ),
		0
	);
	if ( setup.selectMonster ) {
		g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
		g.receive( selectGrant( MONSTER_GID ), 0 );
		sent.length = 0;
	}
	return { sent, g, local, monster };
}

/*
================
selectGrant

Grant the next object select before issuing another one.
================
*/
function selectGrant( gid ) {
	const payload = new Uint8Array( 11 );
	payload[0] = 1;
	new DataView( payload.buffer ).setUint32( 1, gid, true );
	return { opcode: 0xb45a, payload };
}

for ( const id of [ 25015, 10173 ] ) {
	test(`target-required cycle ${id} on Buff always names the caster, not the selected monster`, () => {
		const { sent, g, local } = macroWorld( {
			row: true,
			skillOn: 1,
			selectMonster: true,
			known: [ id, ATTACK ],
			buffs: [ { slot: 0, skill: id } ],
			refs: [ skillRef( id, { targetRequired: true, targetSelf: true, targets: 1 | 16 | 32 } ) ]
		} );
		g.step( 0, local );
		assert.deepEqual( pressedSkills( sent ), [ id ] );
		const frame = sent.find( frame => frame.opcode === SKILL_PRESS_OPCODE );
		assert.ok( frame );
		assert.equal( frame.payload[6], 1 );
		assert.equal( new DataView( frame.payload.buffer ).getUint32( 7, true ), LOCAL_GID );
		g.dispose();
	});
}

test("a replayed friendly-only Attack entry is skipped rather than sent at the monster", () => {
	const id = 25015;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ id, ATTACK ],
		buffs: [],
		attacks: [ { slot: 0, skill: id }, { slot: 1, skill: ATTACK } ],
		refs: [ skillRef( id, { targetRequired: true, targetSelf: true, targets: 1 | 16 | 32 } ) ]
	} );
	g.step( 0, local );
	assert.deepEqual( pressedSkills( sent ), [ ATTACK ] );
	g.dispose();
});

test("Auto Hunt does not queue another Warlock DoT while a cast awaits server results", () => {
	const poison = 9152;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		huntOn: 1,
		dotLimit: true,
		selectMonster: true,
		known: [ ATTACK, poison ],
		buffs: [],
		attacks: [ { slot: 0, skill: ATTACK }, { slot: 1, skill: poison } ],
		attack: { name: "SKILL_EU_WARLOCK_DOTA_BURN_A_01", admit: REPLACE_ADMIT, cooldownMs: 20000 },
		refs: [ skillRef( poison, {
			name: "SKILL_EU_WARLOCK_DOTA_POISON_A_01",
			targetRequired: true,
			admit: REPLACE_ADMIT
		} ) ]
	} );
	const presses = () => sent.filter( row => row.opcode === SKILL_PRESS_OPCODE ).length;
	g.step( 100, local );
	assert.equal( presses(), 1 );
	g.step( 800, local );
	assert.equal( presses(), 1, "no second press before the cast opens" );
	g.receive( castOpen( ATTACK, 91 ), 850 );
	g.step( 1700, local );
	assert.equal( presses(), 1, "no queued press before the cast closes" );
	g.receive( castClose( 91 ), 1750 );
	g.step( 1800, local );
	assert.equal( presses(), 2, "server close reopens the attack list" );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 1810 );
	g.step( 2500, local );
	assert.equal( presses(), 2, "a server arm is not a cast result" );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, 2510 );
	g.step( 2600, local ); // Rewind the completed pass.
	g.step( 2601, local );
	assert.equal( presses(), 3, "a server release cancels the unresolved approach" );
	g.dispose();
});

/*
================
periodicRecipient

B419 contains the original cast skill ID even for a secondary recipient.
Its DTDR rider is a u32 even when the duration bonus is zero.
================
*/
function periodicRecipient( gid, skill, token ) {
	return { opcode: 0xb419, payload: Uint8Array.from( [ gid, skill, token, 0 ].flatMap( u32le ) ) };
}

/*
================
periodicRetirement

B6A0 names exact instance tokens, including the private source if known.
================
*/
function periodicRetirement( ...tokens ) {
	return { opcode: 0xb6a0, payload: Uint8Array.from( [ tokens.length, ...tokens.flatMap( u32le ) ] ) };
}

/*
================
dotRefs

Every Warlock family's single and area row, with the linked rider the
server installs by token.
================
*/
function dotRefs() {
	return WARLOCK_FAMILIES.flatMap( family => {
		const row = WARLOCK_DOTS[family];
		return [ "single", "area" ].map( shape =>
			skillRef( row[shape], {
				name: `SKILL_EU_WARLOCK_DOTA_${row.code}_${shape === "area" ? "B" : "A"}_01`,
				targetRequired: true,
				effectRider: true,
				effectDurationMs: DOT_DURATION_MS
			} )
		);
	} );
}

/*
================
dotSkill
================
*/
function dotSkill( family, shape ) {
	return WARLOCK_DOTS[family][shape];
}

let dotToken = 500;

/*
================
capSwitchWorld

A moving hunt with the victim selected and a second live monster one body
away, inside every authored area footprint.
================
*/
function capSwitchWorld() {
	return macroWorld( {
		row: true,
		skillOn: 1,
		huntOn: 1,
		dotLimit: true,
		selectMonster: true,
		splashMonsterGid: SECOND_MONSTER_GID,
		buffs: [],
		known: [
			ATTACK,
			...WARLOCK_FAMILIES.flatMap( family => [ dotSkill( family, "single" ), dotSkill( family, "area" ) ] )
		],
		refs: dotRefs()
	} );
}

const SHAPES = [
	{ label: "area->single", first: "area", second: "single" },
	{ label: "single->area", first: "single", second: "area" },
	{ label: "area->area", first: "area", second: "area" }
];

for ( const shape of SHAPES ) {
	for ( const first of WARLOCK_FAMILIES ) {
		for ( const second of WARLOCK_FAMILIES ) {
			if ( first === second ) continue;
			test(`Auto Hunt caps two distinct families: ${shape.label} ${first} then ${second}`, () => {
				const { g, local } = capSwitchWorld();
				try {
					dotToken += 1;
					g.receive( periodicRecipient( MONSTER_GID, dotSkill( first, shape.first ), dotToken ), 5 );
					g.step( 10, local );
					assert.equal( g.skillTarget(), MONSTER_GID, "one family is not full" );
					dotToken += 1;
					g.receive( periodicRecipient( MONSTER_GID, dotSkill( second, shape.second ), dotToken ), 20 );
					g.step( 30, local );
					assert.equal(
						g.skillTarget(),
						SECOND_MONSTER_GID,
						"the second distinct family fills the victim; a third is refused as the hunt switches"
					);
				} finally {
					g.dispose();
				}
			});
		}
	}
}

test("two area DoTs from different families cap the victim and the hunt switches", () => {
	const { g, local } = capSwitchWorld();
	try {
		dotToken += 1;
		g.receive( periodicRecipient( MONSTER_GID, dotSkill( "burn", "area" ), dotToken ), 5 );
		dotToken += 1;
		g.receive( periodicRecipient( MONSTER_GID, dotSkill( "poison", "area" ), dotToken ), 6 );
		g.step( 10, local );
		assert.equal( g.skillTarget(), SECOND_MONSTER_GID );
	} finally {
		g.dispose();
	}
});

/*
================
areaFootprintWorld

An attack list holding one area DoT; the optional neighbour sits inside
the authored 70 radius of the selected victim.
================
*/
function areaFootprintWorld( attack, neighbourFamilies ) {
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		huntOn: 1,
		dotLimit: true,
		selectMonster: true,
		...(neighbourFamilies ? { splashMonsterGid: SECOND_MONSTER_GID } : {}),
		buffs: [],
		known: [
			...WARLOCK_FAMILIES.flatMap( family => [ dotSkill( family, "single" ), dotSkill( family, "area" ) ] )
		],
		attacks: [ { slot: 0, skill: attack } ],
		refs: dotRefs()
	} );
	for ( const [index, family] of (neighbourFamilies ?? []).entries() ) {
		dotToken += 1;
		g.receive( periodicRecipient( SECOND_MONSTER_GID, dotSkill( family, "single" ), dotToken ), 1 + index );
	}
	return { sent, g, local };
}

test("an area DoT is admitted with no other monster in the footprint", () => {
	const { sent, g, local } = areaFootprintWorld( dotSkill( "burn", "area" ), undefined );
	g.step( 0, local );
	assert.deepEqual( pressedSkills( sent ), [ dotSkill( "burn", "area" ) ] );
	g.dispose();
});

test("an area DoT is refused when a capped neighbour sits inside the footprint", () => {
	const { sent, g, local } = areaFootprintWorld( dotSkill( "burn", "area" ), [ "poison", "bleeding" ] );
	g.step( 0, local );
	assert.deepEqual( pressedSkills( sent ), [], "two other families on the neighbour refuse the third" );
	g.dispose();
});

test("an area DoT is admitted when the neighbour already carries its family", () => {
	const { sent, g, local } = areaFootprintWorld( dotSkill( "burn", "area" ), [ "burn" ] );
	g.step( 0, local );
	assert.deepEqual( pressedSkills( sent ), [ dotSkill( "burn", "area" ) ] );
	g.dispose();
});

test("a capped neighbour dropping below the family limit admits the area cast", () => {
	const { sent, g, local } = areaFootprintWorld( dotSkill( "disease", "area" ), [ "burn", "poison" ] );
	const presses = () => sent.filter( row => row.opcode === SKILL_PRESS_OPCODE ).length;
	g.step( 100, local );
	assert.equal( presses(), 0, "a neighbour carrying two other families refuses the area" );
	g.receive( periodicRetirement( dotToken - 1 ), 120 );
	g.step( 130, local );
	assert.equal( presses(), 1, "one family left admits the area" );
	g.dispose();
});

for ( const [ranged, ammoKind] of [ [ 12, 2 ], [ 6, 1 ] ] ) {
	test(`macro buffs on harp then waits for ${ranged === 12 ? "bolt" : "arrow"} equip before attack`, () => {
		const rangedRef = 150, harpRef = 151, ammoRef = 152, buff2 = 153;
		const harp = { weaponKinds: [ 14, 14 ] };
		const buffs = [ { slot: 0, skill: buff2 }, { slot: 1, skill: buff2 + 1 } ];
		const { sent, g, local } = macroWorld( {
			row: true,
			skillOn: 1,
			selectMonster: true,
			known: [ ATTACK, buff2, buff2 + 1 ],
			buffs,
			refs: [
				skillRef( buff2, { actionMs: 100, admit: harp } ),
				skillRef( buff2 + 1, { actionMs: 100, admit: harp } )
			],
			attack: { admit: { weaponKinds: [ ranged, ranged ], ammunition: true } },
			items: [ { refObjId: rangedRef, typeFlags: 0x32c | ranged << 11 }, {
				refObjId: harpRef,
				typeFlags: 0x32c | 14 << 11
			}, { refObjId: ammoRef, typeFlags: 0x26c | ammoKind << 11 } ],
			equipped: [ { slot: 6, refObjId: rangedRef, body: weaponBody( rangedRef ) }, {
				slot: 14,
				refObjId: harpRef,
				body: weaponBody( harpRef )
			}, { slot: 7, refObjId: ammoRef, body: [ ...u32le( ammoRef ), 100, 0 ] } ]
		} );
		g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ rangedRef, 0, harpRef, 0 ].flatMap( u32le ) ) }, 0 );
		const presses = () => sent.filter( x => x.opcode === SKILL_PRESS_OPCODE );
		const moves = () => sent.filter( x => x.opcode === ITEM_MOVE_OPCODE );
		g.step( 0, local );
		assert.equal( moves().length, 1, "request harp first" );
		g.step( 2050, local );
		assert.equal( moves().length, 1, "do not repeat pending harp swap" );
		assert.equal( presses().length, 0 );
		g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 14, 6, 0, 0, 1, 0, 7, 16, 0, 0 ) }, 2100 );
		g.step( 2200, local );
		g.step( 2800, local );
		assert.equal( presses().length, 2, "both buffs use the harp" );
		g.step( 3400, local );
		assert.equal( moves().length, 2, "request ranged weapon after both buffs" );
		g.step( 3449, local );
		assert.equal( presses().length, 2, "no attack before the ranged loadout is confirmed" );
		g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 14, 6, 0, 0, 1, 0, 16, 7, 0, 0 ) }, 3450 );
		g.step( 3451, local );
		assert.equal( presses().length, 3, "attack after weapon and matching ammo are confirmed" );
		assert.equal( moves().length, 2 );
		g.dispose();
	});
}

test("an unrestricted buff does not equip the configured buff bow", () => {
	const blade = 150, bow = 151;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		items: [ { refObjId: blade, typeFlags: 0x1b2c }, { refObjId: bow, typeFlags: 0x332c } ],
		equipped: [ { slot: 6, refObjId: blade, body: weaponBody( blade ) }, {
			slot: 14,
			refObjId: bow,
			body: weaponBody( bow )
		} ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ blade, 0, bow, 0 ].flatMap( u32le ) ) }, 0 );
	g.step( 0, local );
	assert.deepEqual(
		sent.filter( x => [ ITEM_MOVE_OPCODE, SKILL_PRESS_OPCODE ].includes( x.opcode ) ).map( x => x.opcode ),
		[ SKILL_PRESS_OPCODE ]
	);
	g.dispose();
});

for ( const mode of [ "bow/shield", "staff/rod/shield" ] ) {
	test(`${mode} restores the main weapon after a shield buff with no target`, () => {
		const main = 150, rod = 151, shield = 152, buff = 153;
		const bow = mode === "bow/shield";
		const mainKind = bow ? 6 : 11;
		const required = bow ? [ [ 4, 1 ] ] : [ [ 6, 15 ], [ 4, 1 ] ];
		const { sent, g, local } = macroWorld( {
			row: true,
			skillOn: 1,
			known: [ buff ],
			buffs: [ { slot: 0, skill: buff } ],
			refs: [
				skillRef( buff, {
					actionMs: 100,
					admit: { weaponKinds: [ 255, 255 ], reqi: { all: true, pairs: required } }
				} )
			],
			items: [ { refObjId: main, typeFlags: 0x32c | mainKind << 11 }, {
				refObjId: rod,
				typeFlags: 0x32c | 15 << 11
			}, { refObjId: shield, typeFlags: SHIELD_TYPE } ],
			equipped: [ { slot: 6, refObjId: main, body: weaponBody( main ) }, {
				slot: 14,
				refObjId: shield,
				body: weaponBody( shield )
			}, ...(bow ? [] : [ { slot: 15, refObjId: rod, body: weaponBody( rod ) } ]) ]
		} );
		g.receive( {
			opcode: 0x3fdf,
			payload: Uint8Array.from( [ main, 0, bow ? main : rod, shield ].flatMap( u32le ) )
		}, 0 );
		const moves = () =>
			sent.filter( x => x.opcode === ITEM_MOVE_OPCODE ).map( x => Array.from( x.payload ).slice( 1, 3 ) );
		g.step( 0, local );
		if ( !bow ) {
			assert.deepEqual( moves(), [ [ 15, 6 ] ] );
			g.step( 1, local );
			assert.equal( moves().length, 1, "do not send the shield move while the weapon move is pending" );
			g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 15, 6, 0, 0, 0 ) }, 1 );
			g.step( 2, local );
		}
		assert.deepEqual( moves().at( -1 ), [ 14, 7 ] );
		g.step( 19, local );
		assert.deepEqual( pressedSkills( sent ), [], "do not cast before the shield move is confirmed" );
		g.receive( {
			opcode: 0xb06d,
			payload: Uint8Array.of( 1, 0, 14, 7, 0, 0, ...(bow ? [ 1, 0, 6, 15, 0, 0 ] : [ 0 ]) )
		}, 20 );
		g.step( 21, local );
		assert.equal( sent.filter( x => x.opcode === SKILL_PRESS_OPCODE ).length, 1, "cast with an actual shield" );
		g.step( 520, local );
		assert.deepEqual( moves().at( -1 ), [ 14, 7 ], "keep the cast rearm delay" );
		g.step( 521, local );
		assert.deepEqual( moves().at( -1 ), [ 15, 6 ], "restore the main weapon without an attack target" );
		g.dispose();
	});
}

for ( const recovery of [ 0, 10235, 10236 ] ) {
	test(`WizardCleric saved loadout restores Staff after Holy Spell and recovery ${recovery || "off"}`, () => {
		const staff = 10981, rod = 11053, shield = 11413, holy = 10376, fire = 8769, ice = 8640;
		const buffs = [ holy, ...(recovery ? [ recovery ] : []) ].map( ( skill, slot ) => ({ slot, skill }) );
		const attack = [ { slot: 0, skill: fire }, { slot: 1, skill: ice } ];
		const weaponAdmit = kind => ({ weaponKinds: [ kind, 255 ] });
		const { sent, g, local } = macroWorld( {
			row: true,
			skillOn: 1,
			selectMonster: true,
			known: [ ...buffs.map( s => s.skill ), fire, ice ],
			refs: [
				skillRef( holy, { actionMs: 500, cooldownMs: 60000, admit: weaponAdmit( 15 ) } ),
				...(recovery ?
					[ skillRef( recovery, { actionMs: 2500, cooldownMs: 20000, admit: weaponAdmit( 15 ) } ) ] :
					[]),
				skillRef( fire, { actionMs: 2334, targetRequired: true, admit: weaponAdmit( 11 ) } ),
				skillRef( ice, { actionMs: 2334, targetRequired: true, admit: weaponAdmit( 11 ) } )
			],
			items: [ { refObjId: staff, typeFlags: 0x5b2c }, { refObjId: rod, typeFlags: 0x7b2c }, {
				refObjId: shield,
				typeFlags: SHIELD_TYPE
			} ],
			equipped: [ { slot: 6, refObjId: staff, body: weaponBody( staff ) }, {
				slot: 13,
				refObjId: rod,
				body: weaponBody( rod )
			}, { slot: 14, refObjId: shield, body: weaponBody( shield ) } ]
		} );
		g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ staff, 0, rod, shield ].flatMap( u32le ) ) }, 0 );
		g.receive(
			macroReplay( { skillOn: 1, huntOn: 1, hunt: [ 2, 1, ...Array( 10 ).fill( 0 ) ], attack, buff: buffs } ),
			0
		);
		const moves = () =>
			sent.filter( x => x.opcode === ITEM_MOVE_OPCODE ).map( x => Array.from( x.payload ).slice( 1, 3 ) );
		g.step( 0, local );
		assert.deepEqual( moves(), [ [ 13, 6 ] ], "only Cleric Rod required" );
		g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, 1 );
		g.step( 2000, local );
		assert.deepEqual( pressedSkills( sent ), [ holy ] );
		g.receive( castOpen( holy, 90 ), 2001 );
		g.receive( castClose( 90 ), 2400 );
		g.step( 2500, local );
		let restoreAt = 2500;
		if ( recovery ) {
			assert.deepEqual( pressedSkills( sent ), [ holy, recovery ] );
			g.receive( castOpen( recovery, 91 ), 2501 );
			// Self aura sends B505 mode 1 only: it is not finalized until it expires.
			g.receive( { opcode: 0xb505, payload: Uint8Array.from( [ 1, ...u32le( 91 ), ...u32le( 0 ), 0 ] ) }, 3835 );
			g.step( 5000, local );
			assert.equal( moves().length, 1, "respect the animation window" );
			restoreAt = 5001;
			g.step( restoreAt, local );
		}
		assert.deepEqual( moves(), [ [ 13, 6 ], [ 13, 6 ] ], "restore Staff while recovery aura is still active" );
		g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, restoreAt + 1 );
		g.step( restoreAt + 2000, local );
		assert.deepEqual( pressedSkills( sent ), [ ...buffs.map( s => s.skill ), fire ] );
		g.receive( castOpen( fire, 92 ), restoreAt + 2001 );
		g.receive( castClose( 92 ), restoreAt + 4200 );
		g.step( restoreAt + 4500, local );
		assert.deepEqual( pressedSkills( sent ), [ ...buffs.map( s => s.skill ), fire, ice ] );
		if ( recovery ) {
			// No aura retirement: the next attack pass must still work without swapping.
			g.receive( castOpen( ice, 93 ), restoreAt + 4501 );
			g.receive( castClose( 93 ), restoreAt + 6500 );
			g.step( restoreAt + 7000, local );
			g.step( restoreAt + 7001, local );
			assert.equal( pressedSkills( sent ).at( -1 ), fire );
			assert.equal( moves().length, 2, "preserve Staff across attack passes while the aura stays active" );
		}
		g.dispose();
	});
}

for ( const recovery of [ 10235, 10236, 10207 ] ) {
	const bless = recovery === 10207;
	const cooldown = bless ? 180000 : 20000;
	const ready = cooldown + 1000;
	for ( const cancelHoly of [ false, true ] ) {
		test(`WizardCleric recasts cancelled ${bless ? "Bless Spell" : `recovery ${recovery}`} with Holy Spell ${cancelHoly ? "also cancelled" : "still active"}`, () => {
			const staff = 10981, rod = 11053, shield = 11413, holy = 10376, fire = 8769, ice = 8640;
			const replace = { ...REPLACE_ADMIT.replace, category: 3, group: 80, undecided: true };
			const { sent, g, local } = macroWorld( {
				row: true,
				skillOn: 1,
				selectMonster: true,
				known: [ holy, recovery, fire, ice ],
				refs: [
					skillRef( holy, { actionMs: 500, admit: { weaponKinds: [ 15, 255 ] } } ),
					skillRef( recovery, {
						actionMs: 2500,
						cooldownMs: cooldown,
						admit: {
							weaponKinds: [ 15, 255 ],
							replace: bless ? { ...replace, group: 651, undecided: false } : replace
						}
					} ),
					...(bless ? [ skillRef( 10236, { admit: { weaponKinds: [ 15, 255 ], replace } } ) ] : []),
					...([ fire, ice ].map( id =>
						skillRef( id, { actionMs: 2000, targetRequired: true, admit: { weaponKinds: [ 11, 255 ] } } )
					))
				],
				items: [ { refObjId: staff, typeFlags: 0x5b2c }, { refObjId: rod, typeFlags: 0x7b2c }, {
					refObjId: shield,
					typeFlags: SHIELD_TYPE
				} ],
				equipped: [ { slot: 6, refObjId: staff, body: weaponBody( staff ) }, {
					slot: 13,
					refObjId: rod,
					body: weaponBody( rod )
				}, { slot: 14, refObjId: shield, body: weaponBody( shield ) } ]
			} );
			g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ staff, 0, rod, shield ].flatMap( u32le ) ) }, 0 );
			g.receive(
				macroReplay( {
					skillOn: 1,
					huntOn: 1,
					hunt: [ 2, 1, ...Array( 10 ).fill( 0 ) ],
					attack: [ { slot: 0, skill: fire }, { slot: 1, skill: ice } ],
					buff: [ { slot: 0, skill: holy }, ...(bless ? [ { slot: 1, skill: 10236 } ] : []), {
						slot: bless ? 2 : 1,
						skill: recovery
					} ]
				} ),
				0
			);
			const attach = ( skill, token ) => ({
				opcode: 0xb419,
				payload: Uint8Array.from( [ LOCAL_GID, skill, token ].flatMap( u32le ) )
			});
			const end = token => ({ opcode: 0xb6a0, payload: Uint8Array.from( [ 1, ...u32le( token ) ] ) });
			const moves = () => sent.filter( x => x.opcode === ITEM_MOVE_OPCODE );
			g.receive( attach( holy, 90 ), 0 );
			g.receive( castOpen( recovery, 91 ), 0 );
			g.receive( attach( recovery, 91 ), 0 );
			g.receive( { opcode: 0xb505, payload: Uint8Array.from( [ 1, ...u32le( 91 ), ...u32le( 0 ), 0 ] ) }, 1334 );
			g.receive( end( 91 ), 4000 );
			g.step( 5000, local );
			assert.equal( moves().length, 0, "do not switch while the buff is on cooldown" );
			if ( bless ) g.receive( attach( 10236, 96 ), ready - 100 );
			if ( cancelHoly ) g.receive( end( 90 ), ready );
			g.step( ready, local );
			assert.equal( moves().length, 1, "restore Rod for eligible cancelled buff" );
			g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, ready + 1 );
			g.step( ready + 2000, local );
			if ( cancelHoly ) g.step( ready + 2500, local );
			assert.deepEqual(
				pressedSkills( sent ).filter( id => id === holy || id === recovery ),
				cancelHoly ? [ holy, recovery ] : [ recovery ]
			);
			const recastAt = ready + (cancelHoly ? 2500 : 2000);
			g.receive( castOpen( recovery, 95 ), recastAt + 1 );
			g.receive( attach( recovery, 95 ), recastAt + 1 );
			g.receive(
				{ opcode: 0xb505, payload: Uint8Array.from( [ 1, ...u32le( 95 ), ...u32le( 0 ), 0 ] ) },
				recastAt + 1335
			);
			if ( bless ) g.receive( castClose( 95 ), recastAt + 2499 );
			g.step( recastAt + 2501, local );
			assert.equal( moves().length, 2, "restore Staff after the renewed aura's action window" );
			g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, recastAt + 2502 );
			g.step( recastAt + 4501, local );
			const last = pressedSkills( sent ).at( -1 );
			assert.ok( last === fire || last === ice, "the wizard resumes its attack list" );
			g.dispose();
		});
	}
}

test("mixed Cleric buffs and Life Turnover can use the configured attack staff mid-list", () => {
	const staff = 10981, rod = 11053, shield = 11413, holy = 10376, recovery = 10236, life = 8479, bless = 10207;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		known: [ holy, recovery, life, bless ],
		refs: [
			skillRef( holy, { actionMs: 500, admit: { weaponKinds: [ 15, 255 ] } } ),
			skillRef( recovery, { actionMs: 3000, admit: { weaponKinds: [ 15, 255 ] } } ),
			skillRef( life, {
				actionMs: 3666,
				admit: { weaponKinds: [ 11, 255 ], reqi: { all: false, pairs: [ [ 6, 11 ] ] } }
			} ),
			skillRef( bless, { actionMs: 2500, admit: { weaponKinds: [ 15, 255 ] } } )
		],
		items: [ { refObjId: staff, typeFlags: 0x5b2c }, { refObjId: rod, typeFlags: 0x7b2c }, {
			refObjId: shield,
			typeFlags: SHIELD_TYPE
		} ],
		equipped: [ { slot: 6, refObjId: rod, body: weaponBody( rod ) }, {
			slot: 13,
			refObjId: staff,
			body: weaponBody( staff )
		}, { slot: 14, refObjId: shield, body: weaponBody( shield ) } ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ staff, 0, rod, shield ].flatMap( u32le ) ) }, 0 );
	g.receive(
		macroReplay( {
			skillOn: 1,
			buff: [ holy, recovery, life, bless ].map( ( skill, slot ) => ({ slot, skill }) ),
			attack: []
		} ),
		0
	);
	const attach = ( skill, token, when ) =>
		g.receive( { opcode: 0xb419, payload: Uint8Array.from( [ LOCAL_GID, skill, token ].flatMap( u32le ) ) }, when );
	attach( holy, 90, 0 );
	attach( recovery, 91, 0 );
	const moves = () => sent.filter( x => x.opcode === ITEM_MOVE_OPCODE );
	g.step( 0, local );
	assert.equal( moves().length, 0, "do not cast Life Turnover and immediately lose it to the pending Cleric buff" );
	assert.deepEqual( pressedSkills( sent ), [ bless ], "skip the later phase's buff, not Bless Spell" );
	attach( bless, 92, 1 );
	g.step( 2500, local );
	assert.equal( moves().length, 1, "restore the attack Staff after Cleric buffs" );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, 2501 );
	g.step( 4500, local );
	g.step( 4501, local );
	assert.deepEqual( pressedSkills( sent ), [ bless, life ], "cast Life Turnover with Staff after Cleric buffs" );
	g.dispose();
});

test("Holy Spell retries the Rod equip after a temporary server cast lock", () => {
	const staff = 10981, rod = 11053, shield = 11413, holy = 10376, recovery = 10236, life = 8479, bless = 10207;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		known: [ holy, recovery, life, bless ],
		refs: [
			skillRef( holy, {
				actionMs: 500,
				cooldownMs: 60000,
				admit: { weaponKinds: [ 15, 255 ], replace: { category: 3, group: 672, rank: 2, states: 3289908 } }
			} ),
			skillRef( recovery, {
				admit: { weaponKinds: [ 15, 255 ], replace: { category: 3, group: 655, rank: 1, undecided: true } }
			} ),
			skillRef( life, { admit: { weaponKinds: [ 11, 255 ], reqi: { all: false, pairs: [ [ 6, 11 ] ] } } } ),
			skillRef( bless, { admit: { weaponKinds: [ 15, 255 ] } } )
		],
		items: [ { refObjId: staff, typeFlags: 0x5b2c }, { refObjId: rod, typeFlags: 0x7b2c }, {
			refObjId: shield,
			typeFlags: SHIELD_TYPE
		} ],
		equipped: [ { slot: 6, refObjId: staff, body: weaponBody( staff ) }, {
			slot: 13,
			refObjId: rod,
			body: weaponBody( rod )
		}, { slot: 14, refObjId: shield, body: weaponBody( shield ) } ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ staff, 0, rod, shield ].flatMap( u32le ) ) }, 0 );
	g.receive(
		macroReplay( {
			skillOn: 1,
			buff: [ holy, recovery, life, bless ].map( ( skill, slot ) => ({ slot, skill }) ),
			attack: []
		} ),
		0
	);
	for ( const [skill, token] of [ [ recovery, 91 ], [ life, 92 ], [ bless, 93 ] ] ) {
		g.receive( { opcode: 0xb419, payload: Uint8Array.from( [ LOCAL_GID, skill, token ].flatMap( u32le ) ) }, 0 );
	}
	const moves = () => sent.filter( x => x.opcode === ITEM_MOVE_OPCODE );
	g.step( 0, local );
	assert.equal( moves().length, 1 );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 6, 15, ...weaponBody( shield ) ) }, 0.5 );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 2, 0x34 ) }, 1 );
	g.step( 2, local );
	assert.equal( moves().length, 1, "honor swap backoff" );
	g.step( 2000, local );
	assert.equal( moves().length, 2, "same equipment must be retryable after a temporary refusal" );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, 2001 );
	g.step( 2002, local );
	assert.deepEqual(
		pressedSkills( sent ),
		[ holy ],
		"Holy Spell reaches the server with the confirmed Rod despite the Recovery aura"
	);
	g.dispose();
});

test("WizardCleric retries staff restoration after the server's temporary cast lock", () => {
	const staff = 10981, rod = 11053, recovery = 10235;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ recovery, ATTACK ],
		buffs: [ { slot: 0, skill: recovery } ],
		refs: [ skillRef( recovery, { actionMs: 100, cooldownMs: 60000, admit: { weaponKinds: [ 15, 255 ] } } ) ],
		attack: { admit: { weaponKinds: [ 11, 255 ] } },
		items: [ { refObjId: staff, typeFlags: 0x5b2c }, { refObjId: rod, typeFlags: 0x7b2c } ],
		equipped: [ { slot: 6, refObjId: rod, body: weaponBody( rod ) }, {
			slot: 13,
			refObjId: staff,
			body: weaponBody( staff )
		} ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ staff, 0, rod, 0 ].flatMap( u32le ) ) }, 0 );
	const moves = () =>
		sent.filter( x => x.opcode === ITEM_MOVE_OPCODE ).map( x => Array.from( x.payload ).slice( 1, 3 ) );
	g.step( 0, local );
	assert.deepEqual( pressedSkills( sent ), [ recovery ] );
	g.step( 500, local );
	assert.deepEqual( moves(), [ [ 13, 6 ] ] );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 2, 0x34 ) }, 501 );
	g.step( 510, local );
	assert.equal( moves().length, 1, "do not hammer a locked socket" );
	g.step( 2500, local );
	assert.deepEqual( moves(), [ [ 13, 6 ], [ 13, 6 ] ], "retry when the server lock can have cleared" );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, 2501 );
	g.step( 4500, local );
	assert.deepEqual( pressedSkills( sent ), [ recovery, ATTACK ] );
	g.dispose();
});

test("Warrior cancels single-target basic attacks before swapping to the buff weapon", () => {
	const tsword = 10980, rod = 11053, recovery = 10236, slash = 8801, basic = 12;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ recovery, slash ],
		buffs: [ { slot: 0, skill: recovery } ],
		attacks: [ { slot: 0, skill: slash } ],
		refs: [
			skillRef( basic, { basicAttack: true, actionMs: 1000 } ),
			skillRef( recovery, { actionMs: 100, cooldownMs: 60000, admit: { weaponKinds: [ 15, 255 ] } } ),
			skillRef( slash, { targetRequired: true, actionMs: 500, admit: { weaponKinds: [ 8, 255 ] } } )
		],
		items: [ { refObjId: tsword, typeFlags: 0x32c | 8 << 11 }, { refObjId: rod, typeFlags: 0x32c | 15 << 11 } ],
		equipped: [ { slot: 6, refObjId: tsword, body: weaponBody( tsword ) }, {
			slot: 13,
			refObjId: rod,
			body: weaponBody( rod )
		} ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ tsword, 0, rod, 0 ].flatMap( u32le ) ) }, 0 );
	const moves = () =>
		sent.filter( x => x.opcode === ITEM_MOVE_OPCODE ).map( x => Array.from( x.payload ).slice( 1, 3 ) );
	// Server holds a repeating basic attack on a single target (e.g. a Unique).
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 0 );
	g.receive( castOpen( basic, 91 ), 0 );
	g.step( 100, local );
	assert.equal( actionCancels( sent ).length, 1, "cancel the repeating basic attack before swapping" );
	assert.equal( moves().length, 0, "do not send the buff weapon move while the attack session is open" );
	assert.deepEqual( pressedSkills( sent ), [], "do not queue attack skills ahead of the pending buff swap" );
	g.step( 200, local );
	assert.equal( actionCancels( sent ).length, 1, "do not spam cancel while awaiting server release" );
	// Server clears the basic attack intent, then the final swing closes.
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, 210 );
	g.step( 220, local );
	assert.equal( moves().length, 0, "still wait for the final swing cast to close" );
	g.receive( castClose( 91 ), 250 );
	g.step( 260, local );
	assert.deepEqual( moves(), [ [ 13, 6 ] ], "equip buff weapon as soon as the session and swing clear" );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, 270 );
	g.step( 280, local );
	assert.deepEqual( pressedSkills( sent ), [ recovery ], "cast the buff on the confirmed buff weapon" );
	g.step( 800, local );
	assert.deepEqual( moves(), [ [ 13, 6 ], [ 13, 6 ] ], "restore the attack weapon after buffing" );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, 810 );
	g.step( 820, local );
	assert.deepEqual( pressedSkills( sent ), [ recovery, slash ], "resume attacking after restoring the weapon" );
	g.dispose();
});

test("Warrior cancels resumed basic attack after a committed skill rejects the first cancel", () => {
	const tsword = 10980, rod = 11053, recovery = 10236, slash = 8801;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ recovery, slash ],
		buffs: [ { slot: 0, skill: recovery } ],
		attacks: [ { slot: 0, skill: slash } ],
		refs: [
			skillRef( recovery, { actionMs: 100, cooldownMs: 60000, admit: { weaponKinds: [ 15, 255 ] } } ),
			skillRef( slash, { targetRequired: true, actionMs: 500, admit: { weaponKinds: [ 8, 255 ] } } )
		],
		items: [ { refObjId: tsword, typeFlags: 0x32c | 8 << 11 }, { refObjId: rod, typeFlags: 0x32c | 15 << 11 } ],
		equipped: [ { slot: 6, refObjId: tsword, body: weaponBody( tsword ) }, {
			slot: 13,
			refObjId: rod,
			body: weaponBody( rod )
		} ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ tsword, 0, rod, 0 ].flatMap( u32le ) ) }, 0 );
	const moves = () => sent.filter( x => x.opcode === ITEM_MOVE_OPCODE );
	// Committed skill is executing; server refuses cancel with NoticeActionState(1, 4).
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 0 );
	g.receive( castOpen( slash, 92 ), 0 );
	g.step( 100, local );
	assert.equal( actionCancels( sent ).length, 1 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 3, 1, 4 ) }, 110 );
	g.step( 200, local );
	assert.equal( actionCancels( sent ).length, 1, "wait while the committed skill finishes" );
	// Skill finishes and hands off to ResumeBasic via ReleaseActionState(1).
	g.receive( castClose( 92 ), 500 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 1 ) }, 500 );
	g.step( 510, local );
	assert.equal( actionCancels( sent ).length, 2, "cancel the resumed basic attack once handed off" );
	assert.equal( moves().length, 0 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, 520 );
	g.step( 530, local );
	assert.equal( moves().length, 1, "swap once the resumed basic attack releases" );
	g.dispose();
});

test("buff weapon swap recovers after exhausting temporary 0x34 cast-lock retries", () => {
	const tsword = 10980, rod = 11053, recovery = 10236, slash = 8801;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ recovery, slash ],
		buffs: [ { slot: 0, skill: recovery } ],
		attacks: [ { slot: 0, skill: slash } ],
		refs: [
			skillRef( recovery, { actionMs: 100, cooldownMs: 60000, admit: { weaponKinds: [ 15, 255 ] } } ),
			skillRef( slash, { targetRequired: true, actionMs: 500, admit: { weaponKinds: [ 8, 255 ] } } )
		],
		items: [ { refObjId: tsword, typeFlags: 0x32c | 8 << 11 }, { refObjId: rod, typeFlags: 0x32c | 15 << 11 } ],
		equipped: [ { slot: 6, refObjId: tsword, body: weaponBody( tsword ) }, {
			slot: 13,
			refObjId: rod,
			body: weaponBody( rod )
		} ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ tsword, 0, rod, 0 ].flatMap( u32le ) ) }, 0 );
	const moves = () => sent.filter( x => x.opcode === ITEM_MOVE_OPCODE );
	// Four consecutive 0x34 cast-lock refusals exhaust the immediate retry budget.
	for ( let attempt = 0; attempt < 4; attempt++ ) {
		const at = attempt * 2000;
		g.step( at, local );
		g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 2, 0x34 ) }, at + 1 );
	}
	assert.equal( moves().length, 4 );
	// Parked while locked: attacks still run instead of starving behind the lock.
	g.step( 8000, local );
	assert.equal( moves().length, 4, "stay parked until a server cast/session ends" );
	assert.deepEqual( pressedSkills( sent ), [ slash ], "attack still runs while swap is parked" );
	// Another player's cast closing nearby says nothing about this player's hands.
	g.receive( castOpen( slash, 98, OTHER_PLAYER_GID ), 8050 );
	g.receive( castClose( 98 ), 8400 );
	g.step( 20000, local );
	assert.equal( moves().length, 4, "another player's cast does not renew the retries" );
	// Server opens and closes that cast and releases the session: the buff swap must recover.
	g.receive( castOpen( slash, 99 ), 20050 );
	g.receive( castClose( 99 ), 20400 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, 20400 );
	g.step( 20500, local );
	assert.equal( moves().length, 5, "buff weapon swap recovers after cast close and session release" );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 13, 6, 0, 0, 0 ) }, 20510 );
	g.step( 20520, local );
	assert.equal( pressedSkills( sent ).at( -1 ), recovery, "buff casts once the swap lands" );
	g.dispose();
});

test("attack weapon restoration cancels an active action session instead of stalling", () => {
	const tsword = 10980, rod = 11053, recovery = 10236, slash = 8801;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ recovery, slash ],
		buffs: [ { slot: 0, skill: recovery } ],
		attacks: [ { slot: 0, skill: slash } ],
		refs: [
			skillRef( recovery, { actionMs: 100, cooldownMs: 60000, admit: { weaponKinds: [ 15, 255 ] } } ),
			skillRef( slash, { targetRequired: true, actionMs: 500, admit: { weaponKinds: [ 8, 255 ] } } )
		],
		items: [ { refObjId: tsword, typeFlags: 0x32c | 8 << 11 }, { refObjId: rod, typeFlags: 0x32c | 15 << 11 } ],
		equipped: [ { slot: 6, refObjId: rod, body: weaponBody( rod ) }, {
			slot: 13,
			refObjId: tsword,
			body: weaponBody( tsword )
		} ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ tsword, 0, rod, 0 ].flatMap( u32le ) ) }, 0 );
	g.receive( { opcode: 0xb419, payload: Uint8Array.from( [ LOCAL_GID, recovery, 95 ].flatMap( u32le ) ) }, 0 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 0 );
	const moves = () => sent.filter( x => x.opcode === ITEM_MOVE_OPCODE );
	g.step( 100, local );
	assert.equal( actionCancels( sent ).length, 1, "cancel active session before restoring attack weapon" );
	assert.equal( moves().length, 0 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, 110 );
	g.step( 120, local );
	assert.equal( moves().length, 1, "restore attack weapon once session releases" );
	g.dispose();
});

/*
================
warriorWorld

A two-handed sword attacks, a rod in the bag holds the due buff.
================
*/
function warriorWorld() {
	const tsword = 10980, rod = 11053, recovery = 10236, slash = 8801;
	const world = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ recovery, slash ],
		buffs: [ { slot: 0, skill: recovery } ],
		attacks: [ { slot: 0, skill: slash } ],
		refs: [
			skillRef( recovery, { actionMs: 100, cooldownMs: 60000, admit: { weaponKinds: [ 15, 255 ] } } ),
			skillRef( slash, { targetRequired: true, actionMs: 500, admit: { weaponKinds: [ 8, 255 ] } } )
		],
		items: [ { refObjId: tsword, typeFlags: 0x32c | 8 << 11 }, { refObjId: rod, typeFlags: 0x32c | 15 << 11 } ],
		equipped: [ { slot: 6, refObjId: tsword, body: weaponBody( tsword ) }, {
			slot: 13,
			refObjId: rod,
			body: weaponBody( rod )
		} ]
	} );
	world.g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ tsword, 0, rod, 0 ].flatMap( u32le ) ) }, 0 );
	return { ...world, slash, moves: () => world.sent.filter( x => x.opcode === ITEM_MOVE_OPCODE ).length };
}

test("a due buff swap waits for a pickup asked for by hand", () => {
	const { sent, g, local, monster, moves } = warriorWorld();
	const item = { ...monster, gid: 7, kind: /** @type {const} */ ("ground-item"), name: "gold" };
	assert.ok( g.command( { kind: "pickup", gid: item.gid }, 0, item, local ) );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 10 );
	g.step( 100, local );
	assert.deepEqual( [ actionCancels( sent ).length, moves() ], [ 0, 0 ], "the pickup is not cancelled" );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 0 ) }, 200 );
	g.step( 220, local );
	assert.deepEqual( [ actionCancels( sent ).length, moves() ], [ 0, 1 ], "the swap follows its end" );
	g.dispose();
});

test("a due buff swap waits for a pressed skill that has not started", () => {
	const { sent, g, local, monster, slash, moves } = warriorWorld();
	// The row names no targets, so the client predicts no run-up for it.
	assert.ok( g.command( { kind: "skill", skillId: slash, gid: monster.gid }, 0, { ...monster, x: 200 }, local ) );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 1 ) }, 10 );
	g.step( 100, local );
	assert.deepEqual( [ actionCancels( sent ).length, moves() ], [ 0, 0 ], "the run-up is not cancelled" );
	// The skill lands and hands over to the basic attack, which may be stopped.
	g.receive( castOpen( slash, 93 ), 200 );
	g.receive( castClose( 93 ), 700 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 1 ) }, 700 );
	g.step( 720, local );
	assert.equal( actionCancels( sent ).length, 1, "the basic attack that follows is stopped" );
	g.dispose();
});

test("a refused swap leaves a command queued behind the front one alone", () => {
	const { sent, g, local, moves } = warriorWorld();
	g.step( 0, local );
	assert.equal( moves(), 1 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 2 ) }, 10 );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 2, 0x34 ) }, 20 );
	assert.equal( actionCancels( sent ).length, 0, "a cancel would drop the queued command" );
	g.dispose();
});

test("Fire Shield can borrow the attack shield while the buff bow is worn", () => {
	const blade = 150, bow = 151, shield = 152, fire = 153;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		known: [ fire ],
		buffs: [ { slot: 0, skill: fire } ],
		refs: [ skillRef( fire, {
			actionMs: 100,
			admit: {
				weaponKinds: [ 255, 255 ],
				reqi: { all: false, pairs: [ [ 4, 1 ] ] }
			}
		} ) ],
		items: [ { refObjId: blade, typeFlags: 0x1b2c }, { refObjId: bow, typeFlags: 0x332c }, {
			refObjId: shield,
			typeFlags: SHIELD_TYPE
		} ],
		equipped: [ { slot: 6, refObjId: bow, body: weaponBody( bow ) }, {
			slot: 14,
			refObjId: shield,
			body: weaponBody( shield )
		}, { slot: 15, refObjId: blade, body: weaponBody( blade ) } ]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ blade, shield, bow, 0 ].flatMap( u32le ) ) }, 0 );
	g.step( 0, local );
	const moves = () =>
		sent.filter( x => x.opcode === ITEM_MOVE_OPCODE ).map( x => Array.from( x.payload ).slice( 1, 3 ) );
	assert.deepEqual( moves(), [ [ 14, 7 ] ], "only the shield is needed for Fire Shield" );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 14, 7, 0, 0, 1, 0, 6, 16, 0, 0 ) }, 1 );
	g.step( 2000, local );
	assert.equal( sent.filter( x => x.opcode === SKILL_PRESS_OPCODE ).length, 1 );
	g.step( 2500, local );
	assert.deepEqual( moves(), [ [ 14, 7 ], [ 15, 6 ] ], "restore Blade without swapping the already equipped shield" );
	g.dispose();
});

test("the worker casts the buff only with the row on and Auto-Skills ON", () => {
	for (
		const [setup, casts] of /** @type {const} */ ([
			[ { row: true, skillOn: 1 }, 1 ],
			[ { row: false, skillOn: 1 }, 0 ],
			[ { row: true, skillOn: 0 }, 0 ]
		])
	) {
		const { sent, g, local } = macroWorld( setup );
		g.step( 0, local );
		const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
		assert.equal( presses.length, casts, JSON.stringify( setup ) );
		if ( casts ) {
			const view = new DataView(
				presses[0].payload.buffer,
				presses[0].payload.byteOffset,
				presses[0].payload.byteLength
			);
			assert.equal( view.getUint32( 2, true ), BUFF );
		}
		g.dispose();
	}
});

test("after the buff list finishes, a selected monster receives the attack skill", () => {
	const { sent, g, local } = macroWorld( { row: true, skillOn: 1, selectMonster: true } );
	g.step( 0, local );
	assert.equal( sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE ).length, 1, "buff first" );
	g.step( 500, local );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	assert.equal( presses.length, 2, "attack after the buff re-arm" );
	const view = new DataView(
		presses[1].payload.buffer,
		presses[1].payload.byteOffset,
		presses[1].payload.byteLength
	);
	assert.equal( view.getUint32( 2, true ), ATTACK );
	g.dispose();
});

/*
================
castOpen

The server's 0xB245 cast-open frame: accepted, skill, caster, token, target.
================
*/
/**
 * @param {number} skill
 * @param {number} token
 * @param {number} [caster]
 */
function castOpen( skill, token, caster = LOCAL_GID ) {
	const payload = new Uint8Array( 19 );
	const v = new DataView( payload.buffer );
	payload[0] = 1;
	v.setUint32( 2, skill, true );
	v.setUint32( 6, caster, true );
	v.setUint32( 10, token, true );
	v.setUint32( 14, MONSTER_GID, true );
	return { opcode: 0xb245, payload };
}

/*
================
castClose
================
*/
/** @param {number} token */
function castClose( token ) {
	return { opcode: 0xb505, payload: Uint8Array.from( [ 2, 0, ...u32le( token ) ] ) };
}

/*
================
pressedSkills
================
*/
/** @param {{ opcode: number, payload: Uint8Array }[]} sent */
function pressedSkills( sent ) {
	return sent
		.filter( frame =>
			frame.opcode === SKILL_PRESS_OPCODE && frame.payload.byteLength >= 6 &&
			frame.payload[0] === 1 && frame.payload[1] === 4
		)
		.map( frame =>
			new DataView( frame.payload.buffer, frame.payload.byteOffset, frame.payload.byteLength )
				.getUint32( 2, true )
		);
}

/*
================
actionCancels
================
*/
/** @param {{ opcode: number, payload: Uint8Array }[]} sent */
function actionCancels( sent ) {
	return sent.filter( frame =>
		frame.opcode === SKILL_PRESS_OPCODE && frame.payload.byteLength === 1 && frame.payload[0] === 2
	);
}

test("the attack step presses through a resumed normal swing (open basic cast)", () => {
	const BASIC = 12;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ BUFF, ATTACK, BASIC ],
		refs: [ skillRef( BASIC, { basicAttack: true, actionMs: 780 } ) ],
		attack: { admit: REPLACE_ADMIT }
	} );
	g.receive( macroReplay( { skillOn: 1, buff: [], attack: [ { slot: 0, skill: ATTACK } ] } ), 0 );
	sent.length = 0;
	// ContinueBasicAttack: the server resumes the weapon's basic attack after
	// a combo stage and queues a skill pressed meanwhile for the swing's close.
	g.receive( castOpen( BASIC, 9 ), 100 );
	g.step( 100, local );
	assert.deepEqual( pressedSkills( sent ), [ ATTACK ], "a normal swing must not starve the attack step" );
	g.dispose();
});

/*
================
orderedWorld

A world whose attack list is [FIRST, SECOND, THIRD], every row with a
replacement descriptor (its press reads unknown while the caster's own cast
runs) and a real cooldown, a monster already selected.
================
*/
const FIRST = 21;
const SECOND = 22;
const THIRD = 23;
/** @param {number[]} [attack] @param {object} [admit] */
function orderedWorld( attack = [ FIRST, SECOND, THIRD ], admit = REPLACE_ADMIT ) {
	const rows = [ FIRST, SECOND, THIRD ].map( id =>
		skillRef( id, { targetRequired: true, actionMs: 1000, cooldownMs: 8000, admit } )
	);
	const world = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		known: [ BUFF, ATTACK, FIRST, SECOND, THIRD ],
		refs: rows
	} );
	world.g.receive(
		macroReplay( { skillOn: 1, buff: [], attack: attack.map( ( skill, slot ) => ({ slot, skill }) ) } ),
		0
	);
	world.sent.length = 0;
	return world;
}

test("a skipped entry costs no time: the next usable entry is pressed in the same tick", () => {
	const UNLEARNED = 99;
	const { sent, g, local } = orderedWorld( [ UNLEARNED, FIRST, SECOND ] );
	g.step( 0, local );
	assert.deepEqual( pressedSkills( sent ), [ FIRST ], "the unusable first entry is passed over at once" );
	g.dispose();
});

test("skipping several attack slots does not repeat the buff pass between them", () => {
	const attack = [ 101, 102, 103, 104, ATTACK ].map( ( skill, slot ) => ({ skill, slot }) );
	const buff = [ 201, 202, 203, 204 ].map( ( skill, slot ) => ({ skill, slot }) );
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		attacks: attack,
		buffs: buff
	} );
	g.step( 100, local );
	assert.deepEqual( pressedSkills( sent ), [ ATTACK ] );
	g.dispose();
});

test("an accepted queued strike without a replacement descriptor holds the back slot", () => {
	const { sent, g, local } = orderedWorld( undefined, { weaponKinds: [ 255, 255 ] } );
	g.step( 100, local );
	g.receive( castOpen( FIRST, 9 ), 110 );
	g.step( 1100, local );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 1, 2 ) }, 1110 );
	g.step( 2100, local );
	assert.deepEqual( pressedSkills( sent ), [ FIRST, SECOND ], "THIRD cannot replace server-queued SECOND" );
	g.receive( castClose( 9 ), 2200 );
	g.receive( { opcode: 0xb2cd, payload: Uint8Array.of( 2, 1 ) }, 2200 );
	g.receive( castOpen( SECOND, 10 ), 2200 );
	g.step( 2201, local );
	assert.deepEqual( pressedSkills( sent ), [ FIRST, SECOND, THIRD ] );
	g.dispose();
});

test("a refused queued attack advances to the next entry without waiting for an action time", () => {
	const { sent, g, local } = orderedWorld();
	g.step( 100, local );
	// The front skill is open; the next press waits in GameWorld's back slot.
	g.receive( castOpen( FIRST, 9 ), 110 );
	g.step( 1100, local );
	// queueObjectAction refuses a queued press it cannot admit and answers
	// {2, code}; the running action stays and the slot is free again.
	g.receive( { opcode: 0xb245, payload: Uint8Array.of( 2, 4 ) }, 1110 );
	g.step( 1111, local );
	assert.deepEqual( pressedSkills( sent ), [ FIRST, SECOND, THIRD ] );
	g.dispose();
});

test("a lone attack the server keeps refusing is pressed at the loop's pace, not the answers'", () => {
	const { sent, g, local } = orderedWorld( [ FIRST ] );
	// The server answers every press within 40 ms: refused, for two seconds.
	for ( let now = 100; now < 2100; now += 40 ) {
		g.step( now, local );
		g.receive( { opcode: 0xb245, payload: Uint8Array.of( 2, 4 ) }, now + 20 );
	}
	const presses = pressedSkills( sent ).length;
	assert.ok( presses >= 3 && presses <= 6, `${presses} presses in two seconds` );
	g.dispose();
});

test("attacks press in list order, one queued behind a running skill cast at a time", () => {
	const { sent, g, local } = orderedWorld();
	g.step( 0, local );
	assert.deepEqual( pressedSkills( sent ), [ FIRST ], "first entry first" );

	// FIRST's cast is open (a chain or combo): the server queues one press
	// behind it and starts it with no basic swing in between.
	g.receive( castOpen( FIRST, 9 ), 100 );
	sent.length = 0;
	for ( let t = 200; t <= 1400; t += 100 ) g.step( t, local );
	assert.deepEqual( pressedSkills( sent ), [ SECOND ], "the next entry is queued once, not replaced" );

	// SECOND stays queued while FIRST runs: no further press replaces it.
	sent.length = 0;
	for ( let t = 1500; t <= 4000; t += 100 ) g.step( t, local );
	assert.deepEqual( pressedSkills( sent ), [], "the queued entry holds the attack step" );

	// FIRST closes, SECOND starts: the third entry follows in order.
	g.receive( castClose( 9 ), 4100 );
	g.receive( castOpen( SECOND, 10 ), 4100 );
	sent.length = 0;
	for ( let t = 4200; t <= 6000; t += 100 ) g.step( t, local );
	assert.deepEqual( pressedSkills( sent ), [ THIRD ] );
	g.dispose();
});

test("an attack whose weapon gate fails is not queued behind a running cast", () => {
	const wrongWeapon = { weaponKinds: [ 3, 3 ], replace: REPLACE_ADMIT.replace };
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		selectMonster: true,
		attack: { admit: wrongWeapon }
	} );
	g.receive( macroReplay( { skillOn: 1, buff: [], attack: [ { slot: 0, skill: ATTACK } ] } ), 0 );
	g.receive( castOpen( BUFF, 9 ), 100 );
	sent.length = 0;
	for ( let t = 200; t <= 600; t += 100 ) g.step( t, local );
	assert.deepEqual( pressedSkills( sent ), [], "a press the weapon would refuse is never queued" );
	g.dispose();
});
test("a clicked monster is enough for the attack step, even before its select grant", () => {
	const { sent, g, local, monster } = macroWorld( { row: true, skillOn: 1 } );
	// Attack-only list so the buff step does not consume the tick.
	g.receive( macroReplay( { skillOn: 1, buff: [], attack: [ { slot: 0, skill: ATTACK } ] } ), 0 );
	// Pending select only: no 0xB45A. selectionIntent still names the click.
	g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
	sent.length = 0;
	g.step( 0, local );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	assert.equal( presses.length, 1, "attack fires from selectionIntent" );
	const view = new DataView(
		presses[0].payload.buffer,
		presses[0].payload.byteOffset,
		presses[0].payload.byteLength
	);
	assert.equal( view.getUint32( 2, true ), ATTACK );
	g.dispose();
});

test("an attack with admit.replace still fires while a non-replace buff is attached", () => {
	const replace = {
		category: 3,
		group: 40,
		rank: 1,
		states: 0,
		ovl2: 0,
		cbuf: false,
		undecided: false
	};
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const monster = {
		gid: MONSTER_GID,
		refObjId: 2000,
		kind: /** @type {const} */ ("monster"),
		name: "mob",
		regionId: 257,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	entities.set( MONSTER_GID, monster );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ BUFF, ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( BUFF, { actionMs: 100 } ),
			skillRef( ATTACK, {
				targetRequired: true,
				actionMs: 100,
				admit: { weaponKinds: [ 0xff, 0xff ], replace }
			} )
		]
	} );
	g.worldReady();
	g.seed( monster );
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( { skillOn: 1, buff: [], attack: [ { slot: 0, skill: ATTACK } ] } ),
		0
	);
	// A live buff with no replace descriptor must not make DecideReplacement
	// return "undecided effect" and starve the attack step.
	g.receive(
		{ opcode: 0xb419, payload: Uint8Array.from( [ ...u32le( LOCAL_GID ), ...u32le( BUFF ), ...u32le( 77 ) ] ) },
		0
	);
	g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
	const grant = new Uint8Array( 11 );
	grant[0] = 1;
	new DataView( grant.buffer ).setUint32( 1, MONSTER_GID, true );
	g.receive( { opcode: 0xb45a, payload: grant }, 0 );
	sent.length = 0;
	g.step( 0, local );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	assert.equal( presses.length, 1, "attack fires beside a non-replace buff" );
	const view = new DataView(
		presses[0].payload.buffer,
		presses[0].payload.byteOffset,
		presses[0].payload.byteLength
	);
	assert.equal( view.getUint32( 2, true ), ATTACK );
	g.dispose();
});

test("macroBuffAlreadyOn matches exact id, skill group, and replace group", () => {
	const replace = { category: 1, group: 40, rank: 1, states: 0, ovl2: 0, cbuf: false, undecided: false };
	const catalog = [
		{ id: BUFF, group: 100, replace },
		{ id: BUFF + 1, group: 100, replace },
		{ id: BUFF + 2, group: 200, replace: { ...replace, group: 41 } }
	];
	assert.equal( loop.macroBuffAlreadyOn( catalog[0], [ { skill: BUFF } ], catalog ), true );
	assert.equal(
		loop.macroBuffAlreadyOn( catalog[0], [ { skill: BUFF + 1 } ], catalog ),
		true,
		"same skilldata group"
	);
	assert.equal(
		loop.macroBuffAlreadyOn( catalog[0], [ { skill: BUFF + 2 } ], catalog ),
		false,
		"other replace group"
	);
	assert.equal(
		loop.macroBuffAlreadyOn(
			{ id: BUFF, group: 999, replace },
			[ { skill: BUFF + 2 } ],
			[ { id: BUFF, group: 999, replace }, { id: BUFF + 2, group: 200, replace } ]
		),
		true,
		"same SkillUiReplace group across different skill ids"
	);
	assert.equal( loop.macroBuffAlreadyOn( catalog[0], [], catalog ), false );
	assert.equal(
		loop.macroBuffAlreadyOn(
			catalog[0],
			[ { skill: BUFF, remainingMs: 1000, receivedAtMs: 0 } ],
			catalog,
			1000
		),
		false,
		"exhausted UI timer is not already-on"
	);
	assert.equal(
		loop.macroBuffAlreadyOn(
			catalog[0],
			[ { skill: BUFF, remainingMs: 1000, receivedAtMs: 0 } ],
			catalog,
			999
		),
		true,
		"timer still running counts as on"
	);
});

test("macroBuffAlreadyOn treats shared overlap states as already on (Healing Cycle / Healing Orbit)", () => {
	const healCycle = {
		id: 10173,
		group: 649,
		replace: { category: 3, group: 649, states: 36, ovl2: 0, cbuf: false }
	};
	const healOrbit = {
		id: 10189,
		group: 650,
		replace: { category: 3, group: 650, states: 36, ovl2: 0, cbuf: false }
	};
	const manaCycle = {
		id: 25015,
		group: 851,
		replace: { category: 3, group: 851, states: 37, ovl2: 0, cbuf: false }
	};
	const ovl2Sibling = {
		id: 25034,
		group: 852,
		replace: { category: 3, group: 852, states: 0, ovl2: 37 << 8, cbuf: false }
	};
	const ignoredState = {
		id: 30001,
		group: 901,
		replace: { category: 3, group: 901, states: 0x1d | (0x23 << 8), ovl2: 0, cbuf: false }
	};
	const otherIgnored = {
		id: 30002,
		group: 902,
		replace: { category: 3, group: 902, states: 0x1d | (0x23 << 8), ovl2: 0, cbuf: false }
	};
	const cbufSkill = {
		id: 30003,
		group: 903,
		replace: { category: 3, group: 903, states: 36, ovl2: 0, cbuf: true }
	};
	const catalog = [ healCycle, healOrbit, manaCycle, ovl2Sibling, ignoredState, otherIgnored, cbufSkill ];

	assert.equal( loop.macroBuffAlreadyOn( healOrbit, [ { skill: healCycle.id } ], catalog ), true );
	assert.equal( loop.macroBuffAlreadyOn( healCycle, [ { skill: healOrbit.id } ], catalog ), true );
	assert.equal( loop.macroBuffAlreadyOn( manaCycle, [ { skill: healCycle.id } ], catalog ), false );
	assert.equal( loop.macroBuffAlreadyOn( ovl2Sibling, [ { skill: manaCycle.id } ], catalog ), true );
	assert.equal( loop.macroBuffAlreadyOn( otherIgnored, [ { skill: ignoredState.id } ], catalog ), false );
	assert.equal( loop.macroBuffAlreadyOn( healOrbit, [ { skill: cbufSkill.id } ], catalog ), false );
	assert.equal( loop.macroBuffAlreadyOn( cbufSkill, [ { skill: healCycle.id } ], catalog ), false );
	assert.equal(
		loop.macroBuffAlreadyOn(
			healOrbit,
			[ { skill: healCycle.id, remainingMs: 16000, receivedAtMs: 0 } ],
			catalog,
			16000
		),
		false,
		"exhausted UI timer allows casting the sibling"
	);
});

test("macroBuffAlreadyOn leaves an undecided sibling on a shared state to the server", () => {
	// Two scans of one dttp kind share state 47, and the server lets the caster renew one with the other.
	const row = ( id, group, undecided ) => ({
		id,
		group,
		replace: { category: 3, group, states: 47, ovl2: 0, cbuf: false, undecided }
	});
	const scan = row( 1, 847, true ), betterScan = row( 2, 972, true ), decided = row( 3, 973, false );
	const catalog = [ scan, betterScan, decided ];
	assert.equal( loop.macroBuffAlreadyOn( betterScan, [ { skill: scan.id } ], catalog ), false );
	assert.equal( loop.macroBuffAlreadyOn( decided, [ { skill: scan.id } ], catalog ), false );
	assert.equal( loop.macroBuffAlreadyOn( betterScan, [ { skill: betterScan.id } ], catalog ), true );
});

test("SRO Macro does not trigger Healing Cycle and Healing Orbit back-to-back", () => {
	const hrd = 10236;
	const cycle = 10173;
	const orbit = 10189;
	const makeRefs = () => [
		skillRef( hrd, {
			actionMs: 100,
			group: 655,
			admit: {
				weaponKinds: [ 255, 255 ],
				replace: { category: 3, group: 655, rank: 1, states: 0x5900003c, ovl2: 0, cbuf: false, undecided: true }
			}
		} ),
		skillRef( cycle, {
			actionMs: 100,
			group: 649,
			targetRequired: true,
			targetSelf: true,
			targets: 1 | 16 | 32,
			effectDurationMs: 16000,
			admit: {
				weaponKinds: [ 255, 255 ],
				replace: { category: 3, group: 649, rank: 1, states: 36, ovl2: 0, cbuf: false, undecided: false }
			}
		} ),
		skillRef( orbit, {
			actionMs: 100,
			group: 650,
			effectDurationMs: 16000,
			admit: {
				weaponKinds: [ 255, 255 ],
				replace: { category: 3, group: 650, rank: 1, states: 36, ovl2: 0, cbuf: false, undecided: false }
			}
		} )
	];

	for ( const [first, second] of [ [ cycle, orbit ], [ orbit, cycle ] ] ) {
		const { sent, g, local } = macroWorld( {
			row: true,
			skillOn: 1,
			selectMonster: true,
			known: [ hrd, cycle, orbit, ATTACK ],
			buffs: [ { slot: 0, skill: hrd }, { slot: 1, skill: first }, { slot: 2, skill: second } ],
			refs: makeRefs()
		} );
		// Holy Recovery Division is already active (undecided: true).
		g.receive(
			{ opcode: 0xb419, payload: Uint8Array.from( [ ...u32le( LOCAL_GID ), ...u32le( hrd ), ...u32le( 501 ) ] ) },
			0
		);
		sent.length = 0;

		g.step( 100, local );
		assert.deepEqual( pressedSkills( sent ), [ first ], "casts the first heal-over-time buff" );
		g.receive(
			{
				opcode: 0xb419,
				payload: Uint8Array.from( [ ...u32le( LOCAL_GID ), ...u32le( first ), ...u32le( 502 ) ] )
			},
			150
		);
		sent.length = 0;

		for ( let t = 700; t <= 4000; t += 100 ) g.step( t, local );
		const skillsAfter = pressedSkills( sent );
		assert.equal( skillsAfter.includes( second ), false, "must not cast sibling heal-over-time buff" );
		assert.equal( skillsAfter.includes( first ), false, "must not recast active heal-over-time buff" );
		assert.ok( skillsAfter.includes( ATTACK ), "proceeds directly to attack" );

		// Close the attack cast and retire the active heal-over-time instance.
		g.receive( castOpen( ATTACK, 503 ), 4050 );
		g.receive( castClose( 503 ), 4090 );
		g.receive( { opcode: 0xb6a0, payload: Uint8Array.from( [ 1, ...u32le( 502 ) ] ) }, 4100 );
		sent.length = 0;
		for ( let t = 4200; t <= 6000; t += 100 ) g.step( t, local );
		assert.ok(
			pressedSkills( sent ).includes( first ),
			`recasts ${first} once retired (got ${JSON.stringify( pressedSkills( sent ) )})`
		);
		g.dispose();
	}
});

test("an already-applied buff is not re-pressed after a monster is selected", () => {
	const { sent, g, local, monster } = macroWorld( { row: true, skillOn: 1, selectMonster: true } );
	g.receive(
		{ opcode: 0xb419, payload: Uint8Array.from( [ ...u32le( LOCAL_GID ), ...u32le( BUFF ), ...u32le( 77 ) ] ) },
		0
	);
	sent.length = 0;
	for ( let t = 0; t <= 4000; t += 100 ) g.step( t, local );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	assert.ok( presses.length >= 1, "attack still fires" );
	for ( const frame of presses ) {
		const view = new DataView( frame.payload.buffer, frame.payload.byteOffset, frame.payload.byteLength );
		assert.equal( view.getUint32( 2, true ), ATTACK, "the live buff must not be re-pressed" );
	}
	g.dispose();
});

test("a buff is re-pressed after its attached effect ends (Grass Walk)", () => {
	const { sent, g, local } = macroWorld( { row: true, skillOn: 1, selectMonster: false } );
	g.receive(
		{ opcode: 0xb419, payload: Uint8Array.from( [ ...u32le( LOCAL_GID ), ...u32le( BUFF ), ...u32le( 77 ) ] ) },
		0
	);
	sent.length = 0;
	for ( let t = 0; t <= 2000; t += 100 ) g.step( t, local );
	assert.equal(
		sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE ).length,
		0,
		"live buff is not re-pressed"
	);
	// 0xb6a0 tears the token down â€” the macro must cast again (native 00abd630).
	g.receive( { opcode: 0xb6a0, payload: Uint8Array.from( [ 1, ...u32le( 77 ) ] ) }, 2100 );
	sent.length = 0;
	for ( let t = 2200; t <= 5000; t += 100 ) g.step( t, local );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	assert.ok( presses.length >= 1, "buff re-pressed after expiry" );
	const view = new DataView(
		presses[0].payload.buffer,
		presses[0].payload.byteOffset,
		presses[0].payload.byteLength
	);
	assert.equal( view.getUint32( 2, true ), BUFF );
	g.dispose();
});

test("a buff is re-pressed when its UI timer hits 0 before 0xb6a0 (Grass Walk)", () => {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ BUFF, ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( BUFF, { actionMs: 100, effectDurationMs: 1500 } ),
			skillRef( ATTACK, { targetRequired: true, actionMs: 100 } )
		]
	} );
	g.worldReady();
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( { skillOn: 1, buff: [ { slot: 0, skill: BUFF } ], attack: [] } ),
		0
	);
	g.receive(
		{ opcode: 0xb419, payload: Uint8Array.from( [ ...u32le( LOCAL_GID ), ...u32le( BUFF ), ...u32le( 77 ) ] ) },
		0
	);
	sent.length = 0;
	for ( let t = 0; t <= 1400; t += 100 ) g.step( t, local );
	assert.equal(
		sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE ).length,
		0,
		"timer still running"
	);
	// Authoritative instance is still held (no 0xb6a0); the UI timer is done.
	sent.length = 0;
	for ( let t = 1500; t <= 4000; t += 100 ) g.step( t, local );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	assert.ok( presses.length >= 1, "rebuff at exhausted UI timer" );
	const view = new DataView(
		presses[0].payload.buffer,
		presses[0].payload.byteOffset,
		presses[0].payload.byteLength
	);
	assert.equal( view.getUint32( 2, true ), BUFF );
	g.dispose();
});

test("a buff whose attached effect is a sibling skill id is not re-pressed", () => {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const monster = {
		gid: MONSTER_GID,
		refObjId: 2000,
		kind: /** @type {const} */ ("monster"),
		name: "mob",
		regionId: 257,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	entities.set( MONSTER_GID, monster );
	const sibling = BUFF + 5;
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ BUFF, sibling, ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( BUFF, { actionMs: 100, group: 100 } ),
			skillRef( sibling, { actionMs: 100, group: 100 } ),
			skillRef( ATTACK, { targetRequired: true, actionMs: 100 } )
		]
	} );
	g.worldReady();
	g.seed( monster );
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( {
			skillOn: 1,
			buff: [ { slot: 0, skill: BUFF } ],
			attack: [ { slot: 0, skill: ATTACK } ]
		} ),
		0
	);
	g.receive(
		{ opcode: 0xb419, payload: Uint8Array.from( [ ...u32le( LOCAL_GID ), ...u32le( sibling ), ...u32le( 88 ) ] ) },
		0
	);
	g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
	const grant = new Uint8Array( 11 );
	grant[0] = 1;
	new DataView( grant.buffer ).setUint32( 1, MONSTER_GID, true );
	g.receive( { opcode: 0xb45a, payload: grant }, 0 );
	sent.length = 0;
	for ( let t = 0; t <= 4000; t += 100 ) g.step( t, local );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	assert.ok( presses.length >= 1, "attack still fires" );
	for ( const frame of presses ) {
		const view = new DataView( frame.payload.buffer, frame.payload.byteOffset, frame.payload.byteLength );
		assert.equal( view.getUint32( 2, true ), ATTACK, "sibling-group buff must not be re-pressed" );
	}
	g.dispose();
});

test("Weapon admits socket-6 gear and Shield admits socket-7; potions never bind", () => {
	assert.equal( loop.macroGearAdmits( "weapon", WEAPON_TYPE ), true );
	assert.equal( loop.macroGearAdmits( "weapon", SHIELD_TYPE ), false );
	assert.equal( loop.macroGearAdmits( "shield", SHIELD_TYPE ), true );
	assert.equal( loop.macroGearAdmits( "shield", WEAPON_TYPE ), false );
	assert.equal( loop.macroGearAdmits( "weapon", CONSUMABLE_TYPE ), false );
});

test("macroSkillWantSwap equips the bound bag weapon then the shield", () => {
	const flags = codec.withMacroGearSlot(
		codec.withMacroGearSlot( codec.defaultMacroSettings().skillFlags, "weapon", 14 ),
		"shield",
		15
	);
	assert.deepEqual(
		loop.macroSkillWantSwap( flags, [
			{ slot: 14, typeFlags: WEAPON_TYPE },
			{ slot: 15, typeFlags: SHIELD_TYPE }
		] ),
		{ kind: "inventory-move", source: 14, destination: 6, quantity: 0, activation: true }
	);
	assert.deepEqual(
		loop.macroSkillWantSwap( flags, [ { slot: 15, typeFlags: SHIELD_TYPE } ] ),
		{ kind: "inventory-move", source: 15, destination: 7, quantity: 0, activation: true }
	);
	assert.equal( loop.macroSkillWantSwap( flags, [] ), null );
	assert.equal(
		loop.macroSkillWantSwap( [ 0, 0, 5, 0 ], [ { slot: 5, typeFlags: WEAPON_TYPE } ] ),
		null,
		"equipment sockets are outside the 0x0d..0x6f bind range"
	);
});

test("68ede0 equips weapon or shield from either bind slot (restore after shield buff)", () => {
	const flags = codec.withMacroGearSlot(
		codec.withMacroGearSlot( codec.defaultMacroSettings().skillFlags, "weapon", 14 ),
		"shield",
		15
	);
	assert.deepEqual(
		loop.macroSkillSwapCandidates( flags, [
			{ slot: 14, typeFlags: WEAPON_TYPE, refObjId: WEAPON_REF },
			{ slot: 15, typeFlags: SHIELD_TYPE, refObjId: 99 }
		] ),
		[
			{ kind: "inventory-move", source: 14, destination: 6, quantity: 0, activation: true },
			{ kind: "inventory-move", source: 15, destination: 7, quantity: 0, activation: true }
		]
	);
	// After a shield cast the primary often sits in the Shield bind slot.
	assert.deepEqual(
		loop.macroSkillSwapCandidates( flags, [
			{ slot: 15, typeFlags: WEAPON_TYPE, refObjId: WEAPON_REF }
		] ),
		[ { kind: "inventory-move", source: 15, destination: 6, quantity: 0, activation: true } ],
		"weapon in the Shield bind is re-equipped (native 68ede0)"
	);
	// A shield that landed in the Weapon bind is still shield-class â†’ socket 7.
	assert.deepEqual(
		loop.macroSkillSwapCandidates(
			codec.withMacroGearSlot( codec.defaultMacroSettings().skillFlags, "weapon", 14 ),
			[ { slot: 14, typeFlags: SHIELD_TYPE, refObjId: 99 } ]
		),
		[ { kind: "inventory-move", source: 14, destination: 7, quantity: 0, activation: true } ]
	);
});

test("an already worn attack weapon satisfies its binding even with a bag duplicate", () => {
	const settings = codec.withMacroGearRef( codec.defaultMacroSettings(), "attack", "weapon", WEAPON_REF );
	const worn = { slot: 6, refObjId: WEAPON_REF, typeFlags: WEAPON_TYPE };
	const bag = { ...worn, slot: 14 };
	assert.deepEqual( loop.macroSkillLoadout( settings, "attack", [ worn, bag ] ), [] );
	assert.equal( loop.macroSkillLoadout( settings, "attack", [ bag, { ...bag, slot: 15 } ] ), null );
});

test("the worker keeps the staff equipped instead of looping a rod-only self buff", () => {
	const main = 150, rod = 151, buff = 153;
	const { sent, g, local } = macroWorld( {
		row: true,
		skillOn: 1,
		known: [ buff ],
		buffs: [ { slot: 0, skill: buff } ],
		refs: [
			skillRef( buff, { admit: { weaponKinds: [ 255, 255 ], reqi: { all: false, pairs: [ [ 6, 15 ] ] } } } )
		],
		items: [ { refObjId: main, typeFlags: 0x5b2c }, { refObjId: rod, typeFlags: 0x7b2c } ],
		equipped: [
			{ slot: 6, refObjId: main, body: weaponBody( main ) },
			{ slot: 15, refObjId: rod, body: weaponBody( rod ) }
		]
	} );
	g.receive( { opcode: 0x3fdf, payload: Uint8Array.from( [ main, 0, rod, 0 ].flatMap( u32le ) ) }, 0 );
	for ( const ms of [ 0, 1000, 3000, 10000 ] ) g.step( ms, local );
	assert.deepEqual( sent.filter( x => [ ITEM_MOVE_OPCODE, SKILL_PRESS_OPCODE ].includes( x.opcode ) ), [] );
	g.dispose();
});

test("Body and Soul Deity cannot loop on restoring an incompatible attack weapon", () => {
	const base = codec.defaultMacroSettings();
	const settings = codec.withMacroGearRef( base, "attack", "weapon", WEAPON_REF );
	const rod = { slot: 14, refObjId: 42066, typeFlags: 0x7b2c, durability: 75, quantity: 1 };
	const weapon = { slot: 6, refObjId: WEAPON_REF, typeFlags: WEAPON_TYPE, durability: 75, quantity: 1 };
	const reqi = { all: false, pairs: /** @type {[number, number][]} */ ([ [ 6, 15 ] ]) };
	const bag = [ rod, weapon ];
	assert.equal( loop.macroBuffLostOnRestore( settings, bag, reqi ), true );
	assert.equal(
		loop.macroBuffLostOnRestore( settings, [ { ...rod, slot: 6 }, { ...weapon, slot: 14 } ], reqi ),
		true
	);
	assert.equal( loop.macroBuffLostOnRestore( base, bag, reqi ), false );
	assert.equal( loop.macroBuffLostOnRestore( settings, bag, undefined ), false );
	assert.equal( loop.macroBuffLostOnRestore( settings, bag, { all: false, pairs: [ [ 4, 2 ] ] } ), false );
	assert.equal(
		loop.macroBuffLostOnRestore( codec.withMacroGearRef( base, "attack", "weapon", rod.refObjId ), bag, reqi ),
		false
	);
});

test("Auto-Buff displays and swaps the same usable D9 and D10 Cleric Rod among duplicates", () => {
	for ( const ref of [ 11053, 42066 ] ) {
		const settings = codec.withMacroGearRef( codec.defaultMacroSettings(), "buff", "weapon", ref );
		const rod = { slot: 101, refObjId: ref, typeFlags: 0x7b2c, durability: 75, plus: 5 };
		const other = { ...rod, slot: 33, plus: 1 };
		const bag = [ other, { ...rod, slot: 29, plus: 7, durability: 0 }, rod ];
		assert.equal( loop.macroGearItem( settings, "buff", "weapon", bag ), rod );
		assert.equal( loop.macroBuffSwapCandidates( settings, bag )[0][0].source, 101 );
		assert.equal(
			loop.macroGearItem( settings, "buff", "weapon", [ ...bag.reverse(), { ...other, slot: 6 } ] )?.slot,
			6
		);
	}
});

test("a legacy shared weapon slot migrates to the Attack page only", () => {
	const base = {
		...codec.defaultMacroSettings(),
		skillFlags: codec.withMacroGearSlot( codec.defaultMacroSettings().skillFlags, "weapon", 14 )
	};
	const valid = loop.migrateMacroGear( base, [ { slot: 14, typeFlags: WEAPON_TYPE, refObjId: WEAPON_REF } ] );
	assert.deepEqual( valid.gearRefs, [ WEAPON_REF, 0, 0, 0 ] );
	assert.equal( valid.skillFlags[2], 0 );
	assert.deepEqual(
		loop.migrateMacroGear( base, [ { slot: 14, typeFlags: CONSUMABLE_TYPE, refObjId: 99 } ] ).gearRefs,
		[ 0, 0, 0, 0 ]
	);
});

test("the Auto-Skills gear pages save and clear independent loadouts", () => {
	const live = { ...codec.defaultMacroSettings(), available: 7 };
	const hud = createSroMacroHud();
	const weapon = "sro-macro:gear:weapon";
	const shield = "sro-macro:gear:shield";
	const primary = { slot: 6, typeFlags: WEAPON_TYPE, refObjId: WEAPON_REF };
	const secondary = { slot: 14, typeFlags: OTHER_WEAPON_TYPE, refObjId: OTHER_WEAPON_REF };
	const offhand = { slot: 15, typeFlags: SHIELD_TYPE, refObjId: 99 };
	const inventory = [ primary, secondary, offhand ];
	hud.click( "sro-macro:options:1", live, [], inventory );
	assert.equal( hud.bindGear( weapon, primary ), true );
	assert.equal( hud.bindGear( weapon, offhand ), false );
	assert.equal( hud.bindGear( shield, offhand ), true );
	hud.click( "sro-macro:skill-page:buff", live );
	assert.equal( hud.gearItem( weapon, inventory ), undefined );
	assert.equal( hud.gearItem( shield, inventory ), undefined );
	assert.equal( hud.bindGear( weapon, secondary ), true );
	assert.equal( hud.bindGear( shield, offhand ), true );
	assert.equal( hud.clearGear( shield ), true );
	const saved = hud.click( "sro-macro:save", live, [], inventory ).find(
		command => command.kind === "macro-save" && command.macro === codec.MACRO_SKILL
	);
	assert.ok( saved?.kind === "macro-save" );
	assert.deepEqual( saved.settings.gearRefs, [ WEAPON_REF, 99, OTHER_WEAPON_REF, 0 ] );
	hud.click( "sro-macro:options:1", saved.settings, [], inventory );
	assert.equal( hud.gearItem( weapon, inventory ), secondary );
	hud.click( "sro-macro:skill-page:attack", saved.settings );
	const swapped = loop.macroInventoryAfterSwap( inventory, secondary.slot, primary.slot );
	assert.equal( hud.gearItem( weapon, swapped )?.slot, secondary.slot );
	assert.equal( hud.gearItem( shield, swapped )?.refObjId, offhand.refObjId );
});

test("an incompatible two-handed weapon and shield do not start an equip loop", () => {
	const settings = codec.withMacroGearRef(
		codec.withMacroGearRef( codec.defaultMacroSettings(), "buff", "weapon", WEAPON_REF ),
		"buff",
		"shield",
		99
	);
	const weapon = { slot: 14, refObjId: WEAPON_REF, typeFlags: 0x32c | (12 << 11) };
	const shield = { slot: 15, refObjId: 99, typeFlags: SHIELD_TYPE };
	assert.deepEqual( loop.macroSkillLoadout( settings, "buff", [ weapon, shield ] )?.map( move => move.destination ), [
		6
	] );
	assert.deepEqual( loop.macroSkillLoadout( settings, "buff", [ { ...weapon, slot: 6 }, shield ] ), [] );
});

test("macroSkillSwapHelps only for wrong-weapon refusals", () => {
	assert.equal( loop.macroSkillSwapHelps( 0x300d ), true );
	assert.equal( loop.macroSkillSwapHelps( 0x3004 ), false );
});

test("a wrong-weapon attack equips the bound bag weapon once, then casts without oscillating", () => {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const monster = {
		gid: MONSTER_GID,
		refObjId: 2000,
		kind: /** @type {const} */ ("monster"),
		name: "mob",
		regionId: 257,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	entities.set( MONSTER_GID, monster );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( ATTACK, { targetRequired: true, actionMs: 100, admit: SWORD_ADMIT } )
		],
		refItemSnapshot: [
			{ refObjId: WEAPON_REF, typeFlags: WEAPON_TYPE, nativeFields: {} },
			{ refObjId: OTHER_WEAPON_REF, typeFlags: OTHER_WEAPON_TYPE, nativeFields: {} }
		],
		// Wrong weapon worn; the bound bag slot holds the skill's sword.
		equipItems: [
			{ slot: 6, refObjId: OTHER_WEAPON_REF, body: weaponBody( OTHER_WEAPON_REF ) },
			{ slot: 14, refObjId: WEAPON_REF, body: weaponBody( WEAPON_REF ) }
		]
	} );
	g.worldReady();
	g.seed( monster );
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( {
			skillOn: 1,
			skillFlags: [ 0, 0, 14, 0 ],
			buff: [],
			attack: [ { slot: 0, skill: ATTACK } ]
		} ),
		0
	);
	g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
	const grant = new Uint8Array( 11 );
	grant[0] = 1;
	new DataView( grant.buffer ).setUint32( 1, MONSTER_GID, true );
	g.receive( { opcode: 0xb45a, payload: grant }, 0 );
	sent.length = 0;
	g.step( 0, local );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 1, "one swap" );
	assert.equal( sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE ).length, 0 );
	// Equip confirmed: sword on socket 6, previous weapon back in the bag slot.
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 14, 6, 0, 0, 0 ) }, 1 );
	sent.length = 0;
	g.step( 1999, local );
	assert.equal( sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE ).length, 0, "2000 ms re-arm" );
	g.step( 2000, local );
	assert.equal( sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE ).length, 1, "cast after swap" );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 0, "no second swap" );
	sent.length = 0;
	g.step( 2500, local );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 0, "still no oscillation" );
	g.dispose();
});

/*
================
startRefusedSwapHunt

A hunting macro whose buff needs the sword bound in bag slot 14 while
another weapon is worn; extraBag adds bag rows. Returns the session, its
sent frames and the local player, ready for the first step.
================
*/
function startRefusedSwapHunt( extraBag = [] ) {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const monster = {
		gid: MONSTER_GID,
		refObjId: 2000,
		kind: /** @type {const} */ ("monster"),
		name: "mob",
		regionId: 257,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	entities.set( MONSTER_GID, monster );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ BUFF, ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( BUFF, { actionMs: 100, admit: SWORD_ADMIT } ),
			skillRef( ATTACK, { targetRequired: true, actionMs: 100 } )
		],
		refItemSnapshot: [
			{ refObjId: WEAPON_REF, typeFlags: WEAPON_TYPE, nativeFields: {} },
			{ refObjId: OTHER_WEAPON_REF, typeFlags: OTHER_WEAPON_TYPE, nativeFields: {} }
		],
		// Wrong weapon worn; the bound bag slot holds the buff's sword.
		equipItems: [
			{ slot: 6, refObjId: OTHER_WEAPON_REF, body: weaponBody( OTHER_WEAPON_REF ) },
			{ slot: 14, refObjId: WEAPON_REF, body: weaponBody( WEAPON_REF ) },
			...extraBag
		]
	} );
	g.worldReady();
	g.seed( monster );
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( {
			skillOn: 1,
			skillFlags: [ 0, 0, 14, 0 ],
			buff: [ { slot: 0, skill: BUFF } ],
			attack: [ { slot: 0, skill: ATTACK } ]
		} ),
		0
	);
	g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
	const grant = new Uint8Array( 11 );
	grant[0] = 1;
	new DataView( grant.buffer ).setUint32( 1, MONSTER_GID, true );
	g.receive( { opcode: 0xb45a, payload: grant }, 0 );
	return { g, sent, local };
}

test("a swap that never lands is not re-issued, and the attack step still runs (#4697)", () => {
	const { g, sent, local } = startRefusedSwapHunt();
	sent.length = 0;
	g.step( 0, local );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 1, "one swap" );
	// The server refuses the swap (the cast-lock row): the bag never changes.
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 2, 0x34 ) }, 1 );
	sent.length = 0;
	g.step( 2000, local );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 0, "no second swap" );
	assert.deepEqual( pressedSkills( sent ), [ ATTACK ], "the refused buff is passed over in the same tick" );
	for ( let t = 2100; t <= 6000; t += 100 ) g.step( t, local );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 0, "still no swap" );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	for ( const frame of presses ) {
		const view = new DataView( frame.payload.buffer, frame.payload.byteOffset, frame.payload.byteLength );
		assert.equal( view.getUint32( 2, true ), ATTACK, "the refused buff must not starve the attack step" );
	}
	assert.ok( presses.length >= 1, "the attack step still runs" );
	g.dispose();
});

test("a refused swap does not hold back the swap a rebound Weapon bind names (#4697)", () => {
	const { g, sent, local } = startRefusedSwapHunt( [
		{ slot: 15, refObjId: WEAPON_REF, body: weaponBody( WEAPON_REF ) }
	] );
	sent.length = 0;
	g.step( 0, local );
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 2, 0x34 ) }, 1 );
	g.step( 2000, local );
	g.receive( castOpen( ATTACK, 91 ), 2001 );
	g.receive( castClose( 91 ), 2002 );
	// The player rebinds the Weapon bind to the second sword in slot 15.
	g.receive(
		macroReplay( {
			skillOn: 1,
			skillFlags: [ 0, 0, 15, 0 ],
			buff: [ { slot: 0, skill: BUFF } ],
			attack: [ { slot: 0, skill: ATTACK } ]
		} ),
		2003
	);
	sent.length = 0;
	for ( let t = 2100; t <= 6000; t += 100 ) g.step( t, local );
	const swaps = sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE );
	assert.equal( swaps.length, 1, "the rebound swap goes out once" );
	g.dispose();
});

test("a bound weapon swap for a buff lands and the buff casts (#4697)", () => {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ BUFF ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( BUFF, { actionMs: 100, admit: SWORD_ADMIT } )
		],
		refItemSnapshot: [
			{ refObjId: WEAPON_REF, typeFlags: WEAPON_TYPE, nativeFields: {} },
			{ refObjId: OTHER_WEAPON_REF, typeFlags: OTHER_WEAPON_TYPE, nativeFields: {} }
		],
		equipItems: [
			{ slot: 6, refObjId: OTHER_WEAPON_REF, body: weaponBody( OTHER_WEAPON_REF ) },
			{ slot: 14, refObjId: WEAPON_REF, body: weaponBody( WEAPON_REF ) }
		]
	} );
	g.worldReady();
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( {
			skillOn: 1,
			skillFlags: [ 0, 0, 14, 0 ],
			buff: [ { slot: 0, skill: BUFF } ],
			attack: []
		} ),
		0
	);
	sent.length = 0;
	g.step( 0, local );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 1, "one swap" );
	// Equip confirmed: sword on socket 6, previous weapon back in the bag slot.
	g.receive( { opcode: 0xb06d, payload: Uint8Array.of( 1, 0, 14, 6, 0, 0, 0 ) }, 1 );
	sent.length = 0;
	g.step( 1999, local );
	assert.equal( sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE ).length, 0, "2000 ms re-arm" );
	g.step( 2000, local );
	const presses = sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE );
	assert.equal( presses.length, 1, "buff casts after the swap" );
	const view = new DataView(
		presses[0].payload.buffer,
		presses[0].payload.byteOffset,
		presses[0].payload.byteLength
	);
	assert.equal( view.getUint32( 2, true ), BUFF );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 0, "no second swap" );
	g.dispose();
});

test("a bound Shield is not equipped for a weaponKinds wrong-weapon refusal", () => {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const monster = {
		gid: MONSTER_GID,
		refObjId: 2000,
		kind: /** @type {const} */ ("monster"),
		name: "mob",
		regionId: 257,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	entities.set( MONSTER_GID, monster );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( ATTACK, { targetRequired: true, actionMs: 100, admit: SWORD_ADMIT } )
		],
		refItemSnapshot: [
			{ refObjId: WEAPON_REF, typeFlags: WEAPON_TYPE, nativeFields: {} },
			{ refObjId: OTHER_WEAPON_REF, typeFlags: OTHER_WEAPON_TYPE, nativeFields: {} },
			{ refObjId: 60, typeFlags: SHIELD_TYPE, nativeFields: {} }
		],
		equipItems: [
			{ slot: 6, refObjId: OTHER_WEAPON_REF, body: weaponBody( OTHER_WEAPON_REF ) },
			{ slot: 14, refObjId: WEAPON_REF, body: weaponBody( WEAPON_REF ) },
			{ slot: 15, refObjId: 60, body: [ 60, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ] }
		]
	} );
	g.worldReady();
	g.seed( monster );
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( {
			skillOn: 1,
			// Weapon + Shield both bound: only the sword may move.
			skillFlags: [ 0, 0, 14, 15 ],
			buff: [],
			attack: [ { slot: 0, skill: ATTACK } ]
		} ),
		0
	);
	g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
	const grant = new Uint8Array( 11 );
	grant[0] = 1;
	new DataView( grant.buffer ).setUint32( 1, MONSTER_GID, true );
	g.receive( { opcode: 0xb45a, payload: grant }, 0 );
	sent.length = 0;
	g.step( 0, local );
	const moves = sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE );
	assert.equal( moves.length, 1, "one weapon swap" );
	assert.equal( moves[0].payload[1], 14, "source is the Weapon bag slot" );
	assert.equal( moves[0].payload[2], 6, "destination is the weapon socket" );
	g.dispose();
});

test("a Shield-only bind does not flail on a weaponKinds refusal", () => {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const monster = {
		gid: MONSTER_GID,
		refObjId: 2000,
		kind: /** @type {const} */ ("monster"),
		name: "mob",
		regionId: 257,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	entities.set( MONSTER_GID, monster );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( ATTACK, { targetRequired: true, actionMs: 100, admit: SWORD_ADMIT } )
		],
		refItemSnapshot: [
			{ refObjId: OTHER_WEAPON_REF, typeFlags: OTHER_WEAPON_TYPE, nativeFields: {} },
			{ refObjId: 60, typeFlags: SHIELD_TYPE, nativeFields: {} }
		],
		equipItems: [
			{ slot: 6, refObjId: OTHER_WEAPON_REF, body: weaponBody( OTHER_WEAPON_REF ) },
			{ slot: 15, refObjId: 60, body: [ 60, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ] }
		]
	} );
	g.worldReady();
	g.seed( monster );
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( {
			skillOn: 1,
			skillFlags: [ 0, 0, 0, 15 ],
			buff: [],
			attack: [ { slot: 0, skill: ATTACK } ]
		} ),
		0
	);
	g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
	const grant = new Uint8Array( 11 );
	grant[0] = 1;
	new DataView( grant.buffer ).setUint32( 1, MONSTER_GID, true );
	g.receive( { opcode: 0xb45a, payload: grant }, 0 );
	sent.length = 0;
	for ( let t = 0; t <= 4000; t += 500 ) g.step( t, local );
	assert.equal(
		sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length,
		0,
		"Shield bind must not keep equipping on a weaponKinds refuse"
	);
	g.dispose();
});

test("a bound weapon is left alone when the worn weapon already admits the skill", () => {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const entities = new Map();
	const local = {
		gid: LOCAL_GID,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const monster = {
		gid: MONSTER_GID,
		refObjId: 2000,
		kind: /** @type {const} */ ("monster"),
		name: "mob",
		regionId: 257,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	entities.set( LOCAL_GID, local );
	entities.set( MONSTER_GID, monster );
	const g = createGameplay( f => sent.push( f ), () => {}, () => {}, gid => entities.get( gid ) );
	g.bootstrap( {
		character: {
			hp: 100,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			skills: [ ATTACK ],
			autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
		},
		refSkillSnapshot: [
			skillRef( ATTACK, { targetRequired: true, actionMs: 100, admit: SWORD_ADMIT } )
		],
		refItemSnapshot: [
			{ refObjId: WEAPON_REF, typeFlags: WEAPON_TYPE, nativeFields: {} },
			{ refObjId: OTHER_WEAPON_REF, typeFlags: OTHER_WEAPON_TYPE, nativeFields: {} }
		],
		equipItems: [
			{ slot: 6, refObjId: WEAPON_REF, body: weaponBody( WEAPON_REF ) },
			{ slot: 14, refObjId: OTHER_WEAPON_REF, body: weaponBody( OTHER_WEAPON_REF ) }
		]
	} );
	g.worldReady();
	g.seed( monster );
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
	g.receive(
		macroReplay( {
			skillOn: 1,
			skillFlags: [ 0, 0, 14, 0 ],
			buff: [],
			attack: [ { slot: 0, skill: ATTACK } ]
		} ),
		0
	);
	g.command( { kind: "select", gid: MONSTER_GID }, 0, monster, local );
	const grant = new Uint8Array( 11 );
	grant[0] = 1;
	new DataView( grant.buffer ).setUint32( 1, MONSTER_GID, true );
	g.receive( { opcode: 0xb45a, payload: grant }, 0 );
	sent.length = 0;
	g.step( 0, local );
	assert.equal( sent.filter( frame => frame.opcode === ITEM_MOVE_OPCODE ).length, 0, "no swap" );
	assert.equal( sent.filter( frame => frame.opcode === SKILL_PRESS_OPCODE ).length, 1, "cast with worn weapon" );
	g.dispose();
});

// The next rank of ATTACK: its own skill id in the same skilldata group.
const ATTACK_NEXT = 12;
const SKILL_LEARN_RESPONSE_OPCODE = 0xb2cb;
const NEXT_RANK = skillRef( ATTACK_NEXT, { group: ATTACK, level: 2, targetRequired: true, actionMs: 100 } );

/*
================
macroSaves
================
*/
/** @param {{ opcode: number, payload: Uint8Array }[]} sent */
function macroSaves( sent ) {
	return sent.filter( f => f.opcode === codec.OP_MACRO_REQUEST && f.payload[0] === codec.MACRO_ACTION_SAVE );
}

test("currentMacroSkills moves an entry off a rank the character no longer knows", () => {
	const ranks = new Map( [
		[ ATTACK, { group: ATTACK, level: 1 } ],
		[ ATTACK_NEXT, { group: ATTACK, level: 2 } ],
		[ BUFF, { group: BUFF, level: 1 } ]
	] );
	/** @type {Parameters<typeof codec.currentMacroSkills>[0]} */
	const settings = {
		available: 7,
		potionOn: false,
		skillOn: true,
		huntOn: false,
		potion: [],
		hunt: [],
		skillFlags: [ 0, 0, 0, 0 ],
		gearRefs: [ 0, 0, 0, 0 ],
		attack: [ { slot: 0, skill: ATTACK } ],
		buff: [ { slot: 0, skill: BUFF }, { slot: 1, skill: 99 } ]
	};
	const moved = codec.currentMacroSkills( settings, [ ATTACK_NEXT, BUFF ], ranks );
	assert.deepEqual( moved.attack, [ { slot: 0, skill: ATTACK_NEXT } ], "the learned rank takes the entry" );
	assert.equal( moved.buff, settings.buff, "a known skill and an id outside the catalogue stay as they are" );
	assert.equal(
		codec.currentMacroSkills( moved, [ ATTACK_NEXT, BUFF ], ranks ),
		moved,
		"nothing to move: same object"
	);
});

test("an upgrade saves the Auto-Skills list at the new rank", () => {
	const { sent, g } = macroWorld( { row: true, skillOn: 1, refs: [ NEXT_RANK ] } );
	assert.equal( macroSaves( sent ).length, 0, "a list of known skills is not re-saved" );
	g.receive( { opcode: SKILL_LEARN_RESPONSE_OPCODE, payload: new Uint8Array( [ 1, ...u32le( ATTACK_NEXT ) ] ) }, 0 );
	const saves = macroSaves( sent );
	assert.equal( saves.length, 1, "the upgrade saved the skill section once" );
	const bytes = Buffer.from( saves[0].payload );
	assert.ok( bytes.includes( Buffer.from( u32le( ATTACK_NEXT ) ) ), "the save names the new rank" );
	assert.ok( !bytes.includes( Buffer.from( [ 0, ...u32le( ATTACK ) ] ) ), "the old rank left the list" );
});

test("a list saved before an upgrade repairs itself when the settings arrive", () => {
	// The character already knows only the new rank; the server replays a
	// list that still names the old one.
	const { sent } = macroWorld( { row: true, skillOn: 1, refs: [ NEXT_RANK ], known: [ BUFF, ATTACK_NEXT ] } );
	const saves = macroSaves( sent );
	assert.equal( saves.length, 1, "the replay's stale rank was saved forward" );
	assert.ok( Buffer.from( saves[0].payload ).includes( Buffer.from( u32le( ATTACK_NEXT ) ) ) );
});

test("a refused repair is not resent on its own answer", () => {
	const { sent, g } = macroWorld( { row: true, skillOn: 1, refs: [ NEXT_RANK ], known: [ BUFF, ATTACK_NEXT ] } );
	assert.equal( macroSaves( sent ).length, 1, "the replay's stale rank was saved forward" );
	sent.length = 0;
	// 0xB554: save (1), skill kind, a failed result.
	g.receive( macroAnswer( codec.MACRO_ACTION_SAVE, codec.MACRO_SKILL, 0x02, 0x98 ), 0 );
	assert.equal( macroSaves( sent ).length, 0, "the refusal sends no second save" );
});

test("an upgrade leaves the player's in-flight skill save alone", () => {
	const { sent, g, local, monster } = macroWorld( { row: true, skillOn: 1, refs: [ NEXT_RANK ] } );
	const live = g.take()?.sroMacro;
	assert.ok( live, "the replay published the settings" );
	g.command( { kind: "macro-save", macro: codec.MACRO_SKILL, settings: { ...live, buff: [] } }, 0, monster, local );
	assert.equal( macroSaves( sent ).length, 1, "the player's save went out" );
	g.receive( { opcode: SKILL_LEARN_RESPONSE_OPCODE, payload: new Uint8Array( [ 1, ...u32le( ATTACK_NEXT ) ] ) }, 0 );
	assert.equal( macroSaves( sent ).length, 1, "no repair replaced the pending save" );
});
