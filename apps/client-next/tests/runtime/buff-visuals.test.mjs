/*
===========================================================================

buff-visuals.test.mjs - worn buff visuals and the buff lifecycle (#5992)

The later client's charactervisualchange.txt ConditionID 3 rows dress a
character while a skill's buff holds. ConditionID 3 is CharacterVisualChange
CObjSkill (factory RVA 0x326890); the row's skill codename names the buff.
Its pieces answer the native visual masks and priorities: the mall
Nasrun/Amalrun costumes are mask 2561/516/1850 at priority 60, between a
job suit's 50 and an avatar's 70, and Hwan mode's hair row is mask 2048 at
priority 30. This file pins the port's lifecycle over those values:
application, replacement, expiry, equipment changes and observer spawn.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const { createCombat } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/combat/combat.ts"
);
const { costumeArmsAway, visualChangeAvatars } = await import(
	"../../src/engine/foundation/animation/visual-changes.ts"
);
const { assembleEquipmentAppearance } = await import(
	"../../src/engine/foundation/animation/equipment-appearance.ts"
);
const { castAnimating } = await import( "../../src/engine/foundation/animation/auxiliary-motion.ts" );

const LOCAL = 7, PEER = 42;
const SKILL_OTHER = 77, SKILL_RED = 31275, SKILL_BLUE = 31276;
const HELMET = 1001, CHEST = 1002, LEGS = 1003, SUIT = 1004, SWORD = 1005, SHIELD = 1006;
const CHEST2 = 1011, LEGS2 = 1012, HELMET2 = 1013, AVATAR2 = 1015;
const AVATAR = 1101, SUIT_EQUIP = 1201;
const RED_HAT = 2000000001, RED_SHOULDER = 2000000002, RED_BODY = 2000000003;
const BLUE_HAT = 2000000011, BLUE_SHOULDER = 2000000012, BLUE_BODY = 2000000013;
const HWAN_HAIR = "hwan-hair.glb";
const RED_MODELS = [ "red-hat.glb", "red-shoulder.glb", "red-body.glb" ];
const BLUE_MODELS = [ "blue-hat.glb", "blue-shoulder.glb", "blue-body.glb" ];
const VISUAL_CHANGES = {
	[SKILL_RED]: [ RED_HAT, RED_SHOULDER, RED_BODY ],
	[SKILL_BLUE]: [ BLUE_HAT, BLUE_SHOULDER, BLUE_BODY ]
};
const PREFIX = "CH_M";

/*
================
record

One equipment catalog record, its published body under CH_M.
================
*/
function record( slot, optional ) {
	return {
		slot,
		armorClass: 0,
		thiefSuit: false,
		visualMask: 0,
		visualPriority: 150,
		model: "res/test.bsr",
		source: null,
		bodies: { [PREFIX]: { glb: optional.glb, parts: [ "EQ0" ] } },
		...optional
	};
}

/*
================
costumeRecord

A visual-change piece record: a reserved-id avatar, its published slot mask
and priority from charactervisualchange.txt.
================
*/
function costumeRecord( glb, avatarSlot, visualMask ) {
	return {
		code: `VISUAL_CHANGE_${glb}`,
		slot: null,
		avatarSlot,
		armorClass: 0,
		thiefSuit: false,
		visualMask,
		visualPriority: 60,
		model: "res/test.bsr",
		source: null,
		bodies: { [PREFIX]: { glb, parts: [ "EQ0" ] } }
	};
}

