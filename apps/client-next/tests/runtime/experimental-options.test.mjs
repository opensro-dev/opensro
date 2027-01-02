/*
===========================================================================

experimental-options.test.mjs - explicit opt-in and draft cancellation

Browser additions stay off until a valid saved preference or Confirm enables
them. Opening again discards changes that were never confirmed. Every video
stage defaults off, which is the native frame.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const experimentalModule = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const {
	browserDisplayClass,
	experimentalGameplay,
	experimentalOptions,
	experimentalVideo,
	phoneDisplay,
	PHONE_SCENE_PIXEL_BUDGET,
	renderScales,
	sceneRenderScale,
	uiScaleFactor
} = experimentalModule;
const { createExperimentalHud, experimentalTabs } = await import(
	"../../src/engine/runtime/ui/hud/experimental-hud.ts"
);
const { experimentalRows, EXPERIMENTAL_TABS } = await import(
	"../../src/engine/foundation/ui/experimental-tabs.ts"
);

import { OFF } from "../helpers/experimental-off.mjs";

test("obsolete crowd preferences are ignored for all players", () => {
	for ( const crowdRefresh of [ false, true ] ) {
		assert.equal( "crowdRefresh" in experimentalOptions( { crowdRefresh } ), false );
	}
});

test("touch inspection defaults on and only an explicit false turns it off", () => {
	for (
		const value of [ undefined, null, {}, { touchInspect: true }, { touchInspect: "false" }, { touchInspect: 0 } ]
	) {
		assert.equal( experimentalOptions( value ).touchInspect, true, JSON.stringify( value ) );
	}
	assert.equal( experimentalOptions( { touchInspect: false } ).touchInspect, false );
});

test("companion auto-potion defaults on; a saved record without the key keeps its other choices", () => {
	for (
		const value of [ undefined, null, {}, { transportAutoPotion: true }, { transportAutoPotion: "false" } ]
	) {
		assert.equal( experimentalOptions( value ).transportAutoPotion, true, JSON.stringify( value ) );
	}
	assert.equal( experimentalOptions( { transportAutoPotion: false } ).transportAutoPotion, false );
	const saved = experimentalOptions( { chatTimestamps: true, skyDetail: true, shortNotices: false } );
	assert.equal( saved.transportAutoPotion, true );
	assert.equal( saved.chatTimestamps, true );
	assert.equal( saved.skyDetail, true );
	assert.equal( saved.shortNotices, false );
});

test("only an explicit boolean enables chat timestamps", () => {
	for ( const value of [ undefined, null, [], {}, true, { chatTimestamps: "true" }, { chatTimestamps: 1 } ] ) {
		assert.equal( experimentalOptions( value ).chatTimestamps, false );
	}
	assert.equal( experimentalOptions( { chatTimestamps: true, developerDiagnostics: false } ).chatTimestamps, true );
});

test("the Enraged Berserk aura is on unless explicitly turned off", () => {
	for ( const value of [ undefined, null, {}, { enragedBerserkAura: true } ] ) {
		assert.equal( experimentalOptions( value ).enragedBerserkAura, true );
	}
	assert.equal( experimentalOptions( { enragedBerserkAura: false } ).enragedBerserkAura, false );
});

test("the player menu on click is off unless explicitly turned on (#3924)", () => {
	for (
		const value of [ undefined, null, {}, { playerMenuOnClick: "true" }, { playerMenuOnClick: 1 } ]
	) {
		assert.equal( experimentalOptions( value ).playerMenuOnClick, false, JSON.stringify( value ) );
	}
	assert.equal( experimentalOptions( { playerMenuOnClick: true } ).playerMenuOnClick, true );
	assert.equal( experimentalOptions( { playerMenuOnClick: false } ).playerMenuOnClick, false );
});

/*
================
Video stages
================
*/
test("every video stage defaults off and only an explicit true enables it", () => {
	assert.deepEqual( experimentalOptions(), OFF );
	assert.deepEqual( experimentalVideo( experimentalOptions() ), {
		renderScale: 100,
		phoneRenderCap: true,
		postProcessing: false,
		anisotropicFiltering: false,
		heightFog: false,
		dynamicSun: false,
		floatBloom: false,
		hdrToneMap: false,
		sunShadow: false,
		perPixelLighting: false,
		msaa: false,
		sceneFxaa: false,
		lowerInputDelay: false,
		ambientOcclusion: false,
		skyDetail: false,
		hideWeather: false,
		// Smooth camera is on by default (owner 2026-10-15).
		smoothCamera: true,
		// Enchant sparks are on by default (owner 2026-10-17).
		enchantSparks: true,
		vHidesCompanions: false
	} );
	for (
		const key of [
			"postProcessing",
			"anisotropicFiltering",
			"heightFog",
			"dynamicSun",
			"floatBloom",
			"hdrToneMap",
			"sunShadow",
			"perPixelLighting",
			"ambientOcclusion",
			"msaa",
			"sceneFxaa",
			"lowerInputDelay",
			"hideWeather"
		]
	) {
		assert.equal( experimentalOptions( { [key]: 1 } )[key], false );
		assert.equal( experimentalOptions( { [key]: "true" } )[key], false );
		assert.equal( experimentalOptions( { [key]: true } )[key], true );
		assert.equal( experimentalVideo( experimentalOptions( { [key]: true } ) )[key], true );
	}
});

