/*
===========================================================================

server-mission-zones.test.mjs - the Server Mission zones on the world map

Port-only, custom (server SRO_SERVER_MISSIONS; owner, 2026-12-21). A
running event's map zones (the Enraged Unique Hunt's loose circles):
their decoding (absent, well formed, malformed), the running events'
zones only, each laid out as a tinted disc with a rim on the world page,
and the M window's "Mission zones" switch: shown only while a zone is
marked and the Experimental "Server Missions" row is on, off at first,
and when ticked it moves the map onto the first zone and draws them.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
const { decodeServerMission, OP_SERVER_MISSION } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/server-mission/server-mission.ts"
);
const { missionZones, missionZoneCentre, missionZoneQuads, missionZoneOverlay } = await import(
	"../../src/engine/foundation/ui/mission-zones.ts"
);
const { createMissionZonesSwitch } = await import( "../../src/engine/runtime/ui/hud/map-mission-zones.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { createWorldMapHud } = await import( "../../src/engine/runtime/ui/hud/world-map.ts" );
const { MISSION_ZONES_CONTROL } = await import( "../../src/engine/runtime/ui/hud/map-chrome.ts" );

const T0 = 1_800_000_000_000;
// Jangan's outskirts (sector 168 x 97): the player and the zone.
const JANGAN_REGION = 97 * 256 + 168;
const JANGAN_POSE = { regionId: JANGAN_REGION, x: 960, y: 0, z: 960, angle: 0 };
// A zone as a server that predates hunting grounds sends it, and as the
// decoder gives it (no ground named).
const BARE_ZONE = { regionId: JANGAN_REGION, x: 900, z: 1000, radius: 3000 };
/** @type {import("../../src/engine/contracts/server-mission.ts").ServerMissionZone} */
const ZONE = { ...BARE_ZONE, guide: "", tone: "", marker: "" };

/*
================
event
================
*/
function event( instance, status, zones ) {
	return {
		instance,
		mission: 1,
		name: "Enraged Unique Hunt",
		description: "",
		status,
		scheduledAtMs: T0,
		startAtMs: T0,
		startedAtMs: T0,
		endedAtMs: 0,
		done: 1,
		total: 2,
		endsAtMs: 0,
		...(zones ? { zones } : {})
	};
}

/*
================
decode
================
*/
function decode( events ) {
	const body = { kind: "state", generation: 1, revision: 1, serverNowMs: T0, mission: null, previous: null, events };
	const decoded = decodeServerMission( new TextEncoder().encode( JSON.stringify( body ) ) );
	assert.ok( decoded.kind === "state" );
	return decoded.state;
}

test("zones decode when present, are none from a server that predates them, and a malformed one is refused", () => {
	assert.deepEqual( decode( [ event( 1, "running", [ BARE_ZONE ] ) ] ).events[0].zones, [ ZONE ] );
	assert.deepEqual( decode( [ event( 1, "running" ) ] ).events[0].zones, [] );
	const guided = { ...ZONE, guide: "MOB_CH_TIGER", tone: "info", marker: "unique" };
	assert.deepEqual( decode( [ event( 1, "running", [ guided ] ) ] ).events[0].zones, [ guided ] );
	// A colour or a marker a later server adds is cosmetic: this client
	// draws the zone plain rather than end the session on it.
	const later = { ...ZONE, guide: "MOB_CH_TIGER", tone: "loud", marker: "boss" };
	assert.deepEqual( decode( [ event( 1, "running", [ later ] ) ] ).events[0].zones, [
		{ ...later, tone: "", marker: "" }
	] );
	for (
		const bad of [
			"zones",
			[ { ...ZONE, regionId: 0x8001 } ],
			[ { ...ZONE, x: 1921 } ],
			[ { ...ZONE, z: -1 } ],
			[ { ...ZONE, radius: 0 } ],
			[ { ...ZONE, radius: 20001 } ],
			[ { ...ZONE, x: 1.5 } ],
			[ { ...ZONE, guide: 7 } ],
			[ { ...ZONE, guide: "g".repeat( 65 ) } ],
			[ { ...ZONE, tone: 7 } ],
			[ { ...ZONE, marker: false } ],
			new Array( 17 ).fill( ZONE )
		]
	) {
		assert.throws( () => decode( [ event( 1, "running", bad ) ] ), /Server Mission zone/ );
	}
	assert.equal( OP_SERVER_MISSION, 0x3fe3 );
});

