/*
===========================================================================

experimental-hud.test.mjs - the Experimental window: rows, drafts, tabs

The window side of the Experimental feature: drafts that only Confirm
persists, Default that only edits the draft, the tab census that covers
every preference once, rows that list only while their set ships, and
the list's scroll and drag.
The option-value semantics live in experimental-options.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { OFF } from "../helpers/experimental-off.mjs";

const experimentalModule = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { experimentalOptions, experimentalVideo } = experimentalModule;
const { createExperimentalHud, experimentalTabs, installStatusText } = await import(
	"../../src/engine/runtime/ui/hud/experimental-hud.ts"
);
const { experimentalRows, EXPERIMENTAL_TABS } = await import( "../../src/engine/foundation/ui/experimental-tabs.ts" );

test("skipping the 3D title is optional and only a confirmed preference persists", () => {
	assert.equal( experimentalOptions().skipTitleScene, false );
	assert.equal( experimentalOptions( { skipTitleScene: "true" } ).skipTitleScene, false );
	const hud = createExperimentalHud();
	hud.open();
	hud.toggle( "skipTitleScene" );
	assert.equal( hud.state().saved.skipTitleScene, false );
	assert.equal( experimentalOptions( JSON.parse( JSON.stringify( hud.confirm() ) ) ).skipTitleScene, true );
});

test("safe loading defaults off and persists only after Confirm", () => {
	for ( const value of [ undefined, null, {}, { safeLoadingScreen: "true" }, { safeLoadingScreen: 1 } ] ) {
		assert.equal( experimentalOptions( value ).safeLoadingScreen, false );
	}
	assert.equal( experimentalOptions( { safeLoadingScreen: true } ).safeLoadingScreen, true );
	const hud = createExperimentalHud();
	hud.open();
	hud.toggle( "safeLoadingScreen" );
	assert.equal( hud.state().saved.safeLoadingScreen, false );
	hud.open();
	assert.equal( hud.state().draft.safeLoadingScreen, false, "closing discards the unconfirmed toggle" );
	hud.toggle( "safeLoadingScreen" );
	const saved = hud.confirm();
	const restored = createExperimentalHud();
	restored.restore( experimentalOptions( JSON.parse( JSON.stringify( saved ) ) ) );
	assert.equal( restored.state().saved.safeLoadingScreen, true );
	restored.reset();
	assert.equal( restored.state().saved.safeLoadingScreen, true, "Default only changes the draft" );
	assert.equal( restored.confirm().safeLoadingScreen, false );
});

test("the HD row is listed only while the published build carries the set (#2800)", () => {
	const world = /** @type {import("../../src/engine/contracts/session").SessionState} */ ({
		phase: "world",
		huntingGuide: { url: "http://localhost/hunting.json", bytes: 1, overlay: true }
	});
	const keys = tabs => tabs.flatMap( tab => experimentalRows( tab ).map( row => row.key ) );
	assert.ok( keys( experimentalTabs( world, true ) ).includes( "hdTextures" ), "the set is published" );
	assert.ok( keys( experimentalTabs( null, true ) ).includes( "hdTextures" ), "also outside the world list" );
	for ( const session of [ world, null, undefined ] ) {
		const tabs = experimentalTabs( session, false );
		assert.ok( !keys( tabs ).includes( "hdTextures" ), "no set, no row to toggle dead" );
		assert.ok(
			tabs.every( tab => tab.sections.length > 0 && tab.sections.every( section => section.rows.length > 0 ) ),
			"no section or tab is left empty"
		);
	}
});

test("experimental drafts require Confirm and Default only changes the draft", () => {
	const hud = createExperimentalHud();
	assert.equal( hud.state().saved.chatTimestamps, false );
	hud.open();
	hud.toggle( "chatTimestamps" );
	assert.equal( hud.state().draft.chatTimestamps, true );
	assert.equal( hud.state().saved.chatTimestamps, false );
	hud.open();
	assert.equal( hud.state().draft.chatTimestamps, false );
	hud.toggle( "chatTimestamps" );
	assert.deepEqual( hud.confirm(), { ...OFF, chatTimestamps: true } );
	hud.reset();
	assert.equal( hud.state().draft.chatTimestamps, false );
	assert.equal( hud.state().saved.chatTimestamps, true );
	hud.open();
	assert.equal( hud.state().draft.chatTimestamps, true );
	hud.reset();
	assert.deepEqual( hud.confirm(), OFF );
	hud.restore( { ...OFF, chatTimestamps: true } );
	assert.deepEqual( hud.state(), {
		saved: { ...OFF, chatTimestamps: true },
		draft: { ...OFF, chatTimestamps: true },
		tab: 0,
		scroll: 0
	} );
});

