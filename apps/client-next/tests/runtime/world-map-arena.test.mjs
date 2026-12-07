/*
===========================================================================

world-map-arena.test.mjs - the later regional M window pages

The later client's worldmap_mapinfo.txt rows 6-11 are one regional page per
Battle Arena world, captioned by the column after the v1.150 row
(UIIT_STT_BATTLE_ARENA_MAP_*), and rows 13-15 are the Forgotten World's
(map_ship_in, map_ship_out, map_togui, captioned UIIT_STT_GOD_*). 5758D0
walks the regional pages by ascending id, so the first page whose boxes hold
the pose wins. import_vsro_arena_maps.py publishes them as later-arena-map.json
and later-forgotten-world-map.json; the window adds the arena's while the
shard runs the Battle Arena, and the Forgotten World's whenever the build
published them.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { worldMapPageAt, worldMapPageCaption, worldMapPages } = await import(
	"../../src/engine/foundation/ui/world-map.ts"
);
const { chosenWorldMap, decodeArenaMap, decodeForgottenWorldMap } = await import(
	"../../src/engine/foundation/ui/world-map-arena.ts"
);

// The later mapinfo rows 6 (Score S, map_war_star) and 8 (Score L,
// map_war_sun), in the published v1.150 column order.
const STAR = [
	"6",
	"1",
	"star",
	"interface\\worldmap\\map\\map_war_star.ddj",
	"1024",
	"512",
	"640",
	"512",
	"640",
	"512",
	"213",
	"116",
	"214",
	"115",
	"144",
	"144",
	"192",
	"144",
	"xxx"
];
const SUN = [
	"8",
	"1",
	"sun",
	"interface\\worldmap\\map\\map_war_sun.ddj",
	"1024",
	"1024",
	"896",
	"768",
	"1024",
	"878",
	"214",
	"116",
	"216",
	"114",
	"96",
	"-48",
	"48",
	"48",
	"xxx"
];
// localinfo 97001 without the later table's service column: a revival
// sign on page 10.
const SIGN = [
	"97001",
	"2",
	"interface\\worldmap\\map\\map_war_icon_revival.ddj",
	"",
	"",
	"",
	"0",
	"10",
	"-1",
	"-1",
	"316",
	"66",
	"28",
	"28",
	"0",
	"0",
	"0",
	"0",
	"0",
	"1"
];
const CATALOG = {
	format: "sro-later-arena-map",
	version: 1,
	rows: [ SUN, STAR ],
	captions: { 6: "UIIT_STT_BATTLE_ARENA_MAP_STAR", 8: "UIIT_STT_BATTLE_ARENA_MAP_SUN" },
	strings: {
		UIIT_STT_BATTLE_ARENA_MAP_STAR: "Score (S) - Pyramid Of The Star",
		UIIT_STT_BATTLE_ARENA_MAP_SUN: "Score (L) - Pyramid Of The Sun"
	},
	signs: [ SIGN ]
};
// The small Score world's second gate (region 29910, 214 x 116), which
// stands in both pages' boxes.
const SECOND_GATE = { regionId: 29910, x: 1172, y: 0, z: 108, angle: 0 };
const ARENA_ON = { battleArena: { match: null, result: null, registeredMode: -1, revision: 0 } };

// The later mapinfo rows 13 (ship_in), 14 (ship_out) and 15 (togui), in
// the published v1.150 column order.
const SHIP_IN = [
	"13",
	"1",
	"ship_in",
	"interface\\worldmap\\map\\map_ship_in.ddj",
	"1024",
	"1024",
	"1024",
	"1024",
	"1024",
	"1024",
	"238",
	"117",
	"251",
	"104",
	"0",
	"0",
	"0",
	"0",
	"xxx"
];
const SHIP_OUT = [
	"14",
	"1",
	"ship_out",
	"interface\\worldmap\\map\\map_ship_out.ddj",
	"1024",
	"1024",
	"1024",
	"1024",
	"1024",
	"1024",
	"221",
	"117",
	"234",
	"104",
	"0",
	"0",
	"0",
	"0",
	"xxx"
];
const TOGUI = [
	"15",
	"1",
	"togui",
	"interface\\worldmap\\map\\map_togui.ddj",
	"1024",
	"1024",
	"1024",
	"777",
	"1024",
	"777",
	"225",
	"127",
	"232",
	"121",
	"96",
	"0",
	"144",
	"96",
	"xxx"
];
// localinfo 27000 (kind 1, a zone label on page 15) and 99100 (kind 2, the
// gate sign), the later table's service column dropped.
const ZONE_LABEL = [
	"27000",
	"1",
	"SN_ZONE_32737_1",
	"월드맵",
	'"1번 주둔지"',
	'"토귀마을 - 잊혀진세계"',
	"0",
	"15",
	"-1",
	"-1",
	"411",
	"291",
	"0",
	"0",
	"255",
	"255",
	"255",
	"1",
	"1",
	"1"
];
const GATE_SIGN = [
	"99100",
	"2",
	"interface\\worldmap\\dungeon\\map_world_iconwf.ddj",
	"월드맵",
	'"1번 텔레포트"',
	'"토귀마을 - 잊혀진세계"',
	"0",
	"15",
	"-1",
	"-1",
	"409",
	"49",
	"24",
	"24",
	"0",
	"0",
	"0",
	"0",
	"0",
	"1"
];
const FORGOTTEN_WORLD = {
	format: "sro-later-forgotten-world-map",
	version: 1,
	rows: [ SHIP_IN, SHIP_OUT, TOGUI ],
	captions: { 13: "UIIT_STT_GOD_WRECK", 14: "UIIT_STT_GOD_WRECK", 15: "UIIT_STT_GOD_TOGUI" },
	strings: {
		UIIT_STT_GOD_WRECK: "Wrecked Ship",
		UIIT_STT_GOD_TOGUI: "Togui village",
		SN_ZONE_32737_1: "Camp 1"
	},
	signs: [ ZONE_LABEL, GATE_SIGN ]
};
// A Togui sector (228 x 124) and an inside-Shipwreck one (245 x 110).
const TOGUI_POSE = { regionId: 124 * 256 + 228, x: 0, y: 0, z: 0, angle: 0 };
const SHIP_POSE = { regionId: 110 * 256 + 245, x: 0, y: 0, z: 0, angle: 0 };

test("the catalogue decodes into captioned pages and the Flag worlds' signs", () => {
	const arena = decodeArenaMap( CATALOG );
	assert.ok( arena );
	assert.deepEqual( arena.pages.map( page => [ page.id, page.image, worldMapPageCaption( page ) ] ), [
		[ 8, "war_sun", "UIIT_STT_BATTLE_ARENA_MAP_SUN" ],
		[ 6, "war_star", "UIIT_STT_BATTLE_ARENA_MAP_STAR" ]
	] );
	assert.equal( arena.strings.UIIT_STT_BATTLE_ARENA_MAP_STAR, "Score (S) - Pyramid Of The Star" );
	assert.deepEqual( arena.icons.map( icon => [ icon.id, icon.page ] ), [ [ 97001, 10 ] ] );
	assert.equal( decodeArenaMap( null ), null, "an absent catalogue is no arena map" );
	assert.throws( () => decodeArenaMap( { ...CATALOG, captions: { 6: "UIIT_STT_BATTLE_ARENA_MAP_STAR" } } ) );
});

test("with the arena on, a pose in two arena pages' boxes opens the lower id", () => {
	const data = { mapIcons: [], arenaMap: decodeArenaMap( CATALOG ) };
	const on = chosenWorldMap( ARENA_ON, data );
	assert.equal( worldMapPageAt( SECOND_GATE, on.layout ), 6 );
	assert.ok( worldMapPages( on.layout ).some( page => page.id === 8 ) );
	assert.ok( on.icons );
	assert.deepEqual( on.icons.map( icon => icon.id ), [ 97001 ] );
});

test("with the arena off, or without the import, the arena shows the overview as before", () => {
	const data = { mapIcons: [], arenaMap: decodeArenaMap( CATALOG ) };
	const off = chosenWorldMap( { battleArena: null }, data );
	assert.equal( worldMapPageAt( SECOND_GATE, off.layout ), 0 );
	assert.deepEqual( off.icons, [] );
	const absent = chosenWorldMap( ARENA_ON, { mapIcons: [], arenaMap: null } );
	assert.equal( worldMapPageAt( SECOND_GATE, absent.layout ), 0 );
});

test("the Forgotten World catalogue decodes pages 13-15 with captions, icons and labels", () => {
	const forgotten = decodeForgottenWorldMap( FORGOTTEN_WORLD );
	assert.ok( forgotten );
	assert.deepEqual( forgotten.pages.map( page => [ page.id, page.image, worldMapPageCaption( page ) ] ), [
		[ 13, "ship_in", "UIIT_STT_GOD_WRECK" ],
		[ 14, "ship_out", "UIIT_STT_GOD_WRECK" ],
		[ 15, "togui", "UIIT_STT_GOD_TOGUI" ]
	] );
	assert.equal( forgotten.strings.UIIT_STT_GOD_TOGUI, "Togui village" );
	assert.deepEqual( forgotten.icons.map( icon => [ icon.id, icon.page ] ), [ [ 99100, 15 ] ] );
	assert.equal(
		forgotten.icons[0]?.path,
		"/assets/images/Media_extracted/interface/worldmap/dungeon/map_world_iconwf.texture"
	);
	assert.deepEqual( forgotten.labels.map( label => [ label.page, label.text, label.x, label.y ] ), [
		[ 15, "Camp 1", 411, 291 ]
	] );
	assert.equal( decodeForgottenWorldMap( null ), null, "an absent catalogue is no Forgotten World map" );
	// An arena catalogue has another format: a broken import never passes
	// for a missing one.
	assert.throws( () => decodeForgottenWorldMap( CATALOG ) );
});

test("with the arena off, the Forgotten World's pages, icons and labels still join", () => {
	const data = {
		mapIcons: [],
		mapLabels: [],
		forgottenWorldMap: decodeForgottenWorldMap( FORGOTTEN_WORLD )
	};
	const chosen = chosenWorldMap( { battleArena: null }, data );
	assert.ok( worldMapPages( chosen.layout ).some( page => page.id === 15 ) );
	assert.deepEqual( chosen.icons?.map( icon => icon.id ), [ 99100 ] );
	assert.deepEqual( chosen.labels?.map( label => label.page ), [ 15 ] );
	// A Togui pose opens page 15; an inside-Shipwreck one opens page 13.
	assert.equal( worldMapPageAt( TOGUI_POSE, chosen.layout ), 15 );
	assert.equal( worldMapPageAt( SHIP_POSE, chosen.layout ), 13 );
});

test("with the arena on and both catalogues, every later page, icon and label joins in order", () => {
	/** @type {import("../../src/engine/foundation/ui/world-map.ts").MapIcon} */
	const baseIcon = { id: 1, page: 1, destination: 0, x: 0, y: 0, width: 16, height: 16, path: "/base.png" };
	/** @type {import("../../src/engine/foundation/ui/world-map.ts").MapLabel} */
	const baseLabel = { page: 1, x: 0, y: 0, text: "base", font: 0, color: [ 1, 1, 1, 1 ] };
	const chosen = chosenWorldMap( ARENA_ON, {
		mapIcons: [ baseIcon ],
		mapLabels: [ baseLabel ],
		arenaMap: decodeArenaMap( CATALOG ),
		forgottenWorldMap: decodeForgottenWorldMap( FORGOTTEN_WORLD )
	} );
	assert.deepEqual( chosen.layout?.extra.map( page => page.id ), [ 6, 8, 13, 14, 15 ] );
	assert.deepEqual( chosen.icons?.map( icon => icon.id ), [ 1, 97001, 99100 ] );
	assert.deepEqual( chosen.labels?.map( label => label.text ), [ "base", "Camp 1" ] );
});

