/*
===========================================================================

pet-gear-filter.test.mjs - attack-pet gear pickup filter unit & pickup tests

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const {
	defaultPetGearFilter,
	decodePetGearRef,
	decodePetGearTint,
	matchesPetGearFilter,
	petGearFilter,
	petGearFilterSummary,
	petGearPlateColor,
	PET_GEAR_PLATE_MAGIC,
	PET_GEAR_PLATE_RARE,
	PET_GEAR_AFFIX_DEFENSE,
	PET_GEAR_AFFIX_OFFENSE,
	PET_GEAR_AFFIX_PROC,
	PET_GEAR_AFFIX_SPEED,
	PET_GEAR_RARITY_HIGH_RARE,
	PET_GEAR_RARITY_MAGIC,
	PET_GEAR_RARITY_NORMAL,
	PET_GEAR_RARITY_RARE,
	PET_GEAR_SEAL_MOON,
	PET_GEAR_SEAL_NORMAL,
	PET_GEAR_SEAL_STAR,
	PET_GEAR_SEAL_SUN,
	PET_GEAR_SLOT_CHARM,
	PET_GEAR_SLOT_COLLAR,
	PET_GEAR_SLOT_HARNESS
} = await import( "../../src/engine/foundation/gameplay/pet-gear-filter.ts" );
const { petGear } = await import( "../../src/engine/foundation/ui/pet-gear.ts" );
const {
	PICKUP_KIND_ALL,
	PICKUP_KIND_OTHER,
	PICKUP_KIND_PET_GEAR,
	pickupItemKind
} = await import( "../../src/engine/foundation/gameplay/ground-item.ts" );
const { createCosPickup } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/cos-pickup.ts"
);
const { experimentalTabs } = await import( "../../src/engine/runtime/ui/hud/experimental-hud.ts" );
const { experimentalRows } = await import( "../../src/engine/foundation/ui/experimental-tabs.ts" );
const { drawPetGearFilterWindow, handlePetGearFilterAction } = await import(
	"../../src/engine/runtime/ui/hud/pet-gear-filter-window.ts"
);

test("decodePetGearRef agrees with petGear() across all 120 D1-D10 collar/harness/charm and seal IDs", () => {
	const slotBits = { Collar: PET_GEAR_SLOT_COLLAR, Harness: PET_GEAR_SLOT_HARNESS, Charm: PET_GEAR_SLOT_CHARM };
	let checked = 0;
	for ( let slot = 0; slot < 3; slot++ ) {
		for ( let seal = 0; seal <= 3; seal++ ) {
			for ( let ones = 0; ones <= 9; ones++ ) {
				const ref = 30100 + slot * 100 + seal * 10 + ones;
				const expected = petGear( ref );
				assert.ok( expected, `petGear(${ref}) should exist` );
				const decoded = decodePetGearRef( ref );
				assert.ok( decoded, `decodePetGearRef(${ref}) should decode` );
				assert.equal( decoded.degree, expected.degree.degree, `degree mismatch for ${ref}` );
				assert.equal( decoded.seal, expected.seal, `seal mismatch for ${ref}` );
				assert.equal( decoded.slotBit, slotBits[expected.item.slot], `slot mismatch for ${ref}` );
				checked++;
			}
		}
	}
	assert.equal( checked, 120 );
	assert.equal( decodePetGearRef( 30149 ), undefined );
	assert.equal( decodePetGearRef( 9001 ), undefined );
});

test("basic filters: D1-D10 degrees, Collar/Harness/Charm slots, and Normal/SoS/SoM/SoSun seals", () => {
	const base = defaultPetGearFilter();
	// D1 Collar Normal (30101), D10 Harness SoS (30210), D9 Charm SoM (30329), D10 Collar SoSun (30130)
	assert.equal( matchesPetGearFilter( 30101, 0, base ), true );
	assert.equal( matchesPetGearFilter( 30210, 0, base ), true );
	assert.equal( matchesPetGearFilter( 30329, 0, base ), true );
	assert.equal( matchesPetGearFilter( 30130, 0, base ), true );

	// Filter to D9-D10 only
	const highDeg = { ...base, degrees: (1 << 8) | (1 << 9) };
	assert.equal( matchesPetGearFilter( 30101, 0, highDeg ), false );
	assert.equal( matchesPetGearFilter( 30210, 0, highDeg ), true );
	assert.equal( matchesPetGearFilter( 30329, 0, highDeg ), true );

	// Filter to Harness + Charm only
	const noCollar = { ...base, slots: PET_GEAR_SLOT_HARNESS | PET_GEAR_SLOT_CHARM };
	assert.equal( matchesPetGearFilter( 30101, 0, noCollar ), false );
	assert.equal( matchesPetGearFilter( 30210, 0, noCollar ), true );
	assert.equal( matchesPetGearFilter( 30329, 0, noCollar ), true );

	// Filter to SoS / SoM / SoSun only (exclude Normal)
	const sealedOnly = { ...base, seals: PET_GEAR_SEAL_STAR | PET_GEAR_SEAL_MOON | PET_GEAR_SEAL_SUN };
	assert.equal( matchesPetGearFilter( 30101, 0, sealedOnly ), false );
	assert.equal( matchesPetGearFilter( 30210, 0, sealedOnly ), true );
	assert.equal( matchesPetGearFilter( 30329, 0, sealedOnly ), true );
	assert.equal( matchesPetGearFilter( 30130, 0, sealedOnly ), true );
});

test("advanced blues filter: rarity tiers, affix categories (any/all) and alwaysPickSealed override", () => {
	const base = defaultPetGearFilter();
	const pack = ( rarity, cats ) => (rarity & 3) | ((cats & 0x3f) << 2);

	const tintNormal = pack( 0, 0 );
	const tintMagicOff = pack( 1, PET_GEAR_AFFIX_OFFENSE );
	const tintRareOffSpd = pack( 2, PET_GEAR_AFFIX_OFFENSE | PET_GEAR_AFFIX_SPEED );
	const tintHighRareProc = pack( 3, PET_GEAR_AFFIX_PROC | PET_GEAR_AFFIX_DEFENSE );

	assert.deepEqual( decodePetGearTint( tintRareOffSpd ), {
		rarity: 2,
		affixCategories: PET_GEAR_AFFIX_OFFENSE | PET_GEAR_AFFIX_SPEED
	} );

	// Rare+ only (3-4 or 5-6 blues)
	const rareOnly = { ...base, rarities: PET_GEAR_RARITY_RARE | PET_GEAR_RARITY_HIGH_RARE };
	assert.equal( matchesPetGearFilter( 30109, tintNormal, rareOnly ), false );
	assert.equal( matchesPetGearFilter( 30109, tintMagicOff, rareOnly ), false );
	assert.equal( matchesPetGearFilter( 30109, tintRareOffSpd, rareOnly ), true );
	assert.equal( matchesPetGearFilter( 30109, tintHighRareProc, rareOnly ), true );

	// Category match: ANY of Offense or Proc
	const anyOffOrProc = {
		...base,
		affixCategories: PET_GEAR_AFFIX_OFFENSE | PET_GEAR_AFFIX_PROC,
		affixMatchMode: /** @type {"any"} */ ("any")
	};
	assert.equal( matchesPetGearFilter( 30109, tintNormal, anyOffOrProc ), false );
	assert.equal( matchesPetGearFilter( 30109, tintMagicOff, anyOffOrProc ), true );
	assert.equal( matchesPetGearFilter( 30109, tintHighRareProc, anyOffOrProc ), true );

	// Category match: ALL of Offense AND Speed
	const allOffAndSpd = {
		...base,
		affixCategories: PET_GEAR_AFFIX_OFFENSE | PET_GEAR_AFFIX_SPEED,
		affixMatchMode: /** @type {"all"} */ ("all")
	};
	assert.equal( matchesPetGearFilter( 30109, tintMagicOff, allOffAndSpd ), false );
	assert.equal( matchesPetGearFilter( 30109, tintRareOffSpd, allOffAndSpd ), true );

	// alwaysPickSealed bypasses blue rarity & category checks for SoS/SoM/SoSun
	const rareWithSealedBypass = { ...rareOnly, alwaysPickSealed: true };
	// Normal D9 Collar with 0 blues is rejected, but SoS D9 Collar (30119) with 0 blues is picked
	assert.equal( matchesPetGearFilter( 30109, tintNormal, rareWithSealedBypass ), false );
	assert.equal( matchesPetGearFilter( 30119, tintNormal, rareWithSealedBypass ), true );
});