test("only running events mark zones; the snap goes to the first", () => {
	const state = decode( [
		event( 1, "scheduled", [ { ...ZONE, x: 1 } ] ),
		event( 2, "running", [ ZONE, { ...ZONE, x: 100 } ] ),
		event( 3, "finished", [ { ...ZONE, x: 2 } ] )
	] );
	assert.deepEqual( missionZones( state ), [ ZONE, { ...ZONE, x: 100 } ] );
	assert.deepEqual( missionZones( undefined ), [] );
	assert.deepEqual( missionZoneCentre( missionZones( state ) ), {
		regionId: JANGAN_REGION,
		x: 900,
		y: 0,
		z: 1000,
		angle: 0
	} );
	assert.equal( missionZoneCentre( [] ), null );
});

test("a zone is a solid disc with a rim, inside its box, and nothing off the view", () => {
	// One metre per pixel, the region's corner at the screen origin.
	const frame = {
		width: 192,
		height: 192,
		left: 168 * 192,
		right: 169 * 192,
		top: 98 * 192,
		bottom: 97 * 192,
		ox: 0,
		oy: 0
	};
	/** @type {[number, number, number, number]} */
	const clip = [ 0, 0, 400, 400 ];
	const quads = missionZoneQuads( [ ZONE ], frame, clip );
	// Centre (90, 92) px, radius 300 px.
	assert.ok( quads.length > 300 );
	for ( const quad of quads ) {
		assert.equal( quad.texture, "" );
		assert.deepEqual( quad.clip, clip );
		assert.ok( quad.rect[0] >= 90 - 301 && quad.rect[0] + quad.rect[2] <= 90 + 301, `x ${quad.rect}` );
		assert.ok( quad.rect[1] >= 92 - 301 && quad.rect[1] + quad.rect[3] <= 92 + 301, `y ${quad.rect}` );
	}
	const alphas = new Set( quads.map( quad => quad.color[3] ) );
	assert.equal( alphas.size, 2, "a fill and a rim" );
	const middle = quads.filter( quad => quad.rect[1] === 92 && quad.rect[2] > 2 );
	assert.equal( middle.length, 1 );
	assert.ok( Math.abs( middle[0].rect[2] - 600 ) <= 2, "the middle row spans the diameter" );
	assert.deepEqual(
		missionZoneQuads( [ ZONE ], frame, /** @type {[number, number, number, number]} */ ([ 1000, 1000, 50, 50 ]) ),
		[]
	);
	assert.deepEqual( missionZoneQuads( [ { ...ZONE, radius: 5 } ], frame, clip ), [], "under a pixel" );
});

