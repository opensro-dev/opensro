/*
===========================================================================

world-map-dungeon.test.mjs - the M map inside a dungeon keeps its page

5758D0 probes town pages 1..5 for the local player's point and returns 0
when none holds it; 57FE60 then leaves the loaded page and the stored
page untouched. A cave region therefore never derives a page: the window
shows the page it already had. 57A570 then recentres on the dungeon's map
point (575660): Donwhang Stone Cave and the Ch'in Tomb each have one. The
port used to centre on cave coordinates outside the overview box, which
clamped the view onto the Europe edge.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { minimapPoseKey } = await import( "../../src/engine/foundation/gameplay/minimap-floor-key.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { createWorldMapHud } = await import( "../../src/engine/runtime/ui/hud/world-map.ts" );
const { worldMapDungeonPose } = await import( "../../src/engine/foundation/ui/world-map.ts" );

// Jangan town (page 1): sector 168 x 97 sits inside its authored bounds.
const JANGAN_POSE = { regionId: 97 * 256 + 168, x: 960, y: 0, z: 960, angle: 0 };
// Ch'in Tomb B1: dungeon region 0x8007, no page on the world map.
const CAVE_POSE = { regionId: 0x8007, x: 960, y: 0, z: 960, angle: 0 };

/*
================
fixture

One map HUD presented once per pose, in order; returns the window
caption and the painted quad textures of the last presentation.
================
*/
/**
 * @param {object[]} poses
 * @returns {{ caption: string, textures: string[] }}
 */
function present( poses ) {
	const hud = createWorldMapHud( {
		assets: { available: () => 0, request: () => 0, take: () => null, cancel: () => {} },
		base: "http://fixture.invalid",
		experimental: { state: () => ({ saved: experimentalOptions() }), restore: () => {} }
	} );
	/** @type {{ caption: string }} */
	const seen = { caption: "" };
	/** @type {any} */
	let quads = [];
	for ( const pose of poses ) {
		quads = [];
		/** @type {any} */
		const input = {
			next: { entities: [] },
			game: { pose, social: { self: 1, localName: "Me", members: [] } },
			pose,
			panel: "Map",
			w: 1200,
			h: 900,
			full: [ 0, 0, 1200, 900 ],
			hover: null,
			hudData: { map: {} },
			trackedQuest: 0,
			minimapResources: { positions: () => undefined },
			mapTeleport: { view: () => {}, viewCave: () => {}, hide: () => {} },
			reverseScrollHud: { mapping: () => false },
			text: {
				path: () => null,
				run: ( /** @type {string} */ value ) => ({ width: value.length * 6 }),
				extentHeight: () => 12,
				quads: () => []
			},
			resources: { has: () => true, size: () => undefined },
			paths: [],
			quads,
			controls: [],
			hudCopy: ( /** @type {string} */ k ) => k,
			frame: {},
			draw: {
				beginWindow: () => [ 0, 0, 0, 0 ],
				endWindow: () => {},
				windowBox: ( /** @type {any} */ _frame, /** @type {any} */ { title } ) => {
					seen.caption = title;
				},
				authoredButton: () => {},
				closeButton: () => {},
				image: () => {}
			}
		};
		hud.present( input );
	}
	hud.dispose();
	return { caption: seen.caption, textures: quads.map( ( /** @type {any} */ q ) => q.texture ) };
}

test("the world map keeps its town page inside a dungeon", () => {
	const { caption, textures } = present( [ JANGAN_POSE, CAVE_POSE ] );
	// 57FE60 with a page-less point loads nothing: the Jangan page, its
	// caption and its picture stay exactly as they were. The caption is
	// 576949's local-map prefix plus the town string (#2276).
	assert.equal( caption, "UIIT_PAG_LOCALMAP - UIIT_STT_JANGAN" );
	assert.ok( textures.some( texture => texture.endsWith( "map_jangan.texture" ) ) );
	assert.ok( !textures.some( texture => texture.includes( "map_world_" ) ) );
});