test("the expanded set is the base under the Forgotten World's pages", () => {
	/** @type {import("../../src/engine/foundation/ui/world-map.ts").MapIcon} */
	const nativeIcon = { id: 1, page: 1, destination: 0, x: 0, y: 0, width: 16, height: 16, path: "/native.png" };
	/** @type {{ left: number, top: number, columns: number, rows: number }} */
	const overview = { left: 66, top: 113, columns: 28, rows: 8 };
	/** @type {import("../../src/engine/foundation/ui/world-map.ts").MapIcon} */
	const expandedIcon = { id: 2, page: 2, destination: 0, x: 0, y: 0, width: 16, height: 16, path: "/wide.png" };
	/** @type {import("../../src/engine/foundation/ui/world-map.ts").MapLabel} */
	const nativeLabel = { page: 1, x: 0, y: 0, text: "native", font: 0, color: [ 1, 1, 1, 1 ] };
	/** @type {import("../../src/engine/foundation/ui/world-map.ts").MapLabel} */
	const expandedLabel = { page: 2, x: 0, y: 0, text: "expanded", font: 0, color: [ 1, 1, 1, 1 ] };
	const selected = chosenWorldMap( { alexandria: true, battleArena: null }, {
		mapLayout: { overview, extra: [] },
		mapIcons: [ nativeIcon ],
		mapLabels: [ nativeLabel ],
		expandedMapIcons: [ expandedIcon ],
		expandedMapLabels: [ expandedLabel ],
		forgottenWorldMap: decodeForgottenWorldMap( FORGOTTEN_WORLD )
	} );
	assert.equal( selected.layout?.overview, overview );
	assert.deepEqual( selected.layout?.extra.map( page => page.id ), [ 13, 14, 15 ] );
	assert.deepEqual( selected.icons?.map( icon => icon.id ), [ 2, 99100 ] );
	assert.deepEqual( selected.labels?.map( label => label.text ), [ "expanded", "Camp 1" ] );
});