/*
================
present

A map HUD presented frames times with the given mission state; the
foot's zones switch is clicked before each frame listed in clicks.
Returns the last frame's control ids and solid quads.
================
*/
function present( setup ) {
	const hud = createWorldMapHud( {
		assets: { available: () => 1, request: () => 0, take: () => null, cancel: () => {} },
		base: "http://fixture.invalid",
		experimental: {
			state: () => ({ saved: experimentalOptions( setup.row === false ? { serverMissions: false } : {} ) }),
			restore: () => {}
		}
	} );
	let quads = [], controls = [];
	for ( let frame = 0; frame < (setup.frames ?? 2); frame++ ) {
		if ( setup.clicks?.includes( frame ) ) {
			assert.ok( controls.some( c => c.id === MISSION_ZONES_CONTROL ), "the switch is on screen to click" );
			hud.activate( MISSION_ZONES_CONTROL, JANGAN_POSE );
		}
		if ( setup.show === frame ) hud.showZone( defined( missionZoneCentre( [ ZONE ] ) ) );
		hud.step( /** @type {any} */ ({ session: null, gameplay: { pose: JANGAN_POSE } }), "Map" );
		quads = [];
		controls = [];
		hud.present(
			/** @type {any} */ ({
				next: { entities: [] },
				game: {
					pose: JANGAN_POSE,
					social: { self: 1, localName: "Me", members: [] },
					serverMission: setup.state
				},
				pose: JANGAN_POSE,
				panel: "Map",
				w: 1200,
				h: 900,
				full: [ 0, 0, 1200, 900 ],
				hover: null,
				hudData: { map: {} },
				trackedQuest: 0,
				minimapResources: { positions: () => undefined },
				mapTeleport: { view: () => {}, hide: () => {} },
				reverseScrollHud: { mapping: () => false },
				text: {
					path: () => null,
					run: value => ({ width: value.length * 6 }),
					extentHeight: () => 12,
					quads: () => []
				},
				resources: { has: () => true, size: () => undefined },
				paths: [],
				quads,
				controls,
				hudCopy: k => k,
				beginWindow: () => [ 0, 0, 0, 0 ],
				endWindow: () => {},
				windowBox: () => {},
				authoredButton: () => {},
				authoredLabeledButton: () => {},
				closeButton: () => {},
				image: () => {}
			})
		);
	}
	hud.dispose();
	return { controls: controls.map( c => c.id ), solid: quads.filter( q => q.texture === "" ) };
}

test("the switch shows only while a running event marks a zone and the row is on, unticked at first", () => {
	const marked = decode( [ event( 1, "running", [ ZONE ] ) ] );
	const off = present( { state: marked } );
	assert.ok( off.controls.includes( MISSION_ZONES_CONTROL ) );
	assert.equal( off.solid.length, 0, "no zone before the switch is ticked" );
	assert.ok( !present( { state: decode( [ event( 1, "running" ) ] ) } ).controls.includes( MISSION_ZONES_CONTROL ) );
	assert.ok( !present( { state: undefined } ).controls.includes( MISSION_ZONES_CONTROL ) );
	assert.ok( !present( { state: marked, row: false } ).controls.includes( MISSION_ZONES_CONTROL ) );
});

test("ticking the switch moves the map onto the zones and draws them; unticking drops them", () => {
	const marked = decode( [ event( 1, "running", [ ZONE ] ) ] );
	const on = present( { state: marked, frames: 3, clicks: [ 1 ] } );
	assert.ok( on.solid.length > 0, "the zone is drawn" );
	const back = present( { state: marked, frames: 4, clicks: [ 1, 3 ] } );
	assert.equal( back.solid.length, 0 );
});

test("the panel's Show on map ticks the switch and draws the zone on the world page", () => {
	const marked = decode( [ event( 1, "running", [ ZONE ] ) ] );
	assert.equal( present( { state: marked, frames: 3 } ).solid.length, 0 );
	assert.ok( present( { state: marked, frames: 3, show: 1 } ).solid.length > 0, "the zone is drawn" );
});

// The world page's frame of the disc test: one metre per pixel, Jangan's
// sector at the screen origin.
const SECTOR_FRAME = {
	width: 192,
	height: 192,
	left: 168 * 192,
	right: 169 * 192,
	top: 98 * 192,
	bottom: 97 * 192,
	ox: 0,
	oy: 0
};
/** @type {[number, number, number, number]} */
const WIDE_CLIP = [ -2000, -2000, 4000, 4000 ];

/*
================
groundCatalog

A world map guide with one world page (the published page's frame:
4 x 4 sectors a tile) and two hunting grounds: Tiger's over Jangan's
sector, Gyo's far west of it.
================
*/
function groundCatalog() {
	const entry = ( codename, tiles ) => ({
		codename,
		name: codename,
		level: 10,
		page: "field",
		main: false,
		order: [],
		sector: [ -1, 0 ],
		point: [ 0, 0 ],
		tier: 1,
		tiles
	});
	return /** @type {any} */ ({
		imageRoot: "/assets/",
		pages: { field: { origin: [ 46, 113 ], tile: [ 128, 128 ], perTile: [ 4, 4 ], id: 0 } },
		areas: [],
		monsters: [
			entry( "MOB_CH_TIGER", [ [ 168, 97, "guide/tiger" ] ] ),
			{ ...entry( "MOB_CH_BEAR", [ [ 168, 97, "guide/bear" ] ] ), sector: [ 168, 97 ], point: [ 10, 10 ] },
			entry( "MOB_CH_GYO", [ [ 100, 97, "guide/gyo" ] ] )
		],
		localinfo: {}
	});
}