test("a world map first opened inside a dungeon derives no town page", () => {
	const { caption, textures } = present( [ CAVE_POSE ] );
	// The page field starts at 0 (the overview record): nothing is
	// derived from the cave, so no town page appears either.
	assert.equal( caption, "UIIT_PAG_WORLDMAP" );
	assert.ok(
		!textures.some( texture => /map_(jangan|donhwang|khotan|samarkand|constantinople)\.texture/.test( texture ) )
	);
});

/*
================
overviewTiles

The overview tiles a pose's map shows, without the sign drawn over them.
================
*/
/**
 * @param {object} pose
 * @returns {string[]}
 */
function overviewTiles( pose ) {
	return present( [ pose ] ).textures.filter( texture => texture.includes( "map_world_" ) ).sort();
}

test("each dungeon has the map point 575660 gives it", () => {
	// 7200, 2102 and 2465, 2693 from sectors 0x87 and 0x5C, 192 units each.
	assert.deepEqual( worldMapDungeonPose( 0x8007 ), { regionId: (102 << 8) | 172, x: 960, y: 0, z: 1820, angle: 0 } );
	assert.deepEqual( worldMapDungeonPose( 0x8002 ), worldMapDungeonPose( 0x8007 ) );
	assert.deepEqual( worldMapDungeonPose( 0x8001 ), { regionId: (106 << 8) | 147, x: 1610, y: 0, z: 50, angle: 0 } );
	assert.equal( worldMapDungeonPose( 0x8008 ), null );
	assert.equal( worldMapDungeonPose( JANGAN_POSE.regionId ), null );
});

test("the overview centres on the dungeon's map point", () => {
	for ( const regionId of [ 0x8001, 0x8007 ] ) {
		const tiles = overviewTiles( { ...CAVE_POSE, regionId } );
		assert.ok( tiles.length > 0 );
		assert.deepEqual( tiles, overviewTiles( worldMapDungeonPose( regionId ) ) );
	}
	assert.notDeepEqual( overviewTiles( CAVE_POSE ), overviewTiles( { ...CAVE_POSE, regionId: 0x8001 } ) );
});

// Ch'in Tomb B1's page: region 0x8007's own floor, world zero on tile 128.
const TOMB_PAGE = {
	regionId: 0x8007,
	floorIndex: 0,
	layer: 1,
	floorLabel: "QT_A01_FLOOR01",
	caption: "Underground Level 1 of Tomb of Qin-Shi",
	columns: 4,
	rows: 4,
	width: 512,
	height: 512,
	left: 126,
	top: 129,
	image: "map_world_jinf01",
	labels: [],
	signs: []
};
const TOMB_CATALOG = {
	format: "sro-later-dungeon-map",
	version: 2,
	imageRoot: "/fixture/dungeon/",
	signIcon: "sign",
	monsterLevelNote: "Fixture note",
	// B2, region 0x8006, so a party member can stand off the player's floor.
	maps: [ TOMB_PAGE, {
		...TOMB_PAGE,
		regionId: 0x8006,
		floorLabel: "QT_A01_FLOOR02",
		caption: "Underground Level 2 of Tomb of Qin-Shi",
		image: "map_world_jinf02"
	} ]
};

/*
================
cavePage

The painted quads and controls of one open M map, the player standing on Tomb B1
with the given beta roster (beta-map.ts) and party members. floor picks
another floor's page ("map-floor:<region>:<index>"); the B1 page shows
without it. floors are the worker's resolved floor indices by pose key,
which the party pass needs to place a member on the player's floor. hover is
the control under the pointer; a label paints as one "glyph:<text>" quad.
================
*/
/**
 * @param {readonly object[]} betaPlayers
 * @param {{ members?: readonly object[], floors?: Record<string, number>, floor?: string, hover?: string }} [options]
 * @returns {{ quads: any[], controls: any[] }}
 */
