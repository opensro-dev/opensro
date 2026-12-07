/*
===========================================================================

spirit-transform.test.mjs - the Devil's Spirit transformation on its caster

Port-only, not native (SRO_NASRUN, #4407). While a lent Spirit skill's buff
is attached, its costume replaces the caster's worn avatars, and the
costume's pieces select the transformation's own animation set through the
worn-avatar override; when the buff leaves, both leave with it. The
costume puts the weapon and the shield away standing and moving, and
draws them while a skill animates.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

/*
================
load
================
*/
async function load( entry ) {
	return import( sourceFileUrl( entry ).href );
}
const { costumeArmsAway, spiritCostumeAvatars, visualChangeAvatars } = await load(
	"src/engine/foundation/animation/visual-changes.ts"
);
const { assembleEquipmentAppearance } = await load( "src/engine/foundation/animation/equipment-appearance.ts" );
const { castAnimating } = await load( "src/engine/foundation/animation/auxiliary-motion.ts" );
const { selectAvatarOverride } = await load( "src/engine/foundation/animation/avatar-override.ts" );

const CASTER = 7, OTHER = 8, SKILL = 31275, HAT = 2000125100, BODY = 2000125102;
const VISUAL_CHANGES = { [SKILL]: [ HAT, BODY ] };

test("a lent skill's buff dresses its own caster alone, and only while attached", () => {
	const attached = [ { gid: OTHER, skill: 1 }, { gid: CASTER, skill: SKILL } ];
	assert.deepEqual( visualChangeAvatars( CASTER, attached, VISUAL_CHANGES ).map( row => row.refObjId ), [
		HAT,
		BODY
	] );
	assert.equal( visualChangeAvatars( OTHER, attached, VISUAL_CHANGES ), undefined );
	assert.equal( visualChangeAvatars( CASTER, [ { gid: CASTER, skill: 1 } ], VISUAL_CHANGES ), undefined );
	assert.equal( visualChangeAvatars( CASTER, [], VISUAL_CHANGES ), undefined );
	assert.equal( visualChangeAvatars( CASTER, attached, undefined ), undefined );
});

test("a worn Spirit's costume is known from its lent skills before any buff lands", () => {
	// #5820: the warm list is built from the lent skills alone, so the
	// pieces are resident when the buff attaches and the skin swaps.
	const rows = spiritCostumeAvatars( [ 1, SKILL ], VISUAL_CHANGES );
	assert.deepEqual( rows.map( row => row.refObjId ), [ HAT, BODY ] );
	assert.deepEqual( rows[0], { slot: 0, refObjId: HAT, typeFlags: 0, plus: 0 } );
	assert.equal( spiritCostumeAvatars( [ 1 ], VISUAL_CHANGES ), undefined );
	assert.equal( spiritCostumeAvatars( [], VISUAL_CHANGES ), undefined );
	assert.equal( spiritCostumeAvatars( undefined, VISUAL_CHANGES ), undefined );
	assert.equal( spiritCostumeAvatars( [ SKILL ], undefined ), undefined );
});

test("the costume selects the transformation set, and its removal returns the native set", () => {
	const overrides = {
		[HAT]: { animation: "avatar_nasrun3", priority: 0, additionalBsr: "" },
		[BODY]: { animation: "avatar_nasrun3", priority: 0, additionalBsr: "" }
	};
	const worn = selectAvatarOverride( undefined, [ HAT, BODY ], overrides );
	assert.equal( overrides[worn.selected].animation, "avatar_nasrun3" );
	// The buff leaves: the costume's ids leave the worn list, no override stays.
	assert.equal( selectAvatarOverride( worn, [], overrides ).selected, undefined );
});

test("the costume puts the hand items away unless a skill animates, and the buff's own cast does not count", () => {
	const buffCast = {}, cancelled = { cancelledAtMs: 1 };
	// Standing or moving under the buff: its cast stays in the table with no
	// action layer playing, which is not casting.
	assert.equal( costumeArmsAway( true, castAnimating( buffCast, 0 ) ), true );
	assert.equal( costumeArmsAway( true, castAnimating( undefined, 0 ) ), true );
	assert.equal( costumeArmsAway( true, castAnimating( cancelled, 2 ) ), true );
	// A skill animating draws them again.
	assert.equal( costumeArmsAway( true, castAnimating( buffCast, 1 ) ), false );
	// No costume: the hand items stay as the effects leave them.
	assert.equal( costumeArmsAway( false, false ), false );
	assert.equal( costumeArmsAway( false, true ), false );
});

// A sword and a shield worn together: the assembly's hand sockets.
const WEAPON_SLOT = 6, SHIELD_SLOT = 7;
const SWORD = 9106, SHIELD = 9107;
function handRecord( slot, glb ) {
	return {
		slot,
		armorClass: 0,
		thiefSuit: false,
		visualMask: 1 << slot,
		visualPriority: 150,
		model: "res/test.bsr",
		source: null,
		bodies: { CH_W: { glb, parts: [ "EQ0" ] } }
	};
}
function handModels( weaponHidden, shieldHidden ) {
	const assembly = assembleEquipmentAppearance( {
		resource: { codename: "CHAR_CH_WOMAN_ADVENTURER" },
		dress: {
			equipment: {
				[SWORD]: handRecord( WEAPON_SLOT, "/assets/test/sword.glb" ),
				[SHIELD]: handRecord( SHIELD_SLOT, "/assets/test/shield.glb" )
			}
		},
		equipment: [ { slot: WEAPON_SLOT, refObjId: SWORD, plus: 0 }, {
			slot: SHIELD_SLOT,
			refObjId: SHIELD,
			plus: 0
		} ],
		avatars: [],
		hwanHair: false,
		mounted: false,
		weaponHidden,
		shieldHidden,
		attachmentsHidden: false,
		fortressIndex: -1,
		player: true,
		ownerless: false,
		committedWear: [],
		freezeWear: true
	} );
	return assembly.parts.map( part => part.model );
}

test("the costume's shield leaves with its weapon, and the effects' flag stays weapon-only", () => {
	// BR-261204-1133-3E9C: under the buff the shield stayed on the arm.
	assert.deepEqual( handModels( true, true ), [] );
	assert.deepEqual( handModels( false, false ), [ "/assets/test/sword.glb", "/assets/test/shield.glb" ] );
	// A native hide-weapon skill still leaves the shield in hand.
	assert.deepEqual( handModels( true, false ), [ "/assets/test/shield.glb" ] );
	assert.deepEqual( handModels( false, true ), [ "/assets/test/sword.glb" ] );
});
