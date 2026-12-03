/*
===========================================================================

v1696-academy-window.test.mjs - where the Academy popup opens under the skin

Port-only, not native (v1.696 interface, #5118): with the later skin on the
Academy popup opens centred in its own placement frame and keeps a drag
for the session; the docked character pages and the skin-off popup keep
the native bottom-right dock (CIFMainPopup, 0x6a0ca9).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

// The fixture's viewport and CIFMainPopup's authored size.
const VIEW = [ 1600, 900 ], POPUP = [ 388, 408 ];
// The drag region starts this far into the popup frame (its title strip).
const DRAG_INSET = 10;
// The native dock's x (width - popup width); the centred spot under the skin.
const DOCK_X = VIEW[0] - POPUP[0] + DRAG_INSET;
const CENTRE = [ (VIEW[0] - POPUP[0]) / 2 + DRAG_INSET, (VIEW[1] - POPUP[1]) / 2 ];

/*
================
popupFixture

The world settled with the skin on or off and a campless player.
================
*/
function popupFixture( t, on ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	f.state.gameplay = { ...f.state.gameplay, academy: { member: false, request: null, rows: [], page: 0 } };
	f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
	let now = 1000;
	const step = () => {
		for ( let i = 0; i < 20; i++ ) f.ui.step( f.state, now += 100 );
	};
	step();
	/*
	================
	popupRect

	Press the key and read the popup's drag region.
	================
	*/
	const popupRect = code => {
		f.ui.event( { kind: "key", code } );
		step();
		return defined( f.presented()?.controls.find( c => c.id === "main-popup-drag" ), code ).rect;
	};
	return { f, step, popupRect };
}

test("on: Academy opens centred and keeps its drag; the character page stays docked", t => {
	const { f, step, popupRect } = popupFixture( t, true );
	const academy = popupRect( "KeyL" );
	assert.deepEqual( academy.slice( 0, 2 ), CENTRE );
	f.ui.event( /** @type {any} */ ({ kind: "drag", id: "main-popup-drag", dx: 10, dy: 5 }) );
	step();
	const moved = defined( f.presented()?.controls.find( c => c.id === "main-popup-drag" ) ).rect;
	assert.deepEqual( moved.slice( 0, 2 ), [ CENTRE[0] + 10, CENTRE[1] + 5 ] );
	assert.equal( popupRect( "KeyC" )[0], DOCK_X, "the docked pages keep their own place" );
});

test("off: Academy docks bottom-right as every main popup page", t => {
	const { popupRect } = popupFixture( t, false );
	assert.equal( popupRect( "KeyL" )[0], DOCK_X );
});

test("the side tab column shows only with the skin off", t => {
	for ( const on of [ false, true ] ) {
		const { f, popupRect } = popupFixture( t, on );
		popupRect( "KeyL" );
		// org_ss/acadmy_menu.png and char_menu.png: the later client has no
		// side tabs; its pages open from the menu bar.
		const tabs = defined( f.presented() ).controls.filter( c => c.id.startsWith( "select-window:" ) );
		assert.equal( tabs.length, on ? 0 : 7, on ? "on" : "off" );
	}
});