function cavePage( betaPlayers, options = {} ) {
	const hud = createWorldMapHud( {
		assets: { available: () => 0, request: () => 0, take: () => null, cancel: () => {} },
		base: "http://fixture.invalid",
		experimental: { state: () => ({ saved: experimentalOptions() }), restore: () => {} }
	} );
	/** @type {any[]} */
	const quads = [];
	/** @type {any} */
	const input = {
		next: { entities: [] },
		game: {
			pose: CAVE_POSE,
			localGid: 1,
			navigationFloor: 0,
			minimapFloors: options.floors ?? {},
			betaPlayers,
			social: { self: 1, localName: "Me", members: options.members ?? [] }
		},
		pose: CAVE_POSE,
		panel: "Map",
		w: 1200,
		h: 900,
		full: [ 0, 0, 1200, 900 ],
		hover: options.hover ?? null,
		hudData: { map: {} },
		trackedQuest: 0,
		minimapResources: { positions: () => undefined },
		caveMaps: TOMB_CATALOG,
		mapTeleport: { view: () => {}, viewCave: () => {}, hide: () => {} },
		reverseScrollHud: { mapping: () => false },
		text: {
			path: () => null,
			run: ( /** @type {string} */ value ) => ({ width: value.length * 6 }),
			extentHeight: () => 12,
			quads: (
				/** @type {string} */ value,
				/** @type {number[]} */ rect
			) => [ { texture: "glyph:" + value, rect } ]
		},
		resources: { has: () => true, size: () => undefined },
		paths: [],
		quads,
		controls: [],
		hudCopy: ( /** @type {string} */ k ) => k,
		frame: {},
		draw: {
			beginWindow: () => [ 0, 0, 0, 0 ],
			endWindow: () => {},
			windowBox: () => {},
			authoredButton: () => {},
			closeButton: () => {},
			image: () => {}
		}
	};
	try {
		// A floor is picked on a shown map, as a click on its row is.
		if ( options.floor ) {
			hud.present( input );
			quads.length = 0;
			input.controls = [];
			hud.activate( options.floor, CAVE_POSE );
		}
		hud.present( input );
		return { quads, controls: input.controls };
	} finally {
		hud.dispose();
	}
}

/*
================
caveTextures

cavePage's quads by texture alone.
================
*/
/**
 * @param {readonly object[]} betaPlayers
 * @param {Parameters<typeof cavePage>[1]} [options]
 * @returns {string[]}
 */
function caveTextures( betaPlayers, options ) {
	return cavePage( betaPlayers, options ).quads.map( q => q.texture );
}

test("the Tomb page shows the beta roster's other players on its floor", () => {
	const OTHER = "mm_sign_otherplayer.texture";
	const count = ( /** @type {string[]} */ textures ) => textures.filter( t => t.endsWith( OTHER ) ).length;
	const at = { x: CAVE_POSE.x + 40, z: CAVE_POSE.z };
	const textures = caveTextures( [
		{ gid: 1, regionId: 0x8007, x: CAVE_POSE.x, z: CAVE_POSE.z, name: "Me" },
		{ gid: 2, regionId: 0x8007, ...at, name: "Peer" },
		{ gid: 3, regionId: 0x8006, ...at, name: "Below" }
	] );
	assert.ok( textures.some( t => t.endsWith( "map_world_jinf01.png" ) ), "the Tomb B1 page is shown" );
	// The peer on B1 only: B2's player and the local player have no sign here.
	assert.equal( count( textures ), 1 );
	assert.equal( count( caveTextures( [] ) ), 0 );
});