/*
================
textured
================
*/
function textured( quads ) {
	return quads.filter( quad => quad.texture !== "" );
}

test("a zone naming a hunting ground near it tints the ground's guide tiles instead of the disc", () => {
	const catalog = groundCatalog();
	const tiger = { ...ZONE, guide: "MOB_CH_TIGER" };
	const overlay = missionZoneOverlay( [ tiger ], catalog, SECTOR_FRAME, WIDE_CLIP );
	assert.deepEqual( overlay.quads.map( quad => quad.texture ), [ "/assets/guide/tiger.png" ], "the ground only" );
	assert.deepEqual( overlay.paths, [ "/assets/guide/tiger.png" ] );
	const twice = missionZoneOverlay( [ tiger, { ...tiger, x: 100 } ], catalog, SECTOR_FRAME, WIDE_CLIP );
	assert.equal( twice.quads.length, 1, "two uniques in one ground tint it once" );
});

test("a zone without a ground the guide can place near it keeps its disc", () => {
	const catalog = groundCatalog();
	for (
		const { zone, why } of [
			{ zone: ZONE, why: "no ground named" },
			{ zone: { ...ZONE, guide: "MOB_CH_UNKNOWN" }, why: "no entry" },
			{ zone: { ...ZONE, guide: "MOB_CH_GYO" }, why: "its tiles stand far away" }
		]
	) {
		const overlay = missionZoneOverlay( [ zone ], catalog, SECTOR_FRAME, WIDE_CLIP );
		assert.ok( overlay.quads.length > 300 && textured( overlay.quads ).length === 0, why );
		assert.deepEqual( overlay.paths, [], why );
	}
	const bare = missionZoneOverlay( [ { ...ZONE, guide: "MOB_CH_TIGER" } ], undefined, SECTOR_FRAME, WIDE_CLIP );
	assert.ok( bare.quads.length > 300 && textured( bare.quads ).length === 0, "no catalogue yet" );
});

test("the zones switch tints through the guide once it is in, and draws nothing while unticked", () => {
	let guide = /** @type {any} */ ({ kind: "loading" });
	const zones = createMissionZonesSwitch( () => guide );
	const tiger = [ { ...ZONE, guide: "MOB_CH_TIGER" } ];
	zones.show();
	assert.equal( textured( zones.overlay( tiger, SECTOR_FRAME, WIDE_CLIP ).quads ).length, 0, "circles first" );
	guide = { kind: "ready", catalog: groundCatalog() };
	assert.equal( textured( zones.overlay( tiger, SECTOR_FRAME, WIDE_CLIP ).quads ).length, 1, "the ground once in" );
	zones.toggle();
	assert.deepEqual( zones.overlay( tiger, SECTOR_FRAME, WIDE_CLIP ), { quads: [], paths: [] } );
});

// The guide's generic monster icon and the native unique icon a
// "unique" zone's ground wears instead.
const MONSTER_ICON = "interface/worldmap/wmap_monster_icon";
const UNIQUE_ICON = "interface/targetwindow/tw_icon_unique";

/*
================
redder
================
*/
function redder( quad ) {
	return quad.color[0] > quad.color[2];
}