const DRESS = {
	equipment: {
		[HELMET]: record( 0, { glb: "helmet.glb", visualMask: 1, visualPriority: 150 } ),
		[CHEST]: record( 1, { glb: "chest.glb", visualMask: 2, visualPriority: 150 } ),
		[LEGS]: record( 4, { glb: "legs.glb", visualMask: 16, visualPriority: 150 } ),
		[SUIT]: record( 8, { glb: "suit.glb", visualMask: 0x700, visualPriority: 50 } ),
		[SWORD]: record( 6, { glb: "sword.glb", visualMask: 64, visualPriority: 150 } ),
		[SHIELD]: record( 7, { glb: "shield.glb", visualMask: 128, visualPriority: 150 } ),
		[CHEST2]: record( 1, { glb: "chest2.glb", visualMask: 2, visualPriority: 150 } ),
		[LEGS2]: record( 4, { glb: "legs2.glb", visualMask: 16, visualPriority: 150 } ),
		[HELMET2]: record( 0, { glb: "helmet2.glb", visualMask: 1, visualPriority: 150 } ),
		[AVATAR]: record( null, {
			glb: "avatar.glb",
			avatarSlot: 0,
			visualMask: 0x800,
			visualPriority: 70
		} ),
		[AVATAR2]: record( null, {
			glb: "avatar2.glb",
			avatarSlot: 0,
			visualMask: 0x800,
			visualPriority: 70
		} ),
		[RED_HAT]: costumeRecord( RED_MODELS[0], 0, 2561 ),
		[RED_SHOULDER]: costumeRecord( RED_MODELS[1], 2, 516 ),
		[RED_BODY]: costumeRecord( RED_MODELS[2], 1, 1850 ),
		[BLUE_HAT]: costumeRecord( BLUE_MODELS[0], 0, 2561 ),
		[BLUE_SHOULDER]: costumeRecord( BLUE_MODELS[1], 2, 516 ),
		[BLUE_BODY]: costumeRecord( BLUE_MODELS[2], 1, 1850 )
	},
	hwan: { [PREFIX]: { glb: HWAN_HAIR, parts: [], clip: "stand", bone: "Bip01" } },
	defaultWear: {},
	visualChanges: VISUAL_CHANGES
};
const EQUIPMENT = [
	{ slot: 0, refObjId: HELMET, plus: 0 },
	{ slot: 1, refObjId: CHEST, plus: 0 },
	{ slot: 4, refObjId: LEGS, plus: 0 },
	{ slot: 6, refObjId: SWORD, plus: 0 },
	{ slot: 7, refObjId: SHIELD, plus: 0 }
];
const EQUIPMENT_CHANGED = [
	{ slot: 0, refObjId: HELMET2, plus: 0 },
	{ slot: 1, refObjId: CHEST2, plus: 0 },
	{ slot: 4, refObjId: LEGS2, plus: 0 },
	{ slot: 6, refObjId: SWORD, plus: 0 },
	{ slot: 7, refObjId: SHIELD, plus: 0 }
];
const NORMAL = [ "helmet.glb", "chest.glb", "legs.glb", "sword.glb", "shield.glb", "avatar.glb" ];

const u32 = n => [ n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 ];

/*
================
fixture

A bare combat state: arm a buff with 0xB419, retire its token with
0xB6A0, or seed a spawn row as entityLifecycle does.
================
*/
function fixture() {
	const c = createCombat( () => undefined, () => undefined );
	c.references( [ SKILL_OTHER, SKILL_RED, SKILL_BLUE ].map( id => ({
		id,
		status: true,
		effectRider: false,
		effectDurationMs: 600000,
		zeroEffectDuration: false
	}) ) );
	return {
		c,
		apply( gid, skill, token ) {
			c.receive( 0xb419, Uint8Array.from( [ ...u32( gid ), ...u32( skill ), ...u32( token ), 2 ] ), 100 );
		},
		end( token ) {
			c.receive( 0xb6a0, Uint8Array.from( [ 1, ...u32( token ) ] ), 500 );
		},
		seed( gid, skills, now ) {
			c.seedEffects( gid, skills, now );
		}
	};
}

/*
================
costumeOf

The attached costume rows for gid, read exactly as dressBody does.
================
*/
function costumeOf( c, gid ) {
	return visualChangeAvatars( gid, c.state().attachedEffects, DRESS.visualChanges );
}

