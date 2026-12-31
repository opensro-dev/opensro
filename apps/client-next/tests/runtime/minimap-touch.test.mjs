/*
===========================================================================

minimap-touch.test.mjs - a finger reaches the minimap's buttons on a phone

The dial's buttons draw at 14 to 24 pixels on a phone. The touch layout lets
the dial itself open the world map and gives both zoom buttons a wider area,
without moving a picture. A mouse keeps the authored buttons.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { controlHitRect, topmostControlAt } from "../../src/engine/foundation/ui/hit-test.ts";

const MAP = "toggle-window:Map", ZOOM_IN = "minimap-in", ZOOM_OUT = "minimap-out";
const PHONES = /** @type {const} */ ([ [ 390, 664 ], [ 360, 560 ], [ 844, 340 ], [ 740, 300 ] ]);
// The least side of the dial's area, and of a zoom button's on the shortest
// screen, where everything shrinks most.
const DIAL_LEAST = 70, ZOOM_LEAST = 18;
const FRAME_MS = 400, SETTLE_FRAMES = 4;
const media = globalThis.matchMedia;

afterEach( () => {
	globalThis.matchMedia = media;
} );

/*
================
minimapAt

The HUD at a screen size with its minimap showing.
================
*/
/** @param {any} t @param {readonly [number, number]} screen */
function minimapAt( t, [width, height], touch = true ) {
	globalThis.matchMedia = /** @type {typeof media} */ (/** @type {unknown} */ (() => ({ matches: touch })));
	const f = uiFixture();
	t.after( () => f.dispose() );
	let now = 0;
	const step = () => {
		for ( let i = 0; i < SETTLE_FRAMES; i++ ) f.ui.step( f.state, now += FRAME_MS );
		return defined( f.presented() ).controls;
	};
	Object.assign( f.state, { width, height } );
	step();
	f.ui.event( { kind: "activate", id: "mall-notice-close" } );
	if ( touch ) f.ui.event( { kind: "activate", id: "compact-map" } );
	const controls = step();
	const find = id => defined( controls.find( c => c.id === id ), id );
	return { f, step, controls, find };
}

for ( const screen of PHONES ) {
	test(`the dial opens the world map and both zooms fit a finger, ${screen.join( " x " )}`, t => {
		const { f, step, controls, find } = minimapAt( t, screen );
		for ( const id of [ MAP, ZOOM_IN, ZOOM_OUT ] ) {
			const { rect } = find( id ), [x, y, w, h] = controlHitRect( find( id ) );
			const least = id === MAP ? DIAL_LEAST : ZOOM_LEAST;
			assert.ok( w >= least && h >= least, `${id} ${w} x ${h}` );
			assert.ok(
				x >= 0 && y >= 0 && x + w <= screen[0] + 1 && y + h <= screen[1] + 1,
				id + " leaves the screen"
			);
			// Each button keeps its own picture, whatever its neighbour covers.
			const middle = topmostControlAt( controls, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2 );
			assert.equal( middle?.id, id );
		}
		const [x, y, w, h] = controlHitRect( find( MAP ) );
		const tapped = defined( topmostControlAt( controls, x + w / 2, y + h / 2 ) );
		assert.equal( tapped.id, MAP, "the middle of the dial" );
		f.ui.event( { kind: "activate", id: tapped.id } );
		step();
		assert.equal( f.ui.stats().panel, "Map" );
	});
}

test("a mouse keeps the buttons as they are drawn", t => {
	const { find } = minimapAt( t, [ 1280, 900 ], false );
	for ( const id of [ MAP, ZOOM_IN, ZOOM_OUT ] ) assert.equal( find( id ).hitRect, undefined, id );
});
