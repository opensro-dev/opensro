/*
===========================================================================

server-mission-zones.test.mjs - the Server Mission zones on the world map

Port-only, custom (server SRO_SERVER_MISSIONS; owner, 2026-12-21). A
running event's map zones (the Enraged uniques' and the Treasure Rush's
hunting grounds): their decoding (absent, well formed, malformed), the
running events' zones only, each laid out as its ground's native guide
tint and nothing else (no custom disc, owner 2026-12-22, #6662), and the
M window's "Mission zones" switch: shown only while a zone is marked and
the Experimental "Server Missions" row is on, off at first, and when
ticked it moves the map onto the first zone and tints its ground.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
const { decodeServerMission, OP_SERVER_MISSION } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/server-mission/server-mission.ts"
);
const { missionZones, missionZoneCentre, missionZoneOverlay } = await import(
	"../../src/engine/foundation/ui/mission-zones.ts"
);
const { createMissionZonesSwitch } = await import( "../../src/engine/runtime/ui/hud/map-mission-zones.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { createWorldMapHud } = await import( "../../src/engine/runtime/ui/hud/world-map.ts" );
const { WORLDMAP_GUIDE_CATALOG } = await import( "../../src/engine/foundation/ui/worldmap-guide.ts" );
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
// The same zone naming Tiger's hunting ground over Jangan's sector.
const TIGER_ZONE = { ...ZONE, guide: "MOB_CH_TIGER" };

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

/*
================
present

A map HUD presented frames times with the given mission state; the
foot's zones switch is clicked before each frame listed in clicks.
The asset fixture serves groundCatalog as the guide catalogue. Returns
the last frame's control ids, its solid quads (a custom disc would be
some) and its ground tints.
================
*/
function present( setup ) {
	const urls = [];
	const guide = new TextEncoder().encode(
		JSON.stringify( { format: "opensro-worldmap-guide-v1", ...groundCatalog() } )
	);
	const hud = createWorldMapHud( {
		assets: {
			available: () => 1,
			request: url => urls.push( url ),
			take: id =>
				urls[id - 1]?.endsWith( WORLDMAP_GUIDE_CATALOG ) ? { kind: "bytes", id, buffer: guide.buffer } : null,
			cancel: () => {}
		},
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
		if ( setup.show === frame ) hud.showZone( defined( missionZoneCentre( [ TIGER_ZONE ] ) ) );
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
				frame: {},
				draw: {
					beginWindow: () => [ 0, 0, 0, 0 ],
					endWindow: () => {},
					windowBox: () => {},
					authoredButton: () => {},
					authoredLabeledButton: () => {},
					closeButton: () => {},
					image: () => {}
				}
			})
		);
	}
	hud.dispose();
	return {
		controls: controls.map( c => c.id ),
		solid: quads.filter( q => q.texture === "" ),
		tinted: quads.filter( q => q.texture.endsWith( "guide/tiger.png" ) )
	};
}

test("the switch shows only while a running event marks a zone and the row is on, unticked at first", () => {
	const marked = decode( [ event( 1, "running", [ TIGER_ZONE ] ) ] );
	const off = present( { state: marked } );
	assert.ok( off.controls.includes( MISSION_ZONES_CONTROL ) );
	assert.equal( off.tinted.length, 0, "no zone before the switch is ticked" );
	assert.ok( !present( { state: decode( [ event( 1, "running" ) ] ) } ).controls.includes( MISSION_ZONES_CONTROL ) );
	assert.ok( !present( { state: undefined } ).controls.includes( MISSION_ZONES_CONTROL ) );
	assert.ok( !present( { state: marked, row: false } ).controls.includes( MISSION_ZONES_CONTROL ) );
});

test("ticking the switch moves the map onto the zones and tints their ground, never a disc; unticking drops them", () => {
	const marked = decode( [ event( 1, "running", [ TIGER_ZONE ] ) ] );
	const on = present( { state: marked, frames: 3, clicks: [ 1 ] } );
	assert.equal( on.tinted.length, 1, "the ground is tinted" );
	assert.equal( on.solid.length, 0, "no custom disc" );
	const back = present( { state: marked, frames: 4, clicks: [ 1, 3 ] } );
	assert.equal( back.tinted.length, 0 );
	const unplaced = present( { state: decode( [ event( 1, "running", [ ZONE ] ) ] ), frames: 3, clicks: [ 1 ] } );
	assert.deepEqual( [ unplaced.tinted.length, unplaced.solid.length ], [ 0, 0 ], "a zone with no ground: nothing" );
});

test("the panel's Show on map ticks the switch and tints the zone's ground on the world page", () => {
	const marked = decode( [ event( 1, "running", [ TIGER_ZONE ] ) ] );
	assert.equal( present( { state: marked, frames: 3 } ).tinted.length, 0 );
	assert.equal( present( { state: marked, frames: 3, show: 1 } ).tinted.length, 1, "the ground is tinted" );
});

// The world page's frame: one metre per pixel, Jangan's sector at the
// screen origin.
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
		order: [ 0, 0, 0 ],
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

test("a zone without a ground the guide can place near it draws nothing", () => {
	const catalog = groundCatalog();
	const none = { quads: [], paths: [] };
	/** @type {{ zone: import("../../src/engine/contracts/server-mission.ts").ServerMissionZone; why: string; }[]} */
	const cases = [
		{ zone: ZONE, why: "no ground named" },
		{ zone: { ...ZONE, guide: "MOB_CH_UNKNOWN" }, why: "no entry" },
		{ zone: { ...ZONE, guide: "MOB_CH_GYO" }, why: "its tiles stand far away" },
		{ zone: { ...ZONE, tone: "info", marker: "unique" }, why: "a unique without a ground" },
		{ zone: { ...ZONE, tone: "gold", marker: "treasure" }, why: "a treasure without a ground" }
	];
	for ( const { zone, why } of cases ) {
		assert.deepEqual( missionZoneOverlay( [ zone ], catalog, SECTOR_FRAME, WIDE_CLIP ), none, why );
	}
	assert.deepEqual(
		missionZoneOverlay( [ TIGER_ZONE ], undefined, SECTOR_FRAME, WIDE_CLIP ),
		none,
		"no catalogue yet"
	);
});

test("the zones switch tints through the guide once it is in, and draws nothing while unticked", () => {
	let guide = /** @type {any} */ ({ kind: "loading" });
	const zones = createMissionZonesSwitch( () => guide );
	const tiger = [ TIGER_ZONE ];
	zones.show();
	assert.deepEqual(
		zones.overlay( tiger, SECTOR_FRAME, WIDE_CLIP ),
		{ quads: [], paths: [] },
		"nothing while loading"
	);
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

test("a zone's colour tints its ground, and a unique zone's ground wears the unique icon", () => {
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

test("a gold treasure zone decodes and tints its ground yellow with the treasure box", () => {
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
	assert.ok( overlay.quads.every( quad => quad.texture !== "" ), "no disc over a treasure ground" );
});