/*
================
costumeIds

The attached costume's reserved ids; fails when no buff dresses gid.
================
*/
function costumeIds( c, gid ) {
	return defined( costumeOf( c, gid ), "costume" ).map( row => row.refObjId );
}

/*
================
models

The assembled model paths for gid, the way dressBody feeds the arm rules:
the costume replaces worn avatars, and costumeArmsAway hides the weapon and
shield unless a skill animates.
================
*/
function models( c, gid, over = {} ) {
	const costume = costumeOf( c, gid );
	const casting = over.casting ?? false;
	const hidden = costumeArmsAway( costume !== undefined, casting );
	const assembly = assembleEquipmentAppearance( {
		resource: { codename: "CHAR_CH_MAN_ADVENTURER" },
		dress: DRESS,
		equipment: over.equipment ?? EQUIPMENT,
		avatars: costume ?? (over.avatars ?? [ { refObjId: AVATAR } ]),
		hwanHair: over.hwanHair ?? false,
		mounted: false,
		weaponHidden: hidden,
		shieldHidden: hidden,
		attachmentsHidden: false,
		fortressIndex: -1,
		player: true,
		ownerless: false,
		committedWear: [],
		freezeWear: true
	} );
	return assembly.parts.map( part => part.model );
}

/*
================
test application
================
*/
test("a buff whose skill has visual-change rows dresses the caster and puts the hand items away", () => {
	const f = fixture();
	assert.deepEqual( models( f.c, LOCAL ), NORMAL );
	f.apply( LOCAL, SKILL_OTHER, 90 );
	assert.equal( costumeOf( f.c, LOCAL ), undefined, "a skill without visual-change rows leaves the dress alone" );
	f.apply( LOCAL, SKILL_RED, 100 );
	assert.deepEqual( costumeIds( f.c, LOCAL ), [
		RED_HAT,
		RED_SHOULDER,
		RED_BODY
	] );
	// Masks 2561/516/1850 at priority 60 suppress the worn avatar (70) and
	// the helmet, chest and legs (150); the hand items are hidden standing.
	assert.deepEqual( models( f.c, LOCAL ), RED_MODELS );
	// While a skill animates the hand items come back out beside the costume.
	const casting = castAnimating( {}, 1 );
	assert.equal( casting, true );
	assert.deepEqual( models( f.c, LOCAL, { casting } ), [ "sword.glb", "shield.glb", ...RED_MODELS ] );
});

/*
================
test replacement
================
*/
test("a replaced visual-change buff swaps the costume set, and a recast keeps it", () => {
	const f = fixture();
	f.apply( LOCAL, SKILL_RED, 100 );
	assert.deepEqual( models( f.c, LOCAL ), RED_MODELS );
	// The server retires the old token and attaches the new skill.
	f.end( 100 );
	f.apply( LOCAL, SKILL_BLUE, 101 );
	assert.deepEqual( costumeIds( f.c, LOCAL ), [
		BLUE_HAT,
		BLUE_SHOULDER,
		BLUE_BODY
	] );
	assert.deepEqual( models( f.c, LOCAL ), BLUE_MODELS );
	// A recast under the same token replaces the row in place; the costume
	// must not drop or go stale.
	f.apply( LOCAL, SKILL_RED, 101 );
	assert.deepEqual( costumeIds( f.c, LOCAL ), [
		RED_HAT,
		RED_SHOULDER,
		RED_BODY
	] );
	assert.deepEqual( models( f.c, LOCAL ), RED_MODELS );
});

/*
================
test expiry
================
*/
test("when the buff expires the costume leaves and the current worn gear returns", () => {
	const f = fixture();
	f.apply( LOCAL, SKILL_RED, 100 );
	assert.deepEqual( models( f.c, LOCAL ), RED_MODELS );
	f.end( 100 );
	assert.equal( costumeOf( f.c, LOCAL ), undefined );
	// No stale costume models, and the shield and weapon come back out.
	assert.deepEqual( models( f.c, LOCAL ), NORMAL );
});