test("cos-pickup classifies pet gear separately from Other and applies petGearFilter", () => {
	// 0x04ec is TypeIDs 3/3/9/0 (used by both quest ETC and pet gear)
	assert.equal( pickupItemKind( 0x04ec, 30109 ), PICKUP_KIND_PET_GEAR );
	assert.equal( pickupItemKind( 0x04ec, 9999 ), PICKUP_KIND_OTHER );

	const pet = {
		gid: 50,
		refObjId: 200,
		kind: /** @type {const} */ ("cos"),
		ownerGid: 1,
		regionId: 1,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		name: "Pet"
	};
	const local = {
		gid: 1,
		refObjId: 1,
		kind: /** @type {const} */ ("local-player"),
		regionId: 1,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		name: "Owner"
	};
	const normalCollar = {
		gid: 500,
		refObjId: 30109,
		kind: /** @type {const} */ ("ground-item"),
		regionId: 1,
		x: 10,
		y: 0,
		z: 0,
		heading: 0,
		name: "Collar",
		groundItem: { typeFlags: 0x04ec, goldAmount: 0, ownerJid: 1, tint: 0 }
	};
	const rareCollar = {
		gid: 501,
		refObjId: 30109,
		kind: /** @type {const} */ ("ground-item"),
		regionId: 1,
		x: 20,
		y: 0,
		z: 0,
		heading: 0,
		name: "Rare Collar",
		groundItem: { typeFlags: 0x04ec, goldAmount: 0, ownerJid: 1, tint: 2 | (PET_GEAR_AFFIX_OFFENSE << 2) }
	};
	/** @type {Map<number, import("../../src/engine/contracts/world.ts").EntityState>} */
	const entities = new Map(
		/** @type {[number, import("../../src/engine/contracts/world.ts").EntityState][]} */ ([
			[ 1, local ],
			[ 50, pet ],
			[ 500, normalCollar ],
			[ 501, rareCollar ]
		])
	);
	const pickup = createCosPickup();
	pickup.track( { kind: "spawn", entity: normalCollar } );
	pickup.track( { kind: "spawn", entity: rareCollar } );

	// Filter to Rare+ pet gear only: skips normalCollar (500) and picks rareCollar (501)
	const frames = pickup.step( {
		now: 1000,
		local,
		records: /** @type {import("../../src/engine/contracts/gameplay.ts").CosRecord[]} */ ([ {
			gid: 50,
			refObjId: 200,
			band: 4,
			hp: 100,
			dead: false,
			commandMode: 0x84
		} ]),
		sharedOwners: new Set(),
		read: gid => entities.get( gid ),
		pickupKinds: PICKUP_KIND_ALL,
		petGearFilter: { ...defaultPetGearFilter(), rarities: PET_GEAR_RARITY_RARE | PET_GEAR_RARITY_HIGH_RARE }
	} );
	assert.equal( frames.length, 1 );
	const view = new DataView( frames[0].payload.buffer );
	assert.equal( view.getUint32( 5, true ), 501 );
});

