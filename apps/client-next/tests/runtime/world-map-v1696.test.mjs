/*
===========================================================================

world-map-v1696.test.mjs - the renewal world map chrome

Port-only, not native (v1.696 interface, #5118): with the option on the M
window takes the renewal chrome (worldmapguide_renewal.2dt, loaded at
0x7ed7dd in 0x7ed310 and 0x809c67 in 0x809c40): the quest row's inert
checkbox, the pin one row lower and eight left, the deeper bigframe foot;
with the option off every piece keeps the v1.188 place and the bigframe
is never requested. Driven through the production HUD like
world-map-open.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// The one chrome piece the renewal republishes (map-chrome.ts).
const BIGFRAME_PATH = "/assets/images/v1696/interface/worldmap/wmap_wnd_bottom_bigframe.texture";
// The window-relative places of the follow pin in both skins, and the
// monster level filter's own rect, which both skins keep and whose place
// names the window's origin.
const LATER_PIN = [ 594, 47, 36, 36 ], EARLIER_PIN = [ 605, 39, 36, 36 ];
const LEVEL_FILTER_RECT = [ 614, 426, 16, 16 ];
// The renewal foot's quest row checkbox (worldmapguide_renewal.2dt record
// 28, window-relative).
const QUEST_FILTER_RECT = [ 614, 447, 16, 16 ];

/*
================
openMap

The world with the later interface on when asked, the M window open and
its controls published. The map toggle is the minimap corner's own
button, whichever skin draws the minimap.
================
*/
function openMap( later ) {
	const f = uiFixture();
	if ( later ) {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
	}
	for ( let time = 0; time < 2000; time += 100 ) f.ui.step( f.state, time );
	f.ui.event( { kind: "activate", id: "toggle-window:Map" } );
	let shown = null;
	for ( let time = 2000; time < 9000; time += 100 ) {
		shown = f.ui.step( f.state, time ) ?? shown;
		if ( shown?.controls.some( row => row.id === "map-level-filter" ) ) break;
	}
	return { f, shown: defined( shown ) };
}

/*
================
control
================
*/
function control( view, id ) {
	return view.controls.find( row => row.id === id );
}

/*
================
relative

A control's rect relative to the window origin.
================
*/
function relative( row, origin ) {
	return [ row.rect[0] - origin[0], row.rect[1] - origin[1], ...row.rect.slice( 2 ) ];
}

/*
================
checkFoot

One skin's chrome: the monster level filter (whose place both skins
keep) names the window's origin; the quest row's checkbox stands at its
renewal place, inert and off, only under the later skin; the pin follows
the skin; the bigframe is requested only under the later skin.
================
*/
function checkFoot( f, shown, enabled ) {
	const level = defined( control( shown, "map-level-filter" ) );
	const origin = [ level.rect[0] - LEVEL_FILTER_RECT[0], level.rect[1] - LEVEL_FILTER_RECT[1] ];
	assert.deepEqual( level.rect.slice( 2 ), LEVEL_FILTER_RECT.slice( 2 ) );
	const quest = control( shown, "map-quest-filter" );
	assert.equal( !!quest, enabled, "the quest row only on the renewal foot" );
	if ( quest ) {
		assert.deepEqual( relative( quest, origin ), QUEST_FILTER_RECT );
		assert.equal( quest.disabled, true, "the port has no quest-level filter (BACKLOG)" );
		assert.equal( quest.selected, false, "its checkbox stays in its off face" );
	}
	const pin = defined( control( shown, "map-pin" ) );
	assert.deepEqual( relative( pin, origin ), enabled ? LATER_PIN : EARLIER_PIN );
	assert.equal( f.requested.includes( BIGFRAME_PATH ), enabled );
}

test("the foot offers the quest row's inert checkbox only under the later skin", () => {
	for ( const enabled of [ false, true ] ) {
		const { f, shown } = openMap( enabled );
		try {
			checkFoot( f, shown, enabled );
		} finally {
			f.dispose();
		}
	}
});
