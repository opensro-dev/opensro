/*
===========================================================================

world-map-fortress-tooltip.test.mjs - the fortress page's markers and tooltips (#5522)

CIFWorldMap_RefreshFortressOverlays (client 57E250) draws a fortress
page's structures: a BARRICADE zone gets the gate marker, any other zone
its structure's icon, "_r" below full hit points and "_d" at none.
CIFWorldMap_ShowLocationTooltip (client 5771C0) names an overview icon's
fortress (name and scale, occupying guild) and a hovered structure: the
name for everyone, the guild's own headquarters for its members, and the
condition, rank, hit points, defence and feature for the holder.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { decodeFortressMap } = await import( "../../src/engine/foundation/gameplay/fortress-map.ts" );
const { fortressBootstrap } = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { fortressAideHolder, fortressLocationTooltip, fortressOfPage, fortressOverlay, fortressZoneTooltip } =
	await import(
		"../../src/engine/foundation/ui/world-map-fortress.ts"
	);
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { createWorldMapHud } = await import( "../../src/engine/runtime/ui/hud/world-map.ts" );
const { decodeMapIcons } = await import( "../../src/engine/foundation/ui/world-map.ts" );
const { nativeImage } = await import( "../../src/engine/foundation/assets/native-image-path.ts" );

const GATE = nativeImage( "Media/interface/worldmap/map/gate.ddj" );
const TOWER_ICON = ( variant ) => nativeImage( "Media/icon/etc/strut_guard_tower" + variant + ".ddj" );

const GATE_REF = 101;
const TOWER_REF = 102;
const TOWER_TOP_REF = 103;
const HQ_REF = 104;
const TOWER_SKILL = 7001;
const TOWER_HP = 5000;
const OWN_GUILD = "Lancers";
const TOWER_GOLD = 300000;
const TOWER_GP = 1500;

/*
================
catalog

The Jangan page with a barricade, a guard tower, an empty defensive
position and the headquarters, all in one region near the page's centre.
================
*/
function catalog() {
	const zone = ( id, type, x ) => ({
		id,
		codeName: "STRUCTURE_POS_JA_" + type + "_0" + id,
		type,
		world: "INS_FORT_JA",
		defaultStructure: "",
		regionId: 69 * 256 + 71,
		x,
		y: 0,
		z: 960
	});
	const structure = ( name, level, maxHp, upgrades, skill = 0, cost = {} ) => ({
		codeName: name,
		name: "SN_" + name,
		icon: "etc/strut_" + name.toLowerCase() + ".ddj",
		level,
		maxHp,
		defence: level * 100,
		skill,
		costRepair: 0,
		costRevive: 0,
		requiredLevel: level * 20,
		upgradeGold: 0,
		upgradeGuildPoints: 0,
		upgrades,
		...cost
	});
	return decodeFortressMap( {
		format: "sro-fortress-map",
		pages: [
			{
				id: 1001,
				world: "INS_FORT_JA",
				image: "interface/worldmap/map/map_fort_jangan.ddj",
				texture: [ 1024, 1024 ],
				picture: [ 1024, 819 ],
				size: [ 1024, 819 ],
				bounds: [ 69, 71, 74, 67, -48, 48, 48, 0 ]
			}
		],
		zones: [
			zone( 1, "BARRICADE", 200 ),
			zone( 2, "GUARD_TOWER", 400 ),
			zone( 3, "DEFENSIVE_POSITION", 600 ),
			zone( 4, "HEADQUARTERS", 800 )
		],
		structures: {
			[GATE_REF]: structure( "BARRICADE", 1, 100, null ),
			[TOWER_REF]: structure( "GUARD_TOWER", 2, TOWER_HP, [ TOWER_TOP_REF ], TOWER_SKILL, {
				upgradeGold: TOWER_GOLD,
				upgradeGuildPoints: TOWER_GP
			} ),
			[TOWER_TOP_REF]: structure( "GUARD_TOWER_TOP", 3, TOWER_HP, [ 0 ], TOWER_SKILL ),
			[HQ_REF]: structure( "HQ", 1, 9000, null )
		}
	} );
}

