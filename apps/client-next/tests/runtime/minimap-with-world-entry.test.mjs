/*
===========================================================================

minimap-with-world-entry.test.mjs - the world shows with its minimap drawn

Native draws the region's minimap on the frame the world appears. The
port released world entry on the HUD's baseline art alone, and the
minimap's tiles were first demanded by the HUD's draw after the world
showed, behind the world-entry warm-up: the world appeared in Jangan with
an empty minimap circle for seconds. The minimap's catalogue now names
the tiles at the player's pose, ui.ts lists them in the loading screen's
demand ahead of every warm list, and world entry waits on them (entryReady).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { createMinimapResources } = await import( "../../src/engine/runtime/ui/hud/minimap.ts" );
const { createUiAssets } = await import( "../../src/engine/runtime/ui/resources/resources.ts" );

// Jangan town: sector 168 x 97.
const JANGAN_POSE = { regionId: 97 * 256 + 168, x: 960, y: 0, z: 960, angle: 0 };
const TILE_ROOT = "/assets/images/Media_extracted/minimap/";
const JANGAN_TILE = TILE_ROOT + "168x97.texture";
const RETAIL_CATALOG = "/assets/data/mission-dungeon-minimap.json";
// The lane's concurrent requests and the loads served per step.
const LANE_SLOTS = 2;
const SERVED_PER_STEP = 2;
// Warm images the world entry demands beside the minimap (#5467 measured
// about 1,800); far more than the steps the tile may take.
const WARM_IMAGES = 600;
// The 3 x 3 tiles around the pose load with the loading screen's first requests.
const MAX_STEPS = 8;
const LIMIT_STEPS = 400;

/*
================
catalogBytes

A retail minimap catalogue naming the 3 x 3 Jangan tiles.
================
*/
function catalogBytes() {
	const tilePaths = [];
	for ( let z = 96; z <= 98; z++ ) {
		for ( let x = 167; x <= 169; x++ ) tilePaths.push( `${TILE_ROOT}${x}x${z}.texture` );
	}
	const text = JSON.stringify( {
		format: "sro-mission-dungeon-minimap-manifest",
		version: 1,
		dungeons: [],
		tilePaths
	} );
	return new TextEncoder().encode( text ).buffer;
}

/*
================
laneFake

An asset owner with a few slots that serves the oldest requests first.
A catalogue arrives as bytes (or fails, when told to); an image as an image.
================
*/
function laneFake( catalogFails = false ) {
	const pending = new Map();
	let nextId = 0, ready = new Set();
	return {
		available: () => Math.max( 0, LANE_SLOTS - pending.size ),
		request: ( /** @type {string} */ url ) => {
			pending.set( ++nextId, new URL( url ).pathname );
			return nextId;
		},
		take: ( /** @type {number} */ id ) => {
			if ( !ready.has( id ) ) return null;
			const path = pending.get( id );
			pending.delete( id );
			ready.delete( id );
			if ( !path.endsWith( ".json" ) ) return { kind: "image", id, image: { width: 1, height: 1, close() {} } };
			if ( catalogFails || path !== RETAIL_CATALOG ) return { kind: "error", id, error: "absent", absent: true };
			return { kind: "bytes", id, buffer: catalogBytes() };
		},
		cancel: ( /** @type {number} */ id ) => pending.delete( id ),
		tick() {
			ready = new Set( [ ...pending.keys() ].slice( 0, SERVED_PER_STEP ) );
		}
	};
}

/*
================
loadingScreen

Steps the minimap's catalogues and the UI image loader as ui.ts does
behind the loading screen: the minimap's entry tiles listed ahead of the
warm demand. Returns the steps until world entry's minimap rule holds.
================
*/
function loadingScreen( assets ) {
	const minimap = createMinimapResources( /** @type {any} */ (assets), "https://fixture.invalid/" );
	const loader = createUiAssets( /** @type {any} */ (assets), () => {}, "https://fixture.invalid/", () => {} );
	const warm = Array.from( { length: WARM_IMAGES }, ( _, i ) => `/assets/images/warm/${i}.png` );
	let steps = 0, now = 0;
	/** @type {readonly string[] | null} */
	let tiles = null;
	const entryReady = () => tiles !== null && loader.residentAll( tiles );
	while ( !entryReady() && steps < LIMIT_STEPS ) {
		assets.tick();
		minimap.step( false, true );
		tiles = minimap.entryTiles( JANGAN_POSE );
		loader.step( Object.freeze( [ ...(tiles ?? []), ...warm ] ), now += 16 );
		steps++;
	}
	const warming = warm.some( path => !loader.has( path ) );
	minimap.dispose();
	loader.dispose();
	return { steps, tiles, warming };
}

test("world entry waits for the minimap's tiles and they load ahead of the warm-up", () => {
	const { steps, tiles, warming } = loadingScreen( laneFake() );
	assert.ok( tiles?.includes( JANGAN_TILE ), "the loading screen demands the tile under the player" );
	assert.equal( tiles?.length, 9, "the 3 x 3 tiles the minimap draws around the pose" );
	assert.ok( steps <= MAX_STEPS, `the minimap tiles took ${steps} steps behind the warm-up` );
	assert.ok( warming, "the warm-up is still pending when the minimap is ready" );
});

test("a minimap catalogue that fails holds no world entry", () => {
	const { steps, tiles } = loadingScreen( laneFake( true ) );
	assert.deepEqual( tiles, [], "a failed catalogue draws no tiles" );
	assert.ok( steps < LIMIT_STEPS, "world entry was held by a catalogue that cannot load" );
});
