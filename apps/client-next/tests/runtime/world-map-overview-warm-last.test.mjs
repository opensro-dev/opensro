/*
===========================================================================

world-map-overview-warm-last.test.mjs - the minimap draws before the map's warm-up

The world map's overview is 224 tiles (28 x 8) that a closed map only
warms (#5467). The HUD demand of a frame lists the world map before the
minimap, and the UI loader requests in demand order, so after a recall
the minimap's tiles queued behind every overview tile. The map HUD hands
its overview tiles back as warm demand, which ui.ts lists after the
frame's drawn art.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { createWorldMapHud } = await import( "../../src/engine/runtime/ui/hud/world-map.ts" );
const { createUiAssets } = await import( "../../src/engine/runtime/ui/resources/resources.ts" );

// Jangan town: sector 168 x 97.
const JANGAN_POSE = { regionId: 97 * 256 + 168, x: 960, y: 0, z: 960, angle: 0 };
const MINIMAP_TILE = "/assets/images/Media_extracted/minimap/168x97.texture";
// The interface lane's concurrent requests and the loads served per step.
const LANE_SLOTS = 2;
const SERVED_PER_STEP = 2;
// The tile must load with the frame's first requests, not after the overview.
const MAX_STEPS = 4;
const OVERVIEW_TILES = 28 * 8;

/*
================
closedMapDemand

One closed-map frame as ui.ts composes it: the map HUD's drawn demand,
then the minimap's, then the warm demand at the end of the frame.
================
*/
function closedMapDemand() {
	const hud = createWorldMapHud( {
		assets: { available: () => 0, request: () => 0, take: () => null, cancel: () => {} },
		base: "http://fixture.invalid",
		experimental: { state: () => ({ saved: experimentalOptions() }), restore: () => {} }
	} );
	/** @type {string[]} */
	const paths = [];
	/** @type {any} */
	const input = {
		next: { entities: [] },
		game: { pose: JANGAN_POSE, social: { self: 1, localName: "Me", members: [] } },
		pose: JANGAN_POSE,
		panel: "",
		w: 1200,
		h: 900,
		full: [ 0, 0, 1200, 900 ],
		hover: null,
		hudData: { map: {} },
		trackedQuest: 0,
		minimapResources: { positions: () => undefined },
		mapTeleport: { view: () => {}, viewCave: () => {}, hide: () => {} },
		reverseScrollHud: { mapping: () => false, menu: () => null },
		text: { path: () => null, run: () => ({ width: 0 }), extentHeight: () => 12, quads: () => [] },
		resources: { has: () => false, size: () => undefined },
		paths,
		quads: [],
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
	hud.present( input );
	paths.push( MINIMAP_TILE );
	paths.push( ...(hud.warmPaths?.() ?? []) );
	hud.dispose();
	return Object.freeze( paths );
}

/*
================
laneFake

An interface lane with a few slots that serves the oldest requests first.
================
*/
function laneFake() {
	const pending = new Map();
	let nextId = 0, ready = new Set();
	return {
		available: () => Math.max( 0, LANE_SLOTS - pending.size ),
		request: ( /** @type {string} */ url ) => {
			pending.set( ++nextId, url );
			return nextId;
		},
		take: ( /** @type {number} */ id ) => {
			if ( !ready.has( id ) ) return null;
			pending.delete( id );
			ready.delete( id );
			return { kind: "image", id, image: { width: 1, height: 1, close() {} } };
		},
		cancel: ( /** @type {number} */ id ) => pending.delete( id ),
		tick() {
			ready = new Set( [ ...pending.keys() ].slice( 0, SERVED_PER_STEP ) );
		}
	};
}

test("the minimap's tile loads while the world map's overview warm-up is pending", () => {
	const demand = closedMapDemand();
	const overview = demand.filter( path => /map_world_\d+x\d+\./.test( path ) );
	assert.equal( new Set( overview ).size, OVERVIEW_TILES, "a closed map still warms its whole overview" );
	const assets = laneFake();
	const loader = createUiAssets( /** @type {any} */ (assets), () => {}, "https://fixture.invalid/", () => {} );
	let steps = 0, now = 0;
	while ( !loader.has( MINIMAP_TILE ) && steps < OVERVIEW_TILES ) {
		assets.tick();
		loader.step( demand, now += 16 );
		steps++;
	}
	assert.ok( steps <= MAX_STEPS, `the minimap tile waited ${steps} steps behind the overview warm-up` );
	assert.ok( overview.some( path => !loader.has( path ) ), "the overview warm-up is still pending" );
});
