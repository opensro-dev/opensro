/*
===========================================================================

phone-windows.test.mjs - windows move and come forward on a phone

The touch layout fits every window into the same small area, so a shop
opens on top of the bag. Its windows move and raise there without a
setting, never cover the quickslots, and never touch the desktop's saved
positions.

===========================================================================
*/
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
// Registered first: the scenarios load client sources as they are imported.
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";
import { OFF } from "../helpers/experimental-off.mjs";
import { SERVICE_WINDOWS } from "../helpers/ui-panel-scenarios.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { topmostControlAt } from "../../src/engine/foundation/ui/hit-test.ts";

/** @typedef {[number, number]} Screen */
/** @type {Screen} */
const PORTRAIT = [ 411, 762 ];
/** @type {Screen} */
const LANDSCAPE = [ 762, 411 ];
/** @type {Screen} */
const DESKTOP = [ 1280, 900 ];
const SHOP = "window-drag:Shop", BAG = "main-popup-drag";
const FRAME_MS = 400, SETTLE_FRAMES = 4;
const media = globalThis.matchMedia;

afterEach( () => {
	globalThis.matchMedia = media;
} );

/*
================
shopAt

The HUD at a screen size with a shop open, every option off. touch picks
the pointer the browser reports; saved collects the saved positions.
================
*/
/** @param {any} t @param {Screen} screen */
function shopAt( t, screen, touch = true ) {
	globalThis.matchMedia = /** @type {typeof media} */ (/** @type {unknown} */ (() => ({ matches: touch })));
	const saved = [];
	const f = uiFixture( undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
		saveWindowPositions: value => saved.push( value )
	} );
	t.after( () => f.dispose() );
	let now = 0;
	/*
	================
	size
	================
	*/
	/** @param {Screen} next */
	function size( [w, h] ) {
		Object.assign( f.state, { width: w, height: h } );
		return step();
	}
	/*
	================
	step
	================
	*/
	function step() {
		for ( let i = 0; i < SETTLE_FRAMES; i++ ) f.ui.step( f.state, now += FRAME_MS );
		assert.equal( f.ui.stats().error, null );
		return defined( f.presented() ).controls;
	}
	f.ui.event( { kind: "experimental-preferences", value: { ...OFF } } );
	size( screen );
	const open = SERVICE_WINDOWS.Shop ?? (() => f.ui.event( { kind: "activate", id: "open-window:Shop" } ));
	open( f, step );
	step();
	return { f, step, size, saved };
}

/*
================
rectOf
================
*/
function rectOf( controls, id ) {
	return defined( controls.find( c => c.id === id ), id ).rect;
}

/*
================
quickslotsUncovered
================
*/
function quickslotsUncovered( controls, when ) {
	for ( const slot of controls.filter( c => c.id.startsWith( "hotbar:" ) ) ) {
		const [x, y, w, h] = slot.rect;
		assert.equal( topmostControlAt( controls, x + w / 2, y + h / 2 )?.id, slot.id, when + ": " + slot.id );
	}
}

test("a shop on a phone moves with its paint, by a finger on its title", t => {
	const { f, step } = shopAt( t, PORTRAIT );
	const before = step(), [x, y, w, h] = rectOf( before, SHOP );
	assert.equal( topmostControlAt( before, x + w / 2, y + h - 2 )?.id, SHOP, "the whole title bar is the handle" );
	const art = defined( f.products.at( -1 ) ).quads;
	f.ui.event( { kind: "press", id: SHOP } );
	f.ui.event( { kind: "drag", id: SHOP, dx: 60, dy: -90 } );
	const after = step();
	assert.deepEqual( rectOf( after, SHOP ), [ x + 60, y - 90, w, h ] );
	const moved = defined( f.products.at( -1 ) ).quads;
	const title = art.filter( q => q.rect[0] >= x && q.rect[1] >= y && q.rect[0] < x + w && q.rect[1] < y + h );
	assert.ok(
		title.some( q =>
			moved.some( m => m.texture === q.texture && m.rect[0] === q.rect[0] + 60 && m.rect[1] === q.rect[1] - 90 )
		)
	);
});

test("touching the covered bag brings it in front of the shop, and back", t => {
	const { f, step } = shopAt( t, PORTRAIT );
	/*
	================
	bagInFront
	================
	*/
	function bagInFront() {
		const ids = step().map( c => c.id );
		return ids.indexOf( BAG ) > ids.indexOf( SHOP );
	}
	assert.equal( bagInFront(), false );
	f.ui.event( { kind: "press", id: BAG } );
	assert.equal( bagInFront(), true );
	f.ui.event( { kind: "press", id: SHOP } );
	assert.equal( bagInFront(), false );
});

test("a window dragged past the edge stays above the quickslots, also after a rotation", t => {
	const { f, step, size } = shopAt( t, PORTRAIT );
	f.ui.event( { kind: "drag", id: SHOP, dx: 5000, dy: 5000 } );
	quickslotsUncovered( step(), "portrait" );
	for ( const screen of [ LANDSCAPE, PORTRAIT ] ) {
		const controls = size( screen ), [x, y, w, h] = rectOf( controls, SHOP );
		assert.ok( x >= 0 && y >= 0 && x + w <= screen[0] && y + h <= screen[1], screen.join( "x" ) );
		quickslotsUncovered( controls, screen.join( "x" ) );
	}
});

test("a move on the touch layout never reaches the desktop position", t => {
	const moved = shopAt( t, DESKTOP ), still = shopAt( t, DESKTOP );
	moved.size( PORTRAIT );
	still.size( PORTRAIT );
	const fitted = rectOf( still.step(), SHOP );
	moved.f.ui.event( { kind: "drag", id: SHOP, dx: 40, dy: -70 } );
	assert.notDeepEqual( rectOf( moved.step(), SHOP ), fitted );
	// Growing back re-lays both the same way: only the drag differs.
	assert.deepEqual( rectOf( moved.size( DESKTOP ), SHOP ), rectOf( still.size( DESKTOP ), SHOP ) );
	moved.f.dispose();
	still.f.dispose();
	assert.deepEqual( moved.saved.at( -1 ), still.saved.at( -1 ) );
});

test("a mouse on a small window keeps the fixed layout", t => {
	const { step } = shopAt( t, PORTRAIT, false );
	assert.equal( step().some( c => c.id.startsWith( "flex-body:" ) ), false );
});