/*
================
Render scale preferences
================
*/
test("render scale accepts only explicit numeric selections and reaches the renderer slice", () => {
	assert.deepEqual( renderScales(), [ 100, 75, 50 ] );
	for ( const renderScale of renderScales() ) {
		const saved = experimentalOptions( JSON.parse( JSON.stringify( { renderScale } ) ) );
		assert.equal( saved.renderScale, renderScale );
		assert.equal( experimentalVideo( saved ).renderScale, renderScale );
	}
	for ( const renderScale of [ undefined, null, true, false, "75", "50", 0, 25, 74.9, 101, NaN, Infinity, [], {} ] ) {
		assert.equal( experimentalOptions( { renderScale } ).renderScale, 100 );
	}
	for ( const legacy of [ undefined, null, [], {}, { chatTimestamps: true } ] ) {
		assert.equal( experimentalOptions( legacy ).renderScale, 100 );
	}
});

/*
================
Phone resolution (#1806)
================
*/
// The report's iPhone: a 2250 x 1206 backing store at device pixel ratio 3.
const IPHONE_VIEWPORT = { width: 2250, height: 1206 };

test("a phone is a coarse pointer on a short screen; touch laptops and tablets are not", () => {
	assert.equal( phoneDisplay( { coarsePointer: true, shortSide: 402 } ), true );
	assert.equal( phoneDisplay( { coarsePointer: true, shortSide: 360 } ), true );
	assert.equal( phoneDisplay( { coarsePointer: true, shortSide: 768 } ), false, "tablet" );
	assert.equal( phoneDisplay( { coarsePointer: false, shortSide: 402 } ), false, "fine pointer" );
	assert.equal( phoneDisplay( { coarsePointer: true, shortSide: 0 } ), false, "no screen reported" );
});

test("the browser display class reports the pointer, and a host without matchMedia reads as fine", () => {
	// Node has no matchMedia: the missing query reads as a fine pointer, the
	// same default the renderer used before the shared reader existed, so a
	// test that wants touch stubs a coarse matchMedia (below).
	// The stubs answer the one question the source asks (`.matches`).
	assert.equal( browserDisplayClass().coarsePointer, false );
	const media = globalThis.matchMedia, screen = globalThis.screen;
	const stub = /** @param {boolean} matches */ ( matches ) => /** @type {typeof globalThis.matchMedia} */ (
		/** @type {unknown} */ (() => ({ matches, media: "(pointer: coarse)" }))
	);
	try {
		globalThis.matchMedia = stub( false );
		globalThis.screen = /** @type {typeof globalThis.screen} */ ({ width: 1920, height: 1080 });
		const fine = browserDisplayClass();
		assert.deepEqual( fine, { coarsePointer: false, shortSide: 1080 } );
		globalThis.matchMedia = stub( true );
		globalThis.screen = /** @type {typeof globalThis.screen} */ ({ width: 854, height: 393 });
		assert.deepEqual( browserDisplayClass(), { coarsePointer: true, shortSide: 393 } );
	} finally {
		globalThis.matchMedia = media;
		globalThis.screen = screen;
	}
	assert.equal( browserDisplayClass().coarsePointer, false, "the stub is gone again" );
});

test("phone resolution defaults on and only an explicit false turns it off", () => {
	for ( const value of [ undefined, null, {}, { phoneRenderCap: "false" }, { phoneRenderCap: 0 } ] ) {
		assert.equal( experimentalOptions( value ).phoneRenderCap, true, JSON.stringify( value ) );
	}
	const off = experimentalOptions( JSON.parse( JSON.stringify( { phoneRenderCap: false } ) ) );
	assert.equal( off.phoneRenderCap, false );
	assert.equal( experimentalVideo( off ).phoneRenderCap, false );
});

test("on a phone the cap picks the largest scale inside the pixel budget", () => {
	const on = experimentalVideo( experimentalOptions() );
	assert.equal( sceneRenderScale( on, IPHONE_VIEWPORT, true ), 50 );
	// A smaller backing store keeps more of its resolution.
	assert.equal( sceneRenderScale( on, { width: 1280, height: 720 }, true ), 100 );
	assert.equal( sceneRenderScale( on, { width: 1600, height: 900 }, true ), 75 );
	// Past the budget even at the smallest scale, the smallest scale stays.
	assert.equal( sceneRenderScale( on, { width: 4000, height: 3000 }, true ), 50 );
	for ( const viewport of [ IPHONE_VIEWPORT, { width: 1600, height: 900 } ] ) {
		const scale = sceneRenderScale( on, viewport, true );
		assert.ok( viewport.width * viewport.height * scale * scale / 10000 <= PHONE_SCENE_PIXEL_BUDGET );
	}
});

test("the phone cap leaves desktops, the off switch and a picked scale alone", () => {
	const on = experimentalVideo( experimentalOptions() );
	// Not a phone: the native full resolution.
	assert.equal( sceneRenderScale( on, IPHONE_VIEWPORT, false ), 100 );
	// Switched off on a phone: full resolution.
	const off = experimentalVideo( experimentalOptions( { phoneRenderCap: false } ) );
	assert.equal( sceneRenderScale( off, IPHONE_VIEWPORT, true ), 100 );
	// A scale the player picked below 100 wins, also above the cap's choice.
	const picked = experimentalVideo( experimentalOptions( { renderScale: 75 } ) );
	assert.equal( sceneRenderScale( picked, IPHONE_VIEWPORT, true ), 75 );
	assert.equal( sceneRenderScale( picked, IPHONE_VIEWPORT, false ), 75 );
});