test("a party member on the dungeon page wears one sign: the party's on their floor, the beta's elsewhere (#4846)", () => {
	const count = ( /** @type {string[]} */ textures, /** @type {string} */ sign ) =>
		textures.filter( t => t.endsWith( sign ) ).length;
	const at = { x: CAVE_POSE.x + 40, z: CAVE_POSE.z };
	const member = ( /** @type {number} */ region ) => ({ id: 2, name: "Partner", war: 0x10001, region, ...at, y: 0 });
	// On the player's floor the party pass draws the partner (the worker
	// resolved them to B1's floor), so the beta pass leaves them out.
	const here = caveTextures( [ { gid: 2, regionId: 0x8007, ...at, name: "Partner" } ], {
		members: [ member( 0x8007 ) ],
		floors: { [minimapPoseKey( { regionId: 0x8007, ...at, y: 0 } )]: 0 }
	} );
	assert.equal( count( here, "wmap_sign_party.texture" ), 1, "the party sign" );
	assert.equal( count( here, "mm_sign_otherplayer.texture" ), 0, "no stranger's sign under it" );
	// On B2's page (not the player's floor) no party pass runs, so the beta
	// sign is the partner's one sign there.
	const below = caveTextures( [ { gid: 2, regionId: 0x8006, ...at, name: "Partner" } ], {
		members: [ member( 0x8006 ) ],
		floor: "map-floor:" + 0x8006 + ":0"
	} );
	assert.ok( below.some( t => t.endsWith( "map_world_jinf02.png" ) ), "the B2 page is shown" );
	assert.equal( count( below, "mm_sign_otherplayer.texture" ), 1, "the beta sign" );
	assert.equal( count( below, "wmap_sign_party.texture" ), 0, "no party sign off the player's floor" );
});

test("a player's sign on the dungeon page names them under the pointer, as on the world page", () => {
	const at = { x: CAVE_POSE.x + 40, z: CAVE_POSE.z };
	const players = [
		{ gid: 2, regionId: 0x8007, ...at, name: "Peer" },
		{ gid: 3, regionId: 0x8007, x: CAVE_POSE.x - 200, z: CAVE_POSE.z, name: "Other" },
		{ gid: 4, regionId: 0x8006, ...at, name: "Below" }
	];
	const areas = ( /** @type {any[]} */ controls ) => controls.filter( c => c.id.startsWith( "map-roster:" ) );
	const names = ( /** @type {any[]} */ quads ) =>
		quads.filter( q => [ "glyph:Peer", "glyph:Other", "glyph:Below" ].includes( q.texture ) );
	const idle = cavePage( players );
	// B2's player is on neither this page nor its hover areas.
	assert.deepEqual( areas( idle.controls ).map( c => c.id ), [ "map-roster:beta:Peer", "map-roster:beta:Other" ] );
	assert.deepEqual( names( idle.quads ), [], "no name without a hover" );
	const sign = idle.quads.find( q => q.texture.endsWith( "mm_sign_otherplayer.texture" ) ).rect;
	const area = areas( idle.controls )[0];
	assert.deepEqual( area.rect, [ sign[0] + 2, sign[1] + 2, 12, 12 ] );
	assert.equal( area.draggable, true, "a drag that starts on the sign still pans the page" );
	const shown = names( cavePage( players, { hover: "map-roster:beta:Peer" } ).quads );
	assert.deepEqual( shown.map( q => q.texture ), [ "glyph:Peer" ], "only the hovered player is named" );
	// Centred on the sign, its foot on the sign's top edge.
	const width = "Peer".length * 6;
	assert.deepEqual( shown[0].rect, [ Math.trunc( sign[0] + 8 - width / 2 ), Math.trunc( sign[1] - 12 ), width, 12 ] );
});

test("a party member's sign on the dungeon page names them too", () => {
	const at = { x: CAVE_POSE.x + 40, z: CAVE_POSE.z };
	const options = {
		members: [ { id: 2, name: "Partner", war: 0x10001, region: 0x8007, ...at, y: 0 } ],
		floors: { [minimapPoseKey( { regionId: 0x8007, ...at, y: 0 } )]: 0 }
	};
	const glyphs = ( /** @type {any[]} */ quads ) => quads.filter( q => q.texture === "glyph:Partner" ).length;
	assert.equal( glyphs( cavePage( [], options ).quads ), 0 );
	assert.equal( glyphs( cavePage( [], { ...options, hover: "map-roster:party:Partner" } ).quads ), 1 );
});