test("a malformed Forgotten World catalogue is refused whole", () => {
	// A page row decodeWorldMapLayout cannot read leaves fewer pages than the
	// catalogue lists, so the set would pass as smaller.
	assert.throws( () => decodeForgottenWorldMap( { ...FORGOTTEN_WORLD, rows: [ SHIP_IN, [ "14" ] ] } ) );
	// A page caption whose code has no English in strings.
	assert.throws(
		() => decodeForgottenWorldMap( { ...FORGOTTEN_WORLD, strings: { SN_ZONE_32737_1: "Camp 1" } } )
	);
});

test("without the catalogue the window keeps today's layout, icons and labels", () => {
	/** @type {import("../../src/engine/foundation/ui/world-map.ts").MapIcon[]} */
	const icons = [ { id: 1, page: 1, destination: 0, x: 0, y: 0, width: 16, height: 16, path: "/x.png" } ];
	/** @type {import("../../src/engine/foundation/ui/world-map.ts").MapLabel[]} */
	const labels = [ { page: 1, x: 0, y: 0, text: "x", font: 0, color: [ 1, 1, 1, 1 ] } ];
	const chosen = chosenWorldMap(
		{ battleArena: null },
		{ mapIcons: icons, mapLabels: labels, forgottenWorldMap: null }
	);
	assert.equal( chosen.layout, undefined );
	assert.deepEqual( chosen.icons, icons );
	assert.deepEqual( chosen.labels, labels );
});