/*
================
UI size preferences
================
*/
test("UI size defaults to the native 100 and only an in-range stop restores", () => {
	assert.equal( experimentalOptions().uiScale, 100 );
	for ( const uiScale of [ undefined, null, true, false, "150", 0, 49, 201, 999, NaN, Infinity, [], {} ] ) {
		assert.equal( experimentalOptions( { uiScale } ).uiScale, 100 );
	}
	for ( const uiScale of [ 50, 55, 75, 100, 125, 150, 200 ] ) {
		const saved = experimentalOptions( JSON.parse( JSON.stringify( { uiScale } ) ) );
		assert.equal( saved.uiScale, uiScale );
	}
	// A stored value between stops snaps to the nearest one.
	assert.equal( experimentalOptions( { uiScale: 137 } ).uiScale, 135 );
	assert.equal( experimentalOptions( { uiScale: 138 } ).uiScale, 140 );
	// The platform factor is exactly 1 at the native size.
	assert.equal( uiScaleFactor( experimentalOptions() ), 1 );
	assert.equal( uiScaleFactor( experimentalOptions( { uiScale: 200 } ) ), 2 );
	assert.equal( uiScaleFactor( experimentalOptions( { uiScale: 50 } ) ), 0.5 );
	assert.equal( "uiScale" in experimentalVideo( experimentalOptions( { uiScale: 150 } ) ), false );
	assert.equal( "uiScale" in experimentalGameplay( experimentalOptions( { uiScale: 150 } ) ), false );
});

/*
================
UI size draft selection
================
*/
test("UI size selections remain drafts until Confirm and reject values off the slider", () => {
	const hud = createExperimentalHud();
	hud.restore( experimentalOptions( { uiScale: 150 } ) );
	hud.open();
	assert.equal( hud.state().draft.uiScale, 150 );
	hud.setUiScale( 75 );
	assert.equal( hud.state().draft.uiScale, 75 );
	assert.equal( hud.state().saved.uiScale, 150 );
	hud.open();
	assert.equal( hud.state().draft.uiScale, 150 );
	hud.setUiScale( 999 );
	hud.setUiScale( 25 );
	hud.setUiScale( NaN );
	assert.equal( hud.state().draft.uiScale, 150 );
	hud.setUiScale( 200 );
	assert.equal( hud.confirm().uiScale, 200 );
	hud.reset();
	assert.equal( hud.state().draft.uiScale, 100 );
	assert.equal( hud.state().saved.uiScale, 200 );
	assert.equal( hud.confirm().uiScale, 100 );
});

/*
================
Render scale restoration and reset
================
*/
test("restored render scale survives toggles and unconfirmed Default but confirmed Default restores native", () => {
	for ( const renderScale of renderScales() ) {
		const hud = createExperimentalHud();
		hud.restore( experimentalOptions( { renderScale } ) );
		hud.open();
		hud.toggle( "chatTimestamps" );
		assert.equal( hud.confirm().renderScale, renderScale );
		hud.reset();
		assert.equal( hud.state().draft.renderScale, 100 );
		assert.equal( hud.state().saved.renderScale, renderScale );
		hud.open();
		assert.equal( hud.state().draft.renderScale, renderScale );
		hud.reset();
		assert.equal( hud.confirm().renderScale, 100 );
	}
});

/*
================
Retired Video render scale
================
*/
test("legacy Video render scale is discarded without changing native Video records", async () => {
	const { defaultVideoOptions, videoOptions } = await import(
		"../../src/engine/foundation/rendering/video-options.ts"
	);
	const defaults = defaultVideoOptions();
	for ( const renderScale of [ 100, 75, 50, "50", null, -1 ] ) {
		const restored = videoOptions( { ...defaults, renderScale } );
		assert.deepEqual( restored, defaults );
		assert.equal( Object.hasOwn( restored, "renderScale" ), false );
	}
});

/*
================
Render scale draft selection
================
*/
test("render scale selections remain drafts until Confirm and reject unsupported values", () => {
	const hud = createExperimentalHud();
	for ( const renderScale of renderScales() ) {
		hud.open();
		hud.selectRenderScale( renderScale );
		assert.equal( hud.state().draft.renderScale, renderScale );
		assert.equal( hud.state().saved.renderScale, 100 );
		hud.open();
		assert.equal( hud.state().draft.renderScale, 100 );
		hud.selectRenderScale( renderScale );
		assert.equal( hud.confirm().renderScale, renderScale );
		hud.selectRenderScale( 25 );
		hud.selectRenderScale( NaN );
		hud.selectRenderScale( Infinity );
		assert.equal( hud.state().draft.renderScale, renderScale );
		hud.reset();
		hud.confirm();
	}
});

/*
================
Gameplay rows
================
*/
test("the predicted run-up defaults on and reaches only the worker's slice", () => {
	// Owner 2026-10-25: on by default. The native press (6FCD50) never
	// walks before the server answers, so the row remains the off switch.
	assert.deepEqual( experimentalGameplay( experimentalOptions() ), {
		predictedRunUp: true,
		webTransport: true,
		jobKillNotices: true,
		dropPlusNotices: true,
		breakNotices: true,
		highlightEventNotices: true,
		homingProjectiles: false,
		questMarkerColors: true,
		smallestAmmoStack: false,
		predictedQueuedCast: false,
		sunDropMarker: false,
		hideJunkDrops: false,
		quickMagicPang: true,
		christmasCarols: true,
		sroMacro: true,
		macroStayInCenter: false,
		macroDotLimit: false,
		unifiedPotionRecovery: false,
		macroEmptyAttackSwing: false,
		macroBerserkMode: undefined,
		macroMonsterPriority: undefined,
		macroMunitionReturn: false,
		macroPartyRevive: false,
		macroPetSkills: false,
		petPickupKinds: undefined,
		petGearFilter: undefined
	} );
	for ( const value of [ 1, "true", null, {} ] ) {
		assert.equal( experimentalOptions( { predictedRunUp: value } ).predictedRunUp, true );
	}
	assert.equal( experimentalOptions( { predictedRunUp: false } ).predictedRunUp, false );
	const on = experimentalOptions( { predictedRunUp: true } );
	assert.deepEqual( experimentalGameplay( on ), {
		predictedRunUp: true,
		webTransport: true,
		jobKillNotices: true,
		dropPlusNotices: true,
		breakNotices: true,
		highlightEventNotices: true,
		homingProjectiles: false,
		questMarkerColors: true,
		smallestAmmoStack: false,
		predictedQueuedCast: false,
		sunDropMarker: false,
		hideJunkDrops: false,
		quickMagicPang: true,
		christmasCarols: true,
		sroMacro: true,
		macroStayInCenter: false,
		macroDotLimit: false,
		unifiedPotionRecovery: false,
		macroEmptyAttackSwing: false,
		macroBerserkMode: undefined,
		macroMonsterPriority: undefined,
		macroMunitionReturn: false,
		macroPartyRevive: false,
		macroPetSkills: false,
		petPickupKinds: undefined,
		petGearFilter: undefined
	} );
	assert.equal( "predictedRunUp" in experimentalVideo( on ), false );
});