/*
================
fortressState

The Jangan fortress held by holder (empty for nobody), with the Bandit
fortress as a small one, and the given zone records.
================
*/
function fortressState( holder, zones ) {
	const state = fortressBootstrap( {
		localPlayerEntry: { fortressWorld: 0x10000 | 20 },
		gameWorldData: [
			{ gameWorldId: 20, codeName: "INS_FORT_JA", warName: "FORTRESS_JANGAN" },
			{ gameWorldId: 21, codeName: "INS_FORT_BJ", warName: "FORTRESS_BIJEOKDAN" }
		],
		siegeFortressData: [
			{ fortressId: 1, codeName: "FORTRESS_JANGAN", nameStrId: "SN_FORTRESS_JANGAN", scale: 0 },
			{ fortressId: 6, codeName: "FORTRESS_BIJEOKDAN", nameStrId: "SN_FORTRESS_BIJEOKDAN", scale: 1 }
		]
	} );
	return { ...state, wars: [ { id: 1, name: holder, flags: 0 } ], zones };
}

const record = ( zone, ref, hp, guild = "", minutes = 0 ) => ({ zone, ref, hp, state: 0, guild, minutes });
const lookup = ( key ) => "<" + key + ">";
const viewer = ( holder, guild = OWN_GUILD, upgrade = false ) => ({
	holder,
	upgrade,
	guild,
	feature: ( skill ) => skill === TOWER_SKILL ? { name: "SN_SKILL_TOWER", text: "SN_SKILL_TOWER_TT" } : undefined
});

test("a barricade zone draws the gate, a structure its icon by hit points, an empty zone nothing", () => {
	const map = catalog();
	const markers = ( hp ) =>
		fortressOverlay( map, "INS_FORT_JA", [ record( 2, TOWER_REF, hp ) ] ).map( row => [ row.zone.id, row.image ] );
	assert.deepEqual( markers( TOWER_HP ), [
		[ 1, GATE ],
		[ 2, TOWER_ICON( "" ) ]
	] );
	assert.equal( markers( TOWER_HP - 1 )[1][1], TOWER_ICON( "_r" ) );
	assert.equal( markers( 0 )[1][1], TOWER_ICON( "_d" ) );
	assert.deepEqual( fortressOverlay( map, "INS_FORT_BJ", [] ), [] );
});

test("an overview fortress icon names the fortress, its scale and its occupying guild", () => {
	const map = catalog(), held = fortressState( OWN_GUILD, [] );
	const jangan = defined( fortressOfPage( map, held, 1001 ) );
	assert.equal( jangan.id, 1 );
	assert.deepEqual( fortressLocationTooltip( jangan, held, lookup ), [
		"<SN_FORTRESS_JANGAN>(<UIIT_STT_FORT_SCALE_BIG>)",
		"<UIIT_STT_FORT_OFFICAL_OCCUPYGUILD> : " + OWN_GUILD
	] );
	const bandit = defined( held.fortresses.find( row => row.id === 6 ) );
	assert.deepEqual( fortressLocationTooltip( bandit, held, lookup ), [
		"<SN_FORTRESS_BIJEOKDAN>(<UIIT_STT_FORT_SCALE_SMALL>)",
		"<UIIT_STT_FORT_OFFICAL_OCCUPYGUILD> : <UIIT_STT_NONE>"
	] );
	assert.equal( fortressOfPage( map, held, 1 ), undefined, "a town page is no fortress" );
});