/*
================
Developer diagnostics opt-in
================
*/
test("diagnostics default off and follow the same draft lifecycle", () => {
	for ( const value of [ undefined, null, [], {}, { developerDiagnostics: "true" }, { developerDiagnostics: 1 } ] ) {
		assert.equal( experimentalOptions( value ).developerDiagnostics, false );
	}
	const hud = createExperimentalHud();
	hud.toggle( "developerDiagnostics" );
	assert.equal( hud.state().draft.developerDiagnostics, true );
	assert.equal( hud.state().saved.developerDiagnostics, false );
	hud.open();
	assert.equal( hud.state().draft.developerDiagnostics, false );
	hud.toggle( "developerDiagnostics" );
	assert.equal( hud.confirm().developerDiagnostics, true );
	hud.reset();
	assert.equal( hud.state().saved.developerDiagnostics, true );
	hud.open();
	assert.equal( hud.state().draft.developerDiagnostics, true );
	hud.reset();
	assert.equal( hud.confirm().developerDiagnostics, false );
});

test("a saved preference holding the retired relief and horizon rows loads cleanly and ignores them", () => {
	// Both rows were removed at the owner's request (2026-10-11): a browser
	// that saved them on still loads, the keys are dropped, and the other
	// stages keep their saved values.
	const saved = { terrainRelief: true, texturedHorizon: true, heightFog: true, renderScale: 75 };
	const options = experimentalOptions( saved );
	assert.deepEqual( options, { ...OFF, heightFog: true, renderScale: 75 } );
	assert.equal( "terrainRelief" in options, false );
	assert.equal( "texturedHorizon" in experimentalVideo( options ), false );
	const ids = /** @type {string[]} */ (EXPERIMENTAL_TABS.flatMap( experimentalRows ).map( row => row.key ));
	assert.ok( !ids.includes( "terrainRelief" ) && !ids.includes( "texturedHorizon" ) );
});

test("new Experimental preferences persist only on Confirm and Default remains a draft", () => {
	for (
		const key of /** @type {const} */ ([
			"dynamicSun",
			"floatBloom",
			"hdrToneMap",
			"sunShadow",
			"perPixelLighting",
			"ambientOcclusion"
		])
	) {
		const hud = createExperimentalHud();
		hud.open();
		hud.toggle( key );
		assert.deepEqual( hud.state().saved, OFF );
		const saved = hud.confirm();
		assert.deepEqual( saved, { ...OFF, [key]: true } );
		const restored = createExperimentalHud();
		restored.restore( experimentalOptions( JSON.parse( JSON.stringify( saved ) ) ) );
		restored.open();
		assert.equal( restored.state().draft[key], true );
		restored.reset();
		assert.deepEqual( restored.state().draft, OFF );
		assert.equal( restored.state().saved[key], true );
		restored.open();
		assert.equal( restored.state().draft[key], true, "Unconfirmed Default must be discarded" );
		restored.reset();
		assert.deepEqual( restored.confirm(), OFF );
		restored.open();
		assert.deepEqual( restored.state().draft, OFF );
	}
});

