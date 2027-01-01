/*
===========================================================================

minimap-area-name.test.mjs - a place name stays on the minimap's plate

"Serpent Hall Central Passage" ran out over both edges of its plate. A name
wider than the plate takes the small face, on one line or on two; a short name
keeps the authored face.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fontAtlas, readServedBytes, uiFixture } from "../helpers/ui-fixture.mjs";

const { expandTextRuns } = await import( "../../src/engine/foundation/rendering/text-run.ts" );

const WIDTH = 1024, HEIGHT = 768;
// CNIFMinimap's left edge, and the black socket of its name plate inside it:
// between the two rims at the sides, and down to the coordinates' row.
const ROOT_X = WIDTH - 129, SOCKET_LEFT = 8, SOCKET_RIGHT = 121, PLATE_TOP = 5, PLATE_BOTTOM = 26;
// The later skin's plate sits this much higher.
const LATER_RISE = 3;
// How far left of the plate a name that runs over is still looked for.
const SEARCH = 60;
// Letter tops of one line lie closer together than this.
const ONE_LINE = 5;
const FRAMES = 20, FRAME_MS = 50;
const ZONE_NAMES = "/assets/text/textzonename.en.json", REGION = 25000;
const LONG_NAME = "Serpent Hall Central Passage", SHORT_NAME = "Jangan";

/*
================
nameGlyphs

The glyph boxes drawn in the plate's rows, for a player in a place called name.
================
*/
/** @param {string} name @param {boolean} later */
function nameGlyphs( name, later ) {
	const table = JSON.parse( new TextDecoder().decode( readServedBytes( ZONE_NAMES ) ) );
	table.entries[String( REGION )] = name;
	const published = { [ZONE_NAMES]: new TextEncoder().encode( JSON.stringify( table ) ) };
	const none = () => {};
	const f = uiFixture( none, () => false, none, none, none, none, none, {}, published );
	try {
		const state = /** @type {any} */ (f.state);
		Object.assign( state, { width: WIDTH, height: HEIGHT } );
		state.gameplay = { ...state.gameplay, pose: { ...state.gameplay.pose, regionId: REGION } };
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: later } }) );
		for ( let i = 0; i < FRAMES; i++ ) f.ui.step( f.state, 1000 + i * FRAME_MS );
		return expandTextRuns( f.scenes.at( -1 )?.quads ?? [] )
			.filter( q => q.texture === fontAtlas.image )
			.map( q => q.rect )
			.filter( ( [x, y, , h] ) => x > ROOT_X - SEARCH && y + h <= PLATE_BOTTOM );
	} finally {
		f.dispose();
	}
}

for ( const later of [ false, true ] ) {
	test(`a long place name stays on its plate, later skin ${later}`, () => {
		const glyphs = nameGlyphs( LONG_NAME, later );
		for ( const [x, y, w] of glyphs ) {
			assert.ok( x >= ROOT_X + SOCKET_LEFT && x + w <= ROOT_X + SOCKET_RIGHT, "x " + (x - ROOT_X) );
			assert.ok( y >= PLATE_TOP - (later ? LATER_RISE : 0), "y " + y );
		}
		// The space the name breaks at is not drawn.
		assert.equal( glyphs.length, LONG_NAME.length - 1, "the whole name is drawn" );
		const short = nameGlyphs( SHORT_NAME, later );
		assert.equal( short.length, SHORT_NAME.length, "the short name" );
		const tops = short.map( ( [, y] ) => y );
		assert.ok( Math.max( ...tops ) - Math.min( ...tops ) < ONE_LINE, "the short name stays on one line" );
	});
}