test("a held fortress names its guild's About text under the holder (#3917)", () => {
	const map = catalog();
	const copy = ( key ) => key === "UIIT_STT_MAP_FORTRESS_GUILD_INTRODUCE" ? "About Guild: %s" : lookup( key );
	const held = fortressState( OWN_GUILD, [] );
	const jangan = defined( fortressOfPage( map, held, 1001 ) );
	const withAbout = { ...held, wars: [ { id: 1, name: OWN_GUILD, flags: 0, introduce: "Hold the west gate" } ] };
	assert.deepEqual( fortressLocationTooltip( jangan, withAbout, copy ), [
		"<SN_FORTRESS_JANGAN>(<UIIT_STT_FORT_SCALE_BIG>)",
		"<UIIT_STT_FORT_OFFICAL_OCCUPYGUILD> : " + OWN_GUILD,
		"About Guild: Hold the west gate"
	] );
	// A guild that wrote nothing shows no About line.
	assert.equal( fortressLocationTooltip( jangan, held, copy ).length, 2 );
});

test("anyone but the holder sees a structure's name only", () => {
	const map = catalog(), tower = map.zones[1];
	assert.deepEqual( fortressZoneTooltip( map, tower, record( 2, TOWER_REF, 10 ), viewer( false ), lookup ), [
		"<SN_GUARD_TOWER>"
	] );
	assert.equal( fortressZoneTooltip( map, tower, undefined, viewer( false ), lookup ), null );
	assert.equal( fortressZoneTooltip( map, map.zones[2], record( 3, 0, 0 ), viewer( false ), lookup ), null );
});

test("the holder sees a structure's condition, rank, hit points, defence and feature, in order", () => {
	const map = catalog(), tower = map.zones[1];
	const rank = ( key ) => key === "UIIT_STT_RANK" ? "Rank %d" : lookup( key );
	assert.deepEqual( fortressZoneTooltip( map, tower, record( 2, TOWER_REF, 10 ), viewer( true ), rank ), [
		"<SN_GUARD_TOWER>",
		"",
		"<UIIT_MSG_GUILD_CONDITION> : <UIIT_STT_FORT_BATTLEAIDE_STRUCTSTATUS_02>",
		"<UIIT_STT_FORT_BATTLEAIDE_UPGRADE> : Rank 2",
		"<PARAM_DUR> : 10/" + TOWER_HP,
		"<UIIT_STT_FORT_BATTLEAIDE_DEFENSE> : 200",
		"",
		"<UIIT_STT_FORT_BATTLEAIDE_FEATURE>",
		"<SN_SKILL_TOWER>",
		"",
		"<SN_SKILL_TOWER_TT>"
	] );
	// The top rank marks the name; full hit points read STRUCTSTATUS_01.
	const top = fortressZoneTooltip( map, tower, record( 2, TOWER_TOP_REF, TOWER_HP ), viewer( true ), lookup );
	assert.equal( top?.[0], "<SN_GUARD_TOWER_TOP><UIIT_STT_FORT_BATTLEAIDE_UPGRADE_MAX>" );
	assert.equal( top?.[2], "<UIIT_MSG_GUILD_CONDITION> : <UIIT_STT_FORT_BATTLEAIDE_STRUCTSTATUS_01>" );
	// No feature skill: the block ends with its blank row.
	const gate = fortressZoneTooltip( map, map.zones[0], record( 1, GATE_REF, 0 ), viewer( true ), lookup );
	assert.equal( gate?.length, 7 );
	assert.equal( gate?.[2], "<UIIT_MSG_GUILD_CONDITION> : <UIIT_STT_FORT_BATTLEAIDE_STRUCTSTATUS_03>" );
});