/*
================
test equipment changes
================
*/
test("equipment changed under the costume stays hidden, then shows when the buff leaves", () => {
	const f = fixture();
	f.apply( LOCAL, SKILL_RED, 100 );
	const changed = {
		equipment: EQUIPMENT_CHANGED,
		avatars: [ { refObjId: AVATAR2 } ]
	};
	assert.deepEqual( models( f.c, LOCAL, changed ), RED_MODELS );
	f.end( 100 );
	// The dress reads the current gear, not the gear worn when the buff landed.
	assert.deepEqual( models( f.c, LOCAL, changed ), [
		"helmet2.glb",
		"chest2.glb",
		"legs2.glb",
		"sword.glb",
		"shield.glb",
		"avatar2.glb"
	] );
});

test("the mask priority ladder lets a job suit or Hwan hair override the costume where their masks meet", () => {
	const f = fixture();
	f.apply( LOCAL, SKILL_RED, 100 );
	// A job suit is priority 50, below the costume's 60: its mask 0x700 meets
	// every costume piece's mask, so the buff's dress does not show over it.
	const suited = models( f.c, LOCAL, {
		equipment: [ ...EQUIPMENT, { slot: 8, refObjId: SUIT, plus: 0 } ]
	} );
	assert.ok( suited.includes( "suit.glb" ) );
	assert.ok( RED_MODELS.every( model => !suited.includes( model ) ) );
	// Hwan hair is mask 0x800 at priority 30 (ConditionID 3): it replaces the
	// head, including the costume's hat (mask 0xA01), while the shoulders and
	// body stay dressed.
	assert.deepEqual( models( f.c, LOCAL, { hwanHair: true } ), [
		RED_MODELS[1],
		RED_MODELS[2],
		HWAN_HAIR
	] );
	f.end( 100 );
	assert.deepEqual(
		models( f.c, LOCAL, {
			equipment: [ ...EQUIPMENT, {
				slot: 8,
				refObjId: SUIT,
				plus: 0
			} ]
		} ),
		[
			"helmet.glb",
			"chest.glb",
			"legs.glb",
			"sword.glb",
			"shield.glb",
			"suit.glb",
			"avatar.glb"
		]
	);
});

/*
================
test observer spawn
================
*/
test("an observer's spawned peer with a token-bearing buff wears the costume, and a rebuff spawn clears it", () => {
	const f = fixture();
	// entityLifecycle calls seedEffects from the spawn's spawnSkills rows: the
	// local player's red buff and a newly seen peer's blue buff coexist apart.
	f.apply( LOCAL, SKILL_RED, 100 );
	f.seed( PEER, [ { id: SKILL_BLUE, token: 777, status: 2, remaining: 60000 } ], 1000 );
	assert.deepEqual( costumeIds( f.c, LOCAL ), [
		RED_HAT,
		RED_SHOULDER,
		RED_BODY
	] );
	assert.deepEqual( costumeIds( f.c, PEER ), [
		BLUE_HAT,
		BLUE_SHOULDER,
		BLUE_BODY
	] );
	assert.deepEqual( models( f.c, PEER ), BLUE_MODELS );
	// The peer drops out of view and spawns again without the buff: the old
	// seeded effect is cleared and its costume goes with it.
	f.seed( PEER, [], 2000 );
	assert.equal( costumeOf( f.c, PEER ), undefined );
	assert.deepEqual( models( f.c, PEER ), NORMAL );
	// The spawned buff's token still tears down on 0xB6A0.
	f.seed( PEER, [ { id: SKILL_BLUE, token: 778, status: 2, remaining: 60000 } ], 3000 );
	assert.deepEqual( models( f.c, PEER ), BLUE_MODELS );
	f.end( 778 );
	assert.equal( costumeOf( f.c, PEER ), undefined );
	assert.deepEqual( models( f.c, PEER ), NORMAL );
});