test("Experimental Pets tab gates pet-gear filter rows on attackPetExpansion", () => {
	const offKeys = experimentalTabs( null, false, true, false ).flatMap( experimentalRows ).map( r => r.key );
	assert.equal( offKeys.includes( "petFilterPetGear" ), false );
	assert.equal( offKeys.includes( "petGearFilter" ), false );

	const onKeys = experimentalTabs( null, false, true, true ).flatMap( experimentalRows ).map( r => r.key );
	assert.equal( onKeys.includes( "petFilterPetGear" ), true );
	assert.equal( onKeys.includes( "petGearFilter" ), true );
});

test("handlePetGearFilterAction updates degrees, slots, seals, blues, match mode and resets cleanly", () => {
	/** @param {string} id @param {import("../../src/engine/foundation/gameplay/pet-gear-filter.ts").PetGearFilter} cur */
	const apply = ( id, cur ) => {
		const next = handlePetGearFilterAction( id, cur );
		assert.ok( next, `expected action ${id} to return updated filter` );
		return next;
	};
	let f = defaultPetGearFilter();
	f = apply( "pet-gear-filter-deg-none", f );
	assert.equal( f.degrees, 0 );
	f = apply( "pet-gear-filter-deg:10", f );
	assert.equal( f.degrees, 1 << 9 );
	f = apply( "pet-gear-filter-slot:0", f );
	assert.equal( f.slots, PET_GEAR_SLOT_HARNESS | PET_GEAR_SLOT_CHARM );
	f = apply( "pet-gear-filter-seal:0", f );
	assert.equal( f.seals, PET_GEAR_SEAL_STAR | PET_GEAR_SEAL_MOON | PET_GEAR_SEAL_SUN );
	f = apply( "pet-gear-filter-rarity:0", f );
	assert.equal( f.rarities, PET_GEAR_RARITY_MAGIC | PET_GEAR_RARITY_RARE | PET_GEAR_RARITY_HIGH_RARE );
	f = apply( "pet-gear-filter-cat:0", f );
	assert.equal( f.affixCategories, PET_GEAR_AFFIX_OFFENSE );
	f = apply( "pet-gear-filter-match", f );
	assert.equal( f.affixMatchMode, "all" );
	f = apply( "pet-gear-filter-always-sealed", f );
	assert.equal( f.alwaysPickSealed, true );
	assert.ok( petGearFilterSummary( f ).includes( "D10" ) );
	const localised = petGearFilterSummary( f, key => "<<" + key + ">>" );
	assert.ok(
		localised.includes( "<<UIIT_PORT_PET_FILTER_SUMMARY_RARITY_HIGH>>" ),
		"the summary asks the caller's text lookup for its words"
	);
	assert.ok(
		!localised.includes( "5-6B" ),
		"no English word is typed into the summary when the caller names it"
	);
	assert.deepEqual( petGearFilter( f ), f );

	const reset = apply( "pet-gear-filter-reset", f );
	assert.deepEqual( reset, defaultPetGearFilter() );

	// Presets & radio buttons
	const high = apply( "pet-gear-filter-preset:high", reset );
	assert.equal( high.degrees, (1 << 7) | (1 << 8) | (1 << 9) );
	const rare = apply( "pet-gear-filter-preset:rare", reset );
	assert.equal( rare.rarities, PET_GEAR_RARITY_RARE | PET_GEAR_RARITY_HIGH_RARE );
	assert.equal( rare.alwaysPickSealed, true );
	const sealed = apply( "pet-gear-filter-preset:sealed", reset );
	assert.equal( sealed.seals, PET_GEAR_SEAL_STAR | PET_GEAR_SEAL_MOON | PET_GEAR_SEAL_SUN );
	assert.equal( apply( "pet-gear-filter-match:all", reset ).affixMatchMode, "all" );
	assert.equal( apply( "pet-gear-filter-match:any", f ).affixMatchMode, "any" );
});