test("the headquarters names its guild, defence and hit points to that guild only", () => {
	const map = catalog(), hq = map.zones[3], camp = record( 4, HQ_REF, 8000, OWN_GUILD );
	assert.deepEqual( fortressZoneTooltip( map, hq, camp, viewer( false ), lookup ), [
		"<SN_HQ>",
		"",
		"<UIIT_STT_FORT_HEADQUARTERS_GUILD> : " + OWN_GUILD,
		"<UIIT_STT_FORT_BATTLEAIDE_DEFENSE> : 100",
		"<PARAM_DUR> : 8000/9000"
	] );
	assert.deepEqual( fortressZoneTooltip( map, hq, camp, viewer( false, "Others" ), lookup ), [ "<SN_HQ>" ] );
	assert.deepEqual( fortressZoneTooltip( map, hq, camp, viewer( false, "" ), lookup ), [ "<SN_HQ>" ] );
	// The holder's headquarters tooltip stops at its name (client 5776EC).
	assert.deepEqual( fortressZoneTooltip( map, hq, camp, viewer( true ), lookup ), [ "<SN_HQ>" ] );
});

test("the battle aide's map adds the next level's terms under its guild match (#5547)", () => {
	const map = catalog(), tower = map.zones[1];
	const terms = ( key ) => key === "UIIT_STT_FORT_BATTLEAIDE_UPGRADE_TIME" ? "%d h %d min" : lookup( key );
	const aide = viewer( true, OWN_GUILD, true );
	// Client 577A6F-577CA6: heading, the target's level, gold, GP, a blank row, the time.
	const lines = fortressZoneTooltip( map, tower, record( 2, TOWER_REF, 10, "", 125 ), aide, terms );
	assert.deepEqual( lines?.slice( 11 ), [
		"<PARAM_CONDITION_OF_NEXT_LEVEL>",
		"<PARAM_REQ_LV> 60",
		"<UIIT_STT_FORT_BATTLEAIDE_UPGRADE_GOLD> " + TOWER_GOLD + " <UIIT_STT_GOLD>",
		"<UIIT_STT_FORT_BATTLEAIDE_UPGRADE_GP> " + TOWER_GP + " <UIIT_STT_GUILD_POINT_GP>",
		"",
		"2 h 5 min"
	] );
	// Zero gold, guild points and minutes drop their rows; the level stays.
	const gate = fortressZoneTooltip( map, map.zones[0], record( 1, GATE_REF, 0 ), aide, lookup );
	assert.deepEqual( gate?.slice( 7 ), [ "<PARAM_CONDITION_OF_NEXT_LEVEL>", "<PARAM_REQ_LV> 20" ] );
	// The top rank has no next level.
	const top = defined( fortressZoneTooltip( map, tower, record( 2, TOWER_TOP_REF, TOWER_HP ), aide, lookup ) );
	assert.equal( top.length, 11 );
	assert.ok( !top.includes( "<PARAM_CONDITION_OF_NEXT_LEVEL>" ) );
	// The world map never sets the upgrade flag.
	assert.equal( fortressZoneTooltip( map, tower, record( 2, TOWER_REF, 10 ), viewer( true ), lookup )?.length, 11 );
});

test("the battle aide's guild match compares the map fortress's occupying guild by name (#5547)", () => {
	const map = catalog();
	assert.equal( fortressAideHolder( map, fortressState( OWN_GUILD, [] ), 1001, OWN_GUILD ), true );
	assert.equal( fortressAideHolder( map, fortressState( "Others", [] ), 1001, OWN_GUILD ), false );
	assert.equal( fortressAideHolder( map, fortressState( "", [] ), 1001, OWN_GUILD ), false );
	// Client 65ED46 compares exactly: no guild matches an unheld fortress.
	assert.equal( fortressAideHolder( map, fortressState( "", [] ), 1001, "" ), true );
	// Not matching: the name only, as anyone else sees it.
	const tower = map.zones[1];
	assert.deepEqual(
		fortressZoneTooltip(
			map,
			tower,
			record( 2, TOWER_REF, 10, "", 30 ),
			viewer( false, OWN_GUILD, false ),
			lookup
		),
		[ "<SN_GUARD_TOWER>" ]
	);
});