/*
================
Tabs
================
*/
test("nine tabs group every preference once, in the spec's sections", () => {
	assert.deepEqual( EXPERIMENTAL_TABS.map( tab => tab.title ), [
		"Graphics",
		"Interface",
		"Game",
		"Map",
		"Notices",
		"Pets",
		"Macro",
		"Events",
		"System"
	] );
	assert.deepEqual( EXPERIMENTAL_TABS[0].sections.map( section => section.title ), [
		"Image",
		"Light and sky",
		"Textures and effects"
	] );
	// The 4x multisampled scene sits beside the post-process anti-aliasing.
	const image = EXPERIMENTAL_TABS[0].sections[0].rows.map( row => row.key );
	assert.equal( image.indexOf( "msaa" ), image.indexOf( "postProcessing" ) + 1 );
	// Scene FXAA, the cheap edge smoothing, follows MSAA.
	assert.equal( image.indexOf( "sceneFxaa" ), image.indexOf( "msaa" ) + 1 );
	assert.deepEqual( EXPERIMENTAL_TABS[5].sections[1].rows.map( row => row.key ), [
		"petBagActions",
		"petPickupFilter",
		"petFilterGold",
		"petFilterEquipment",
		"petFilterAlchemy",
		"petFilterStones",
		"petFilterPotions",
		"petFilterEvent",
		"petFilterOther",
		"petFilterPetGear",
		"petGearFilter"
	] );
	const keys = EXPERIMENTAL_TABS.flatMap( tab => experimentalRows( tab ).map( row => row.key ) );
	// Every option has a row.
	// 65: the Entire-map level checkbox (#3258) left when the v1.188
	// window's own foot checkbox became the map's native switch, and the
	// unique spawn points row (#3417) joined World map (M); 66: Silent wing
	// flight (#3547) joined Sound and connection; 65: Water refraction left
	// at the owner's request (2026-11-15); 66: the Christmas carols row
	// joined Sound and connection; 65: Plus +7 notices left once success
	// notices began at +8 (#3681); 66: the SRO Macro (#3907) joined Combat;
	// 57: nine rows that only fixed what the original got wrong became plain
	// defaults (owner 2026-11-21); 58: the guide's hunting-ground waypoint
	// (#3394) joined Map and minimap; 59: the Event Calendar (#3532)
	// joined Game; 60: the Unique Status window (#3531) joined Combat;
	// 61: the Consignment Market's menu entry (#3529) joined Combat;
	// 62: the Job Honor Rank (#3530) joined Game; 63: the login
	// Maintenance notice (#3925) joined Game; 64: the smallest-stack
	// reload (#4527) joined Combat; 65: the queued-cast prediction (#4740)
	// joined Combat; 66: the Attendance Calendar (#3255) joined Game; 67:
	// Staff nameplates (#4851) joined Textures and effects; 68: Hide
	// weather joined Light and sky; 69: the v1.696 interface (#5118) joined Windows, hidden until the HUD is complete;
	// 70: the BC7 textures row (#2060) joined Textures and effects;
	// 71: Other players' effects (#3921) joined Textures and effects;
	// 72: the Player menu on click (#3924) opened the Players section;
	// 73: the whole-game download (#3926) joined Downloads; 74: Unlimited
	// zoom out joined Movement and camera; 75: the Unique History window
	// (#4961) joined Combat; 76: the Guild GP history row (#3917) joined
	// Windows; 77: the Main Menu entries (#4962) joined Events; 78: the
	// Dynamic Ranking window (#4960) joined Combat; 79: the Grant Name
	// entry (#4959) joined Events; 80: Dungeon floor footsteps (#5802)
	// joined Sound and connection. 78: the Grant Name and Consignment
	// market rows retired when the Features menu replaced the System and
	// Main Menu entries they added (#5856); 79: Reopen the Server Mission
	// joined Events (owner, 2026-12-06); 80: the Fortress introduction
	// row (#5341) joined Windows; 78: the Item Mall's Buying list
	// (#2269) and categories (#3257) rows retired - the lists and the
	// later rail are the v1.696 client's own (#3916), not options.
	// The Server Mission gauge (#3803) itself has no row: it is the v1.696
	// client's own window, native here; only its reopen is port-only.
	// Retail typos are fixed in the reviewed English table
	// (englishCorrections.json), not by a row.
	// 80: the optional Auto Hunt center and DoT rows joined Combat.
	// 81: Warlock DoT icons (#6071) joined Game → Combat.
	// 83: custom monster-grade policies and the custom munition return.
	// 84: custom attack-only Auto-Skills imbues.
	// 86: the developer Replay recorder (#6049) joined Interface → Other.
	// 87: the attendance reward notice (wave 1 slice 9) joined Game.
	// 88: Quest marker colours (v1.696 marks) joined Interface → Other.
	// 89: the ranked PvP queue joined Game's Combat section.
	// 91: the quest tracker's header joined Interface → Windows and the
	// Item Mall page title joined Items and mall (owner, 2026-12-12).
	// +1: the Server Missions gauge (owner F46) joined the Server Mission row's section.
	// 95: optional normal hits with an empty Attack list joined Macro.
	// Portal arrival and dungeon footing now follow travel and terrain directly.
	// 94: inventory-backed recovery in the original T window.
	// 96: attack-pet gear pickup filter toggle and modal row joined Pets -> Pickup pet.
	// 97: party-only resurrection joined Auto-Hunt.
	// 98: Skip 3D intro joined Interface > Other.
	// 99: Pickup pet transfer & auto-sell joined Pets > Pickup pet.
	// 100: the Temple area Point window (later-native v1.696, #5994) joined Events.
	// 102: Auto-translate chat and Translate to joined Interface > Chat.
	// 103: the Enraged Berserk aura joined the Other players' effects section.
	// 106: the Click bar, the custom skill bar keys and their Choose the keys
	// button joined Interface.
	// 107: the pet's skills in Auto-Skills joined Macro.
	// 109: Trade tax card joined Interface > Items and mall.
	// 110: Lower input delay joined Graphics > Image.
	// 111: Movement speed joined Map > Map and minimap.
	// 112: Hide junk drops joined Map > Ground.
	// 116: Ferry boats join firework shows and the expanded pet item filter.
	assert.equal( keys.length, 116 );
	assert.ok( keys.includes( "ferryBoats" ) && keys.includes( "fireworkShows" ) );
	assert.equal(
		experimentalRows( EXPERIMENTAL_TABS[6] ).find( row => row.key === "macroPartyRevive" )?.origin,
		"custom"
	);
	assert.equal(
		experimentalRows( EXPERIMENTAL_TABS[6] ).find( row => row.key === "unifiedPotionRecovery" )?.origin,
		"custom"
	);
	assert.equal(
		experimentalRows( EXPERIMENTAL_TABS[6] ).find( row => row.key === "macroEmptyAttackSwing" )?.origin,
		"custom"
	);
	for ( const key of /** @type {const} */ ([ "flexibleGameWindows", "macroHuntDropdowns", "macroPotionSliders" ]) ) {
		assert.ok( keys.includes( key ) );
	}
	const combat = EXPERIMENTAL_TABS[2].sections.find( section => section.title === "Combat" );
	assert.equal( combat?.rows.find( row => row.key === "warlockDotIcons" )?.origin, "custom" );
	assert.ok( !combat?.rows.some( row => String( row.id ) === "experimental-macro-attack-only-imbue" ) );
	assert.equal(
		EXPERIMENTAL_TABS[6].sections[0].rows.find( row => row.key === "macroSkillEditor" )?.origin,
		"custom"
	);
	assert.equal( combat?.rows.find( row => row.key === "pvpQueue" )?.origin, "custom" );
	const { macroBerserkMode, macroMonsterPriority, ...rowDefaults } = OFF;
	// Choose the keys is a button: it opens a window and saves no value.
	const options = keys.filter( key => key !== "quickbarKeyEditor" );
	assert.deepEqual( options.sort(), Object.keys( rowDefaults ).sort() );
	const kinds = EXPERIMENTAL_TABS.flatMap( experimentalRows ).filter( row => row.parent );
	assert.deepEqual(
		kinds.map( row => [ row.key, row.parent ] ),
		[
			[ "quickbarKeyEditor", "quickbarKeys" ],
			[ "chatTranslateLanguage", "chatAutoTranslate" ],
			...[
				"petFilterGold",
				"petFilterEquipment",
				"petFilterAlchemy",
				"petFilterStones",
				"petFilterPotions",
				"petFilterEvent",
				"petFilterOther",
				"petFilterPetGear",
				"petGearFilter"
			].map(
				key => [
					key,
					"petPickupFilter"
				]
			)
		]
	);
	const ids = EXPERIMENTAL_TABS.flatMap( tab => experimentalRows( tab ).map( row => row.id ) );
	assert.equal( new Set( ids ).size, ids.length );
	const hud = createExperimentalHud();
	hud.selectTab( 4 );
	assert.equal( hud.state().tab, 4 );
	hud.open();
	assert.equal( hud.state().tab, 0 );
	assert.throws( () => hud.selectTab( EXPERIMENTAL_TABS.length ) );
	assert.throws( () => hud.selectTab( -1 ) );
});