test("saved Macro hunt policies remain gated in Experimental and the old imbue switch is ignored", () => {
	const stored = {
		macroAttackOnlyImbue: true,
		macroBerserkMode: "giant",
		macroMonsterPriority: "weakest"
	};
	const off = experimentalOptions( stored );
	assert.equal( off.macroHuntPolicies, false );
	assert.equal( experimentalGameplay( off ).macroBerserkMode, undefined );
	assert.equal( experimentalGameplay( off ).macroMonsterPriority, undefined );
	const on = experimentalGameplay( experimentalOptions( { ...stored, macroHuntPolicies: true } ) );
	assert.equal( on.macroBerserkMode, "giant" );
	assert.equal( on.macroMonsterPriority, "weakest" );
	assert.ok( !Object.hasOwn( off, "macroAttackOnlyImbue" ) );
	assert.ok( !Object.hasOwn( on, "macroAttackOnlyImbue" ) );
});

test("the Macro skill editor is explicitly opt-in and stays in the UI", () => {
	assert.equal( experimentalOptions().macroSkillEditor, false );
	assert.equal( experimentalOptions( { macroSkillEditor: "true" } ).macroSkillEditor, false );
	const on = experimentalOptions( { macroSkillEditor: true } );
	assert.equal( on.macroSkillEditor, true );
	assert.equal( "macroSkillEditor" in experimentalGameplay( on ), false );
});

test("the WebTransport connection defaults on and one setting turns it off", () => {
	// #1451 step 3: WebTransport is the default connect; the WebSocket
	// stays the connect-time fallback, and the row remains the switch
	// back. Like the other default-on rows, only an explicit false
	// turns it off.
	assert.equal( experimentalOptions().webTransport, true );
	assert.equal( experimentalGameplay( experimentalOptions() ).webTransport, true );
	for ( const value of [ 1, "true", null, {}, "false", 0 ] ) {
		assert.equal( experimentalOptions( { webTransport: value } ).webTransport, true, JSON.stringify( value ) );
	}
	const off = experimentalOptions( { webTransport: false } );
	assert.equal( off.webTransport, false );
	assert.equal( experimentalGameplay( off ).webTransport, false );
});

test("the pickup pet item filter is off by default and only narrows inside itself", () => {
	// ground-item's PICKUP_KIND bits: gold 1, equipment 2, alchemy 4,
	// potions 8, other 16, pet gear 32, stones 64, event items 128; the mask reaches the worker only while the
	// filter row is on, so off is the native loop.
	for ( const value of [ undefined, null, {}, { petPickupFilter: "true" }, { petPickupFilter: 1 } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.petPickupFilter, false, JSON.stringify( value ) );
		assert.equal( experimentalGameplay( options ).petPickupKinds, undefined );
	}
	const on = experimentalOptions( { petPickupFilter: true } );
	assert.equal( experimentalGameplay( on ).petPickupKinds, 255 );
	// Kinds narrow only on an explicit false, never on a stored non-boolean.
	for ( const value of [ "false", 0, null ] ) {
		assert.equal(
			experimentalGameplay( experimentalOptions( { petPickupFilter: true, petFilterGold: value } ) )
				.petPickupKinds,
			255,
			JSON.stringify( value )
		);
	}
	assert.equal(
		experimentalGameplay( experimentalOptions( { petPickupFilter: true, petFilterGold: false } ) )
			.petPickupKinds,
		254
	);
	assert.equal(
		experimentalGameplay( experimentalOptions( {
			petPickupFilter: true,
			petFilterGold: false,
			petFilterEquipment: false,
			petFilterAlchemy: false,
			petFilterStones: false,
			petFilterPotions: false,
			petFilterEvent: false,
			petFilterOther: false,
			petFilterPetGear: false
		} ) ).petPickupKinds,
		0
	);
	// Kind switches stored without the master row still change nothing.
	assert.equal(
		experimentalGameplay( experimentalOptions( { petFilterGold: false } ) ).petPickupKinds,
		undefined
	);
	// Existing profiles without petFilterPetGear inherit petFilterOther so
	// turning Other off does not unexpectedly begin collecting pet gear.
	assert.equal( experimentalOptions( { petPickupFilter: true, petFilterOther: false } ).petFilterPetGear, false );
	assert.equal(
		experimentalOptions( { petPickupFilter: true, petFilterOther: false, petFilterPetGear: true } )
			.petFilterPetGear,
		true
	);
	// The stones and the event items left Alchemy and Other the same way.
	const older = experimentalOptions( { petPickupFilter: true, petFilterAlchemy: false, petFilterOther: false } );
	assert.deepEqual( [ older.petFilterStones, older.petFilterEvent ], [ false, false ] );
	const apart = experimentalOptions( {
		petPickupFilter: true,
		petFilterAlchemy: false,
		petFilterStones: true,
		petFilterOther: false,
		petFilterEvent: true
	} );
	assert.equal( experimentalGameplay( apart ).petPickupKinds, 1 | 2 | 8 | 64 | 128 );
});