/*
================
presentMap

One frame of the world map window on a page, with the fortress catalog,
zone records and holder flag; returns its controls.
================
*/
function presentMap( page, state, holder ) {
	const pose = { regionId: 93 * 256 + 167, x: 230, y: 0, z: 1200, angle: 0 };
	const hud = createWorldMapHud( {
		assets: { available: () => 0, request: () => 0, take: () => null, cancel: () => {} },
		base: "http://fixture.invalid",
		experimental: { state: () => ({ saved: experimentalOptions() }), restore: () => {} }
	} );
	const icon = [ "91006", "2", "interface\\worldmap\\map\\fort_worldmap.ddj", "", "", "", "1001", "0", "167", "93" ];
	const controls = [], quads = [];
	const frame = () =>
		hud.present(
			/** @type {any} */ ({
				next: { entities: [] },
				game: { pose, fortress: state, social: { guild: { name: OWN_GUILD } } },
				pose,
				panel: "Map",
				w: 1200,
				h: 900,
				full: [ 0, 0, 1200, 900 ],
				hover: null,
				hudData: {
					map: {},
					mapIcons: decodeMapIcons( {
						rows: [ [ ...icon, "23", "18", "24", "44", "0", "0", "0", "0", "0", "1" ] ]
					} ),
					mapLabels: [],
					fortressMap: catalog(),
					tooltipSkills: new Map()
				},
				fortressHolder: holder,
				trackedQuest: 0,
				minimapResources: { positions: () => undefined },
				mapTeleport: { view: () => {}, viewCave: () => {}, hide: () => {} },
				reverseScrollHud: { mapping: () => false, menu: () => null },
				text: {
					path: () => null,
					run: ( value ) => ({ width: value.length * 6 }),
					extentHeight: () => 12,
					quads: () => []
				},
				resources: { has: () => true, size: () => undefined },
				paths: [],
				quads,
				controls,
				hudCopy: lookup,
				frame: {},
				draw: {
					beginWindow: () => [ 0, 0, 0, 0 ],
					endWindow: () => {},
					windowBox: () => {},
					authoredButton: () => {},
					closeButton: () => {},
					image: () => {}
				}
			})
		);
	try {
		if ( page ) {
			frame();
			hud.activate( "map-town:" + page, pose );
			controls.length = quads.length = 0;
		}
		frame();
		return { controls, quads };
	} finally {
		hud.dispose();
	}
}

test("the world map's fortress page draws the markers and names each structure on hover", () => {
	const state = fortressState( OWN_GUILD, [ record( 2, TOWER_REF, TOWER_HP ) ] );
	const { controls, quads } = presentMap( 1001, state, false );
	const textures = quads.map( quad => quad.texture );
	assert.ok( textures.includes( GATE ), "the barricade's gate" );
	assert.ok( textures.includes( TOWER_ICON( "" ) ), "the tower's icon" );
	const tower = controls.find( row => row.id === "map-fortress:2" );
	assert.equal( tower?.helpText, "<SN_GUARD_TOWER>" );
	// A barricade with no structure standing shows its gate but no tooltip.
	assert.equal( controls.find( row => row.id === "map-fortress:1" ), undefined );
	const held = presentMap( 1001, state, true ).controls.find( row => row.id === "map-fortress:2" );
	assert.equal(
		held?.helpText?.split( "\n" )[2],
		"<UIIT_MSG_GUILD_CONDITION> : <UIIT_STT_FORT_BATTLEAIDE_STRUCTSTATUS_01>"
	);
});

test("the world page's fortress icon names the fortress on hover", () => {
	const { controls } = presentMap( 0, fortressState( "", [] ), false );
	const icon = controls.find( row => row.id === "map-town:1001" );
	assert.equal(
		icon?.helpText,
		"<SN_FORTRESS_JANGAN>(<UIIT_STT_FORT_SCALE_BIG>)\n<UIIT_STT_FORT_OFFICAL_OCCUPYGUILD> : <UIIT_STT_NONE>"
	);
});