test("a drag moves whole rows past half a row and keeps the rest", () => {
	const hud = createExperimentalHud();
	hud.scroll( 2, 5 );
	// A 1-pixel jitter toward the top leaves the list where it is.
	hud.drag( -1, 46, 5 );
	assert.equal( hud.state().scroll, 2 );
	hud.drag( 30, 46, 5 );
	assert.equal( hud.state().scroll, 3 );
	hud.drag( -30, 46, 5 );
	assert.equal( hud.state().scroll, 2 );
	assert.equal( hud.endDrag(), false, "it moved rows: not a click" );
});

test("a gesture under the click slop is a click and moves nothing", () => {
	const hud = createExperimentalHud();
	hud.drag( 3, 46, 5 );
	hud.drag( -2, 46, 5 );
	assert.equal( hud.endDrag(), true );
	assert.equal( hud.state().scroll, 0 );
	hud.drag( 20, 46, 5 );
	assert.equal( hud.endDrag(), false, "past the slop it is a drag, even without a row step" );
});

test("gating drops the guide row without a world session, and no HD set drops HD", () => {
	// No world session: no hunting guide, so its row goes. World map (M)
	// stays: the unique spawn points row (#3417) needs no session.
	const worldMap = ( session ) =>
		experimentalTabs( session, false ).find( tab => tab.title === "Map" )?.sections.find(
			section => section.title === "World map (M)"
		);
	assert.deepEqual( worldMap( null )?.rows.map( row => row.key ), [ "uniqueSpawnPoints" ] );
	const world = /** @type {any} */ ({ phase: "world", huntingGuide: { url: "fixture", bytes: 1, overlay: true } });
	assert.deepEqual(
		worldMap( world )?.rows.map( row => row.key ),
		[ "monsterGuide", "uniqueSpawnPoints" ],
		"with a session the guide's row is listed"
	);
	// An atlas without the overlay (SRO_HUNTING_GUIDE off, #3489) feeds
	// the M window's lists but offers no guide row.
	const atlasOnly = /** @type {any} */ ({ phase: "world", huntingGuide: { url: "fixture", bytes: 1 } });
	assert.deepEqual( worldMap( atlasOnly )?.rows.map( row => row.key ), [ "uniqueSpawnPoints" ] );
	assert.ok( !experimentalRows( experimentalTabs( null, false )[0] ).some( row => row.key === "hdTextures" ) );
});