test("a zone's colour tints its ground and its disc, and a unique zone's ground wears the unique icon", () => {
	const catalog = groundCatalog();
	const bear = { ...ZONE, guide: "MOB_CH_BEAR" };
	const str = missionZoneOverlay( [ { ...bear, tone: "bad", marker: "unique" } ], catalog, SECTOR_FRAME, WIDE_CLIP );
	const mask = str.quads.filter( quad => quad.texture.endsWith( "guide/bear.png" ) );
	assert.equal( mask.length, 1 );
	assert.ok( redder( mask[0] ), "STR red" );
	assert.ok( str.quads.some( quad => quad.texture.includes( UNIQUE_ICON ) ), "the unique icon" );
	assert.ok( !str.quads.some( quad => quad.texture.includes( MONSTER_ICON ) ), "instead of the monster's" );
	assert.ok( str.paths.some( path => path.includes( UNIQUE_ICON ) ), "its image is demanded" );
	const int = missionZoneOverlay( [ { ...bear, tone: "info" } ], catalog, SECTOR_FRAME, WIDE_CLIP );
	assert.ok( !redder( int.quads.filter( quad => quad.texture.endsWith( "guide/bear.png" ) )[0] ), "INT blue" );
	assert.ok( int.quads.some( quad => quad.texture.includes( MONSTER_ICON ) ), "no marker: the guide's icon" );
	const disc = missionZoneOverlay( [ { ...ZONE, tone: "info" } ], catalog, SECTOR_FRAME, WIDE_CLIP );
	assert.ok( disc.quads.length > 300 && disc.quads.every( quad => !redder( quad ) ), "a blue disc" );
});

test("a unique uses the hunting ground alone when the guide resolves it", () => {
	const catalog = groundCatalog();
	for ( const tone of /** @type {const} */ ([ "bad", "info" ]) ) {
		/** @type {import("../../src/engine/contracts/server-mission.ts").ServerMissionZone} */
		const unique = { ...ZONE, guide: "MOB_CH_BEAR", tone, marker: "unique" };
		const after = missionZoneOverlay( [ unique ], catalog, SECTOR_FRAME, WIDE_CLIP );
		assert.equal( after.quads.length, 2, "one tint and one icon" );
		assert.ok( defined( after.quads[0] ).texture.endsWith( "guide/bear.png" ) );
		assert.ok( defined( after.quads[1] ).texture.includes( UNIQUE_ICON ) );
		assert.ok( after.quads.every( quad => quad.texture !== "" ), "no disc over the ground" );
	}
	const plain = missionZoneOverlay( [ { ...ZONE, guide: "MOB_CH_BEAR" } ], catalog, SECTOR_FRAME, WIDE_CLIP );
	assert.equal( plain.quads.length, 2, "an unmarked zone is its ground and the guide's icon only" );
});

test("a circle-only Unique keeps its icon at the search centre regardless of guide loading", () => {
	const catalog = groundCatalog();
	for ( const tone of /** @type {const} */ ([ "bad", "info" ]) ) {
		/** @type {import("../../src/engine/contracts/server-mission.ts").ServerMissionZone} */
		const unique = { ...ZONE, tone, marker: "unique" };
		const overlay = missionZoneOverlay( [ unique ], catalog, SECTOR_FRAME, WIDE_CLIP );
		const icon = defined( overlay.quads.at( -1 ) );
		assert.ok( icon.texture.includes( UNIQUE_ICON ) );
		assert.deepEqual( overlay.paths, [ icon.texture ] );
		assert.deepEqual(
			overlay.quads.slice( 0, -1 ),
			missionZoneQuads( [ { ...ZONE, tone } ], SECTOR_FRAME, WIDE_CLIP )
		);
		const [x, y, width, height] = icon.rect;
		assert.equal( x + width / 2, 90 );
		assert.equal( y + height / 2, 92 );
		const guided = { ...unique, guide: "MOB_CH_BEAR" };
		assert.deepEqual( missionZoneOverlay( [ guided ], undefined, SECTOR_FRAME, WIDE_CLIP ), overlay );
		assert.deepEqual(
			missionZoneOverlay( [ { ...unique, guide: "UNKNOWN" } ], catalog, SECTOR_FRAME, WIDE_CLIP ),
			overlay
		);
		assert.deepEqual( missionZoneOverlay( [ unique ], catalog, SECTOR_FRAME, [ 500, 500, 80, 80 ] ), {
			quads: [],
			paths: []
		} );
	}
});