test("compressed textures are on unless explicitly false, and the stored reader parses the saved key", () => {
	const { storedExperimentalOptions, EXPERIMENTAL_STORAGE_KEY } = experimentalModule;
	for ( const value of [ undefined, null, {}, { compressedTextures: 1 }, { compressedTextures: "false" } ] ) {
		assert.equal( experimentalOptions( value ).compressedTextures, true );
	}
	assert.equal( experimentalOptions( { compressedTextures: false } ).compressedTextures, false );
	const saved = new Map( [ [ EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { compressedTextures: false } ) ] ] );
	const storage = { getItem: key => saved.get( key ) ?? null };
	assert.equal( storedExperimentalOptions( storage ).options.compressedTextures, false );
	assert.equal( storedExperimentalOptions( { getItem: () => null } ).options.compressedTextures, true );
	assert.equal( storedExperimentalOptions( undefined ).options.compressedTextures, true );
	assert.throws( () => storedExperimentalOptions( { getItem: () => "{" } ) );
});

test("HD textures are off unless explicitly true, so an old profile never downloads the set", () => {
	for ( const value of [ undefined, null, {}, { hdTextures: 1 }, { hdTextures: "true" }, { hdTextures: false } ] ) {
		assert.equal( experimentalOptions( value ).hdTextures, false, JSON.stringify( value ) );
	}
	assert.equal( experimentalOptions( { hdTextures: true } ).hdTextures, true );
});

test("the whole-game download is off unless explicitly true, so an old profile installs the essentials only", () => {
	for (
		const value of [ undefined, null, {}, { wholeGameInstall: 1 }, { wholeGameInstall: "true" }, {
			wholeGameInstall: false
		} ]
	) {
		assert.equal( experimentalOptions( value ).wholeGameInstall, false, JSON.stringify( value ) );
	}
	assert.equal( experimentalOptions( { wholeGameInstall: true } ).wholeGameInstall, true );
});

test("BC7 textures are off unless explicitly true, so an old profile never asks for the set", () => {
	for (
		const value of [ undefined, null, {}, { bc7Textures: 1 }, { bc7Textures: "true" }, { bc7Textures: false } ]
	) {
		assert.equal( experimentalOptions( value ).bc7Textures, false, JSON.stringify( value ) );
	}
	assert.equal( experimentalOptions( { bc7Textures: true } ).bc7Textures, true );
});

test("profiles saved before the flips load with WebTransport, the SRO Macro and the Attendance Calendar on; a choice under the current key is kept", () => {
	const {
		storedExperimentalOptions,
		EXPERIMENTAL_STORAGE_KEY,
		PREVIOUS_EXPERIMENTAL_STORAGE_KEY,
		SECOND_EXPERIMENTAL_STORAGE_KEY,
		FIRST_EXPERIMENTAL_STORAGE_KEY
	} = experimentalModule;
	const storageOf = entries => {
		const saved = new Map( entries );
		return { getItem: key => saved.get( key ) ?? null };
	};
	// Saved before the macro flip under the previous key (platform.ts
	// wrote the whole options object, so a save under the old default
	// stored sroMacro: false): the flip reaches it, its other choices
	// carry over, and a webTransport choice stored under that key (made
	// under the already-flipped rule) is kept as written.
	const before = storedExperimentalOptions( storageOf( [
		[
			SECOND_EXPERIMENTAL_STORAGE_KEY,
			JSON.stringify( { sroMacro: false, webTransport: false, chatTimestamps: true } )
		]
	] ) );
	assert.equal( before.options.sroMacro, true );
	assert.equal( before.options.webTransport, false );
	assert.equal( before.options.chatTimestamps, true );
	assert.ok( before.raw && typeof before.raw === "object" && !("sroMacro" in before.raw) );
	// Saved before both flips under the oldest key: both rows take the
	// new defaults, and the other choices carry over.
	const oldest = storedExperimentalOptions( storageOf( [
		[
			FIRST_EXPERIMENTAL_STORAGE_KEY,
			JSON.stringify( { webTransport: false, sroMacro: false, chatTimestamps: true } )
		]
	] ) );
	assert.equal( oldest.options.webTransport, true );
	assert.equal( oldest.options.sroMacro, true );
	assert.equal( oldest.options.chatTimestamps, true );
	assert.ok(
		oldest.raw && typeof oldest.raw === "object" && !("webTransport" in oldest.raw) &&
			!("sroMacro" in oldest.raw)
	);
	// Stored under the current key after the flips: explicit offs stay off.
	const after = storedExperimentalOptions( storageOf( [
		[ SECOND_EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { chatTimestamps: true } ) ],
		[ EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { webTransport: false, sroMacro: false } ) ]
	] ) );
	assert.equal( after.options.webTransport, false );
	assert.equal( after.options.sroMacro, false );
	// The current key wins even when both older keys are also present.
	const both = storedExperimentalOptions( storageOf( [
		[
			FIRST_EXPERIMENTAL_STORAGE_KEY,
			JSON.stringify( { webTransport: false, sroMacro: false, chatTimestamps: false } )
		],
		[ SECOND_EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { sroMacro: false, chatTimestamps: false } ) ],
		[
			EXPERIMENTAL_STORAGE_KEY,
			JSON.stringify( { webTransport: false, sroMacro: false, chatTimestamps: true } )
		]
	] ) );
	assert.equal( both.options.webTransport, false );
	assert.equal( both.options.sroMacro, false );
	assert.equal( both.options.chatTimestamps, true );
	// The previous key wins over the oldest one.
	const chained = storedExperimentalOptions( storageOf( [
		[ FIRST_EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { chatTimestamps: false } ) ],
		[ SECOND_EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { chatTimestamps: true } ) ]
	] ) );
	assert.equal( chained.options.chatTimestamps, true );
	// The Attendance Calendar flip (owner, 2026-12-05): every older key
	// drops its stored attendanceCalendar, so a profile saved off under
	// the old default turns on; under the current key an off stays off.
	for (
		const key of [
			PREVIOUS_EXPERIMENTAL_STORAGE_KEY,
			SECOND_EXPERIMENTAL_STORAGE_KEY,
			FIRST_EXPERIMENTAL_STORAGE_KEY
		]
	) {
		const old = storedExperimentalOptions( storageOf( [
			[ key, JSON.stringify( { attendanceCalendar: false, chatTimestamps: true } ) ]
		] ) );
		assert.equal( old.options.attendanceCalendar, true, key );
		assert.equal( old.options.chatTimestamps, true, key );
	}
	const kept = storedExperimentalOptions( storageOf( [
		[ EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { attendanceCalendar: false } ) ]
	] ) );
	assert.equal( kept.options.attendanceCalendar, false );
	// The previous key wins over the two older ones.
	const latest = storedExperimentalOptions( storageOf( [
		[ SECOND_EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { chatTimestamps: false } ) ],
		[ PREVIOUS_EXPERIMENTAL_STORAGE_KEY, JSON.stringify( { chatTimestamps: true } ) ]
	] ) );
	assert.equal( latest.options.chatTimestamps, true );
});