test("drawPetGearFilterWindow emits unique control IDs for every control", () => {
	/** @type {string[]} */
	const ids = [];
	/** @type {string[]} */
	const captions = [];
	/** @type {import("../../src/engine/contracts/ui.ts").UiControl[]} */
	const controls = [];
	const frame = /** @type {import("../../src/engine/runtime/ui/frame/frame-contract.ts").UiFrame} */ (
		/** @type {unknown} */ ({
			w: 1280,
			h: 720,
			full: [ 0, 0, 1280, 720 ],
			quads: [],
			controls,
			text: { quads: () => [] }
		})
	);
	/** @type {import("../../src/engine/runtime/ui/hud/pet-gear-filter-window.ts").PetGearFilterPaint} */
	const paint = {
		beginWindow: () => [ 0, 0, 0, 0 ],
		endWindow: () => {},
		windowBox: () => {},
		closeButton: ( _f, _x, _y, id ) => {
			ids.push( id );
		},
		rect: () => {},
		tickBox: ( _f, line ) => {
			ids.push( line.id );
		},
		button: ( _f, spec ) => {
			ids.push( spec.id );
			captions.push( spec.value );
		}
	};
	const emitted = drawPetGearFilterWindow(
		frame,
		paint,
		{ hover: "", filter: defaultPetGearFilter() },
		key => key
	);
	const allIds = [ ...ids, ...emitted.map( c => c.id ) ];
	assert.equal( new Set( allIds ).size, allIds.length, `duplicate control IDs: ${allIds.join( ", " )}` );
	assert.ok( allIds.includes( "pet-gear-filter-close" ) );
	assert.ok( allIds.includes( "pet-gear-filter-cancel" ) );
	assert.ok( allIds.includes( "pet-gear-filter-done" ) );
	assert.ok( allIds.includes( "pet-gear-filter-preset:rare" ) );
	assert.ok( allIds.includes( "pet-gear-filter-match:any" ) );
	assert.ok( allIds.includes( "pet-gear-filter-match:all" ) );
	assert.ok( captions.includes( "UIIT_PORT_PET_FILTER_PRESET_ALL" ) );
	assert.ok( captions.includes( "UIIT_CTL_CANCEL" ) );
});

test("petGearPlateColor gates pet-gear plate tinting and uses non-Sun lavender for Rare", () => {
	assert.equal( petGearPlateColor( 30109, 2, false ), null );
	assert.equal( petGearPlateColor( 9001, 2, true ), null );
	assert.equal( petGearPlateColor( 30109, 0, true ), null );
	assert.deepEqual( petGearPlateColor( 30109, 1 | (PET_GEAR_AFFIX_OFFENSE << 2), true ), PET_GEAR_PLATE_MAGIC );
	assert.deepEqual( petGearPlateColor( 30109, 2 | (PET_GEAR_AFFIX_OFFENSE << 2), true ), PET_GEAR_PLATE_RARE );
	assert.deepEqual( petGearPlateColor( 30109, 3 | (PET_GEAR_AFFIX_OFFENSE << 2), true ), PET_GEAR_PLATE_RARE );
});