test("STR and INT in the same search block share a split circle with two visible icons", () => {
	/** @type {import("../../src/engine/contracts/server-mission.ts").ServerMissionZone} */
	const str = { ...ZONE, tone: "bad", marker: "unique" };
	const int = /** @type {const} */ ({ ...str, tone: "info" });
	const pair = missionZoneOverlay( [ str, int ], undefined, SECTOR_FRAME, WIDE_CLIP );
	const icons = pair.quads.filter( quad => quad.texture.includes( UNIQUE_ICON ) );
	assert.equal( icons.length, 2 );
	const [left, , width] = defined( icons[0] ).rect;
	assert.ok( left + width < defined( icons[1] ).rect[0], "separate icons" );
	const solid = pair.quads.filter( quad => !quad.texture );
	assert.ok( solid.some( redder ) && solid.some( quad => !redder( quad ) ) );
	for ( const quad of solid ) {
		const [x, , w] = quad.rect;
		assert.ok( redder( quad ) ? x + w <= 90 : x >= 90, "one colour per half" );
	}
	assert.deepEqual( missionZoneOverlay( [ int, str, int ], undefined, SECTOR_FRAME, WIDE_CLIP ), pair );
});

test("a STR and an INT unique in one ground: both colours, and their icons side by side", () => {
	/** @type {import("../../src/engine/contracts/server-mission.ts").ServerMissionZone} */
	const bear = { ...ZONE, guide: "MOB_CH_BEAR", marker: "unique" };
	const overlay = missionZoneOverlay(
		[ { ...bear, tone: "bad" }, { ...bear, x: 100, tone: "info" }, { ...bear, x: 200, tone: "bad" } ],
		groundCatalog(),
		SECTOR_FRAME,
		WIDE_CLIP
	);
	const masks = overlay.quads.filter( quad => quad.texture.endsWith( "guide/bear.png" ) );
	assert.equal( masks.length, 2, "one tint per colour" );
	assert.ok( masks.some( redder ) && masks.some( quad => !redder( quad ) ) );
	const icons = overlay.quads.filter( quad => quad.texture.includes( UNIQUE_ICON ) );
	assert.equal( icons.length, 2 );
	assert.notEqual( icons[0]?.rect[0], icons[1]?.rect[0], "side by side" );
});

// The native treasure box icon a "treasure" zone's ground wears.
const TREASURE_ICON = "icon/item/etc/e050618_treasurebox";

/*
================
yellow
================
*/
function yellow( quad ) {
	return quad.color[0] > 0.6 && quad.color[1] > 0.6 && quad.color[2] < 0.4;
}

test("a gold treasure zone decodes, tints its ground yellow with the treasure box, and its disc is yellow", () => {
	/** @type {import("../../src/engine/contracts/server-mission.ts").ServerMissionZone} */
	const treasure = { ...ZONE, guide: "MOB_CH_BEAR", tone: "gold", marker: "treasure" };
	assert.deepEqual( decode( [ event( 1, "running", [ treasure ] ) ] ).events[0].zones, [ treasure ] );
	const overlay = missionZoneOverlay( [ treasure ], groundCatalog(), SECTOR_FRAME, WIDE_CLIP );
	const mask = overlay.quads.filter( quad => quad.texture.endsWith( "guide/bear.png" ) );
	assert.equal( mask.length, 1 );
	assert.ok( yellow( mask[0] ), "the guide's yellow" );
	assert.ok( overlay.quads.some( quad => quad.texture.includes( TREASURE_ICON ) ), "the treasure box" );
	assert.ok( !overlay.quads.some( quad => quad.texture.includes( MONSTER_ICON ) ), "instead of the monster's" );
	assert.ok( !overlay.quads.some( quad => quad.texture.includes( UNIQUE_ICON ) ), "never the unique icon" );
	const disc = missionZoneOverlay( [ { ...ZONE, tone: "gold" } ], groundCatalog(), SECTOR_FRAME, WIDE_CLIP );
	assert.ok( disc.quads.length > 300 && disc.quads.every( yellow ), "a yellow disc" );
	assert.ok( overlay.quads.every( quad => quad.texture !== "" ), "no disc over a treasure ground" );
});