test("profiles saved before the Features menu load its six rows on; a choice under the current key is kept (#5856)", () => {
	const {
		storedExperimentalOptions,
		EXPERIMENTAL_STORAGE_KEY,
		FOURTH_EXPERIMENTAL_STORAGE_KEY,
		PREVIOUS_EXPERIMENTAL_STORAGE_KEY,
		SECOND_EXPERIMENTAL_STORAGE_KEY,
		FIRST_EXPERIMENTAL_STORAGE_KEY
	} = experimentalModule;
	const storageOf = entries => {
		const saved = new Map( entries );
		return { getItem: key => saved.get( key ) ?? null };
	};
	const rows = [ "eventCalendar", "uniqueStatus", "uniqueHistory", "dynamicRanking", "jobHonor", "mainMenu" ];
	const off = Object.fromEntries( [ ...rows.map( row => [ row, false ] ), [ "chatTimestamps", true ] ] );
	for (
		const key of [
			FOURTH_EXPERIMENTAL_STORAGE_KEY,
			PREVIOUS_EXPERIMENTAL_STORAGE_KEY,
			SECOND_EXPERIMENTAL_STORAGE_KEY,
			FIRST_EXPERIMENTAL_STORAGE_KEY
		]
	) {
		const old = storedExperimentalOptions( storageOf( [ [ key, JSON.stringify( off ) ] ] ) );
		for ( const row of rows ) assert.equal( old.options[row], true, `${key} ${row}` );
		assert.equal( old.options.chatTimestamps, true, key );
	}
	const kept = storedExperimentalOptions( storageOf( [ [ EXPERIMENTAL_STORAGE_KEY, JSON.stringify( off ) ] ] ) );
	for ( const row of rows ) assert.equal( kept.options[row], false, row );
});

test("job kill notices are on unless explicitly false and reach the worker's gameplay slice", () => {
	for ( const value of [ undefined, null, {}, { jobKillNotices: 1 }, { jobKillNotices: "false" } ] ) {
		assert.equal( experimentalOptions( value ).jobKillNotices, true );
	}
	const off = experimentalOptions( { jobKillNotices: false } );
	assert.equal( off.jobKillNotices, false );
	assert.equal( experimentalGameplay( off ).jobKillNotices, false );
	assert.equal( "jobKillNotices" in experimentalVideo( experimentalOptions( {} ) ), false );
});

test("drop and plus notices are on unless explicitly false and reach the worker's gameplay slice", () => {
	for ( const value of [ undefined, null, {}, { dropPlusNotices: 1 }, { dropPlusNotices: "false" } ] ) {
		assert.equal( experimentalOptions( value ).dropPlusNotices, true );
	}
	const off = experimentalOptions( { dropPlusNotices: false } );
	assert.equal( off.dropPlusNotices, false );
	assert.equal( off.jobKillNotices, true );
	assert.equal( experimentalGameplay( off ).dropPlusNotices, false );
	assert.equal( "dropPlusNotices" in experimentalVideo( experimentalOptions( {} ) ), false );
});

test("the retired plus seven row is never read, and a profile that saved it keeps every other row (#3681)", () => {
	const saved = experimentalOptions( { plusSevenNotices: false, dropPlusNotices: false, breakNotices: false } );
	assert.equal( "plusSevenNotices" in saved, false );
	assert.equal( "plusSevenNotices" in experimentalGameplay( saved ), false );
	assert.equal( saved.dropPlusNotices, false );
	assert.equal( saved.breakNotices, false );
	assert.equal( saved.jobKillNotices, true );
});

