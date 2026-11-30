/*
===========================================================================

world-map-arena.test.mjs - the Battle Arena's M window pages (#3910)

Port-only, not native to v1.150: the later client's worldmap_mapinfo.txt
rows 6-11 are one regional page per arena world, captioned by the
column after the v1.150 row (UIIT_STT_BATTLE_ARENA_MAP_*), and its
localinfo rows 97001 and up sign the Flag worlds. 5758D0 walks the
regional pages by ascending id, so the first page whose boxes hold the
pose wins. import_vsro_arena_maps.py publishes them as
later-arena-map.json; the window adds them while the shard runs the
Battle Arena.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { worldMapPageAt, worldMapPageCaption, worldMapPages } = await import(
	"../../src/engine/foundation/ui/world-map.ts"
);
const { chosenWorldMap, decodeArenaMap } = await import( "../../src/engine/foundation/ui/world-map-arena.ts" );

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
	strings: { UIIT_STT_BATTLE_ARENA_MAP_STAR: "Score (S) - Pyramid Of The Star" },
	signs: [ SIGN ]
};
// The small Score world's second gate (region 29910, 214 x 116), which
// stands in both pages' boxes.
const SECOND_GATE = { regionId: 29910, x: 1172, y: 0, z: 108, angle: 0 };
const ARENA_ON = { battleArena: { match: null, result: null, registeredMode: -1, revision: 0 } };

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