test("the whole-game row's status line: progress, pause reasons and storage (#3926)", () => {
	/** @type {( overrides?: Partial<import("../../src/engine/contracts/assets").BackgroundInstallStatus> ) => import("../../src/engine/contracts/assets").BackgroundInstallStatus} */
	const status = ( overrides = {} ) => ({
		started: true,
		done: false,
		fetched: 0,
		skipped: 0,
		failed: 0,
		wholeGame: true,
		phase: "rest",
		pauseReason: null,
		installed: 0,
		total: 10,
		essentialsTotal: 4,
		restTotal: 6,
		storage: null,
		...overrides
	});
	// Nothing reported yet: the static description stands alone.
	assert.equal( installStatusText( null ), "" );
	assert.equal( installStatusText( status( { phase: "waiting" } ) ), "" );
	assert.equal( installStatusText( status( { phase: "essential", installed: 2 } ) ), " Essentials 2 of 4" );
	assert.equal( installStatusText( status( { installed: 7 } ) ), " 7 of 10 files" );
	assert.equal(
		installStatusText( status( { phase: "paused", pauseReason: "data-saver", installed: 4 } ) ),
		" Paused: data saver is on"
	);
	assert.equal(
		installStatusText( status( { phase: "paused", pauseReason: "slow-network" } ) ),
		" Paused: the connection is slow"
	);
	assert.equal(
		installStatusText( status( { phase: "paused", pauseReason: "quota" } ) ),
		" Paused: not enough storage room"
	);
	// Off with the essentials settled: no whole-game progress is claimed.
	assert.equal(
		installStatusText( status( { phase: "complete", wholeGame: false, installed: 4 } ) ),
		" Essentials are in"
	);
	assert.equal(
		installStatusText( status( {
			phase: "complete",
			installed: 10,
			storage: { usage: 3 * (1 << 30), quota: 10 * (1 << 30), persisted: true }
		} ) ),
		" The whole game is on this device · 3.0 GB of 10.0 GB stored · Kept between visits"
	);
	// A hidden quota is not told as if it were the room.
	assert.equal(
		installStatusText( status( {
			phase: "complete",
			installed: 10,
			storage: { usage: 3 * (1 << 30), quota: null, persisted: true }
		} ) ),
		" The whole game is on this device · 3.0 GB stored · Kept between visits"
	);
	// Storage the browser may clear says so.
	assert.equal(
		installStatusText( status( {
			phase: "complete",
			wholeGame: false,
			installed: 4,
			storage: { usage: 512 << 20, quota: 2 * (1 << 30), persisted: false }
		} ) ),
		" Essentials are in · 512 MB of 2.0 GB stored · The browser may clear it"
	);
});

test("scroll clamps to its range and resets on tab change and open", () => {
	const hud = createExperimentalHud();
	hud.scroll( 5, 3 );
	assert.equal( hud.state().scroll, 3 );
	hud.scroll( -10, 3 );
	assert.equal( hud.state().scroll, 0 );
	hud.scroll( 1.5, 3 );
	hud.selectTab( 2 );
	assert.equal( hud.state().scroll, 0 );
	hud.scroll( 2, 3 );
	hud.open();
	assert.equal( hud.state().scroll, 0 );
});