test("item break notices are on unless explicitly false, stay out of the video slice, and never widen another notice row", () => {
	for ( const value of [ undefined, null, {}, { breakNotices: 1 }, { breakNotices: "false" } ] ) {
		assert.equal( experimentalOptions( value ).breakNotices, true );
	}
	const off = experimentalOptions( { breakNotices: false } );
	assert.equal( off.breakNotices, false );
	assert.equal( off.jobKillNotices, true );
	assert.equal( off.dropPlusNotices, true );
	assert.equal( experimentalGameplay( off ).breakNotices, false );
	assert.equal( experimentalGameplay( experimentalOptions( { dropPlusNotices: false } ) ).breakNotices, true );
	assert.equal( "breakNotices" in experimentalVideo( experimentalOptions( {} ) ), false );
});

test("V hides pets and transports only when explicitly on, and reaches the renderer's slice", () => {
	for ( const value of [ undefined, null, {}, { vHidesCompanions: 1 }, { vHidesCompanions: "true" } ] ) {
		assert.equal( experimentalOptions( value ).vHidesCompanions, false );
	}
	const on = experimentalOptions( { vHidesCompanions: true } );
	assert.equal( on.vHidesCompanions, true );
	assert.equal( experimentalVideo( on ).vHidesCompanions, true );
	assert.ok( EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "vHidesCompanions" ) ) );
});

test("exchange click shortcuts are on unless explicitly false and stay out of the worker's slices", () => {
	for (
		const value of [ undefined, null, {}, { exchangeClickShortcuts: 1 }, { exchangeClickShortcuts: "false" } ]
	) {
		assert.equal( experimentalOptions( value ).exchangeClickShortcuts, true );
	}
	assert.equal( experimentalOptions( { exchangeClickShortcuts: false } ).exchangeClickShortcuts, false );
	assert.equal( "exchangeClickShortcuts" in experimentalVideo( experimentalOptions( {} ) ), false );
	assert.equal( "exchangeClickShortcuts" in experimentalGameplay( experimentalOptions( {} ) ), false );
});

test("smooth camera is on unless explicitly false and reaches the renderer's slice", () => {
	for ( const value of [ undefined, null, {}, { smoothCamera: 1 }, { smoothCamera: "false" } ] ) {
		assert.equal( experimentalOptions( value ).smoothCamera, true );
	}
	const off = experimentalOptions( { smoothCamera: false } );
	assert.equal( off.smoothCamera, false );
	assert.equal( experimentalVideo( off ).smoothCamera, false );
});

test("enchant sparks are on unless explicitly false and reach the renderer's slice", () => {
	for ( const value of [ undefined, null, {}, { enchantSparks: 1 }, { enchantSparks: "false" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.enchantSparks, true );
		assert.equal( experimentalVideo( options ).enchantSparks, true );
	}
	const off = experimentalOptions( { enchantSparks: false } );
	assert.equal( off.enchantSparks, false );
	assert.equal( experimentalVideo( off ).enchantSparks, false );
});

test("homing projectiles default off (native captured endpoint) and reach the worker's gameplay slice when enabled", () => {
	for ( const value of [ undefined, null, {}, { homingProjectiles: 1 }, { homingProjectiles: "true" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.homingProjectiles, false );
		assert.equal( experimentalGameplay( options ).homingProjectiles, false );
		assert.equal( "homingProjectiles" in experimentalVideo( options ), false );
	}
	const on = experimentalOptions( { homingProjectiles: true } );
	assert.equal( on.homingProjectiles, true );
	assert.equal( experimentalGameplay( on ).homingProjectiles, true );
	assert.ok(
		EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "homingProjectiles" ) )
	);
});

test("quest marker colours default on and only an explicit false keeps the native scrolls", () => {
	for ( const value of [ undefined, null, {}, { questMarkerColors: 1 }, { questMarkerColors: "false" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.questMarkerColors, true );
		assert.equal( experimentalGameplay( options ).questMarkerColors, true );
		assert.equal( "questMarkerColors" in experimentalVideo( options ), false );
	}
	const off = experimentalOptions( { questMarkerColors: false } );
	assert.equal( off.questMarkerColors, false );
	assert.equal( experimentalGameplay( off ).questMarkerColors, false );
	const row = EXPERIMENTAL_TABS.flatMap( tab => experimentalRows( tab ) ).find( row =>
		row.key === "questMarkerColors"
	);
	assert.equal( row?.origin, "later-native:v1.696" );
});

test("pet panel click-to-open defaults on (BUG-086) and stays out of the worker's slices", () => {
	for ( const value of [ undefined, null, {}, { petClickOpensWindow: 1 }, { petClickOpensWindow: "true" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.petClickOpensWindow, true );
		assert.equal( "petClickOpensWindow" in experimentalGameplay( options ), false );
		assert.equal( "petClickOpensWindow" in experimentalVideo( options ), false );
	}
	const off = experimentalOptions( { petClickOpensWindow: false } );
	assert.equal( off.petClickOpensWindow, false );
	assert.ok(
		EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "petClickOpensWindow" ) )
	);
});

test("pickup pet transfer & auto-sell defaults off and stays out of the worker's slices", () => {
	for ( const value of [ undefined, null, {}, { petBagActions: 1 }, { petBagActions: "true" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.petBagActions, false );
		assert.equal( "petBagActions" in experimentalGameplay( options ), false );
		assert.equal( "petBagActions" in experimentalVideo( options ), false );
	}
	const on = experimentalOptions( { petBagActions: true } );
	assert.equal( on.petBagActions, true );
	assert.ok(
		EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "petBagActions" ) )
	);
});

test("the expanded world map has no option and no row; the server's switch owns it", () => {
	for ( const value of [ undefined, {}, { expandedWorldMap: true } ] ) {
		assert.equal( "expandedWorldMap" in experimentalOptions( value ), false );
	}
	assert.ok(
		!EXPERIMENTAL_TABS.some( tab =>
			experimentalRows( tab ).some( row => String( row.key ) === "expandedWorldMap" )
		)
	);
});

test("interpolated own movement has no option, no row, and no video slice (#1564)", () => {
	for ( const value of [ undefined, null, {}, { interpolatedOwnWalk: false }, { interpolatedOwnWalk: "false" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( "interpolatedOwnWalk" in options, false );
		assert.equal( "interpolatedOwnWalk" in experimentalVideo( options ), false );
	}
	assert.ok(
		!EXPERIMENTAL_TABS.some( tab =>
			experimentalRows( tab ).some( row => String( row.key ) === "interpolatedOwnWalk" )
		)
	);
});

test("quest target markers default off (tracked quest only) and stay out of the worker's slices", () => {
	for ( const value of [ undefined, null, {}, { questTrackerMarkers: 1 }, { questTrackerMarkers: "true" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.questTrackerMarkers, false );
		assert.equal( "questTrackerMarkers" in experimentalGameplay( options ), false );
		assert.equal( "questTrackerMarkers" in experimentalVideo( options ), false );
	}
	const on = experimentalOptions( { questTrackerMarkers: true } );
	assert.equal( on.questTrackerMarkers, true );
	assert.ok(
		EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "questTrackerMarkers" ) )
	);
});

test("the guide waypoint default is off and stays out of the worker's slices (#3394)", () => {
	for ( const value of [ undefined, null, {}, { guideWaypoint: 1 }, { guideWaypoint: "true" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.guideWaypoint, false );
		assert.equal( "guideWaypoint" in experimentalGameplay( options ), false );
		assert.equal( "guideWaypoint" in experimentalVideo( options ), false );
	}
	const on = experimentalOptions( { guideWaypoint: true } );
	assert.equal( on.guideWaypoint, true );
	assert.ok(
		EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "guideWaypoint" ) )
	);
});

test("the movement speed default is off and stays out of the worker's slices", () => {
	for ( const value of [ undefined, null, {}, { movementSpeed: 1 }, { movementSpeed: "true" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.movementSpeed, false );
		assert.equal( "movementSpeed" in experimentalGameplay( options ), false );
		assert.equal( "movementSpeed" in experimentalVideo( options ), false );
	}
	assert.equal( experimentalOptions( { movementSpeed: true } ).movementSpeed, true );
});

test("unique spawn points default on, only an explicit false turns them off, and stay out of the worker", () => {
	for ( const value of [ undefined, null, {}, { uniqueSpawnPoints: 0 }, { uniqueSpawnPoints: "false" } ] ) {
		const options = experimentalOptions( value );
		assert.equal( options.uniqueSpawnPoints, true );
		assert.equal( "uniqueSpawnPoints" in experimentalGameplay( options ), false );
		assert.equal( "uniqueSpawnPoints" in experimentalVideo( options ), false );
	}
	assert.equal( experimentalOptions( { uniqueSpawnPoints: false } ).uniqueSpawnPoints, false );
	assert.ok(
		EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "uniqueSpawnPoints" ) )
	);
});

test("attack-pet training has no experimental toggle or saved opt-out", () => {
	for ( const enabled of [ false, true ] ) {
		assert.equal(
			Object.hasOwn( experimentalOptions( { attackPetTraining: enabled } ), "attackPetTraining" ),
			false
		);
	}
	assert.equal(
		EXPERIMENTAL_TABS.some( tab =>
			experimentalRows( tab ).some( row => String( row.key ) === "attackPetTraining" )
		),
		false
	);
});

test("unlimited zoom out is off unless explicitly true, with its row", () => {
	assert.equal( experimentalOptions( {} ).unlimitedZoom, false );
	assert.equal( experimentalOptions( { unlimitedZoom: 1 } ).unlimitedZoom, false );
	assert.equal( experimentalOptions( { unlimitedZoom: "true" } ).unlimitedZoom, false );
	assert.equal( experimentalOptions( { unlimitedZoom: true } ).unlimitedZoom, true );
	assert.ok( EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "unlimitedZoom" ) ) );
});

test("item links in chat are on unless explicitly false", () => {
	assert.equal( experimentalOptions( {} ).chatItemLinks, true );
	assert.equal( experimentalOptions( { chatItemLinks: false } ).chatItemLinks, false );
	assert.equal( experimentalOptions( { chatItemLinks: "no" } ).chatItemLinks, true );
	assert.ok( EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "chatItemLinks" ) ) );
});

test("other players' effects default to all; only an explicit step saves", () => {
	// Port-only (#3921): "all" is the native frame.
	for (
		const value of [ undefined, null, {}, { otherPlayerEffects: "ALL" }, { otherPlayerEffects: 1 }, {
			otherPlayerEffects: true
		} ]
	) {
		assert.equal( experimentalOptions( value ).otherPlayerEffects, "all", JSON.stringify( value ) );
	}
	assert.equal( experimentalOptions( { otherPlayerEffects: "simplified" } ).otherPlayerEffects, "simplified" );
	assert.equal( experimentalOptions( { otherPlayerEffects: "none" } ).otherPlayerEffects, "none" );
	assert.equal( experimentalOptions( { otherPlayerEffects: "all" } ).otherPlayerEffects, "all" );
	assert.ok(
		EXPERIMENTAL_TABS.some( tab => experimentalRows( tab ).some( row => row.key === "otherPlayerEffects" ) )
	);
});
