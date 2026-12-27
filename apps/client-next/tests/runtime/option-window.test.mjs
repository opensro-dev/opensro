/*
===========================================================================

option-window.test.mjs - the Options window's five pages

One tab's page shows at a time, and each list offers only what it holds.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const SETTLE_STEPS = 6;
const STEP_MS = 100;
const VIDEO = 0;
const INPUT = 3;
const GAME = 4;
// What only the page of each tab offers: video, audio, camera, input, game.
const PAGES = [ "option-video-", "option-audio:", "option-sight:", "option-bind:", "option-toggle:" ];
const BEGINNER_LEVEL = 19;
const KEYS = 34;
const KEYS_SHOWN = 10;
const TURNS = 40;

/*
================
optionWindow

The window as a character of one level opens it.
================
*/
function optionWindow( t, level = BEGINNER_LEVEL ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	f.state.gameplay = { ...f.state.gameplay, progression: { level, maxLevel: level, masteries: [] } };
	let now = 0;
	const step = () => {
		for ( let i = 0; i < SETTLE_STEPS; i++ ) f.ui.step( f.state, now += STEP_MS );
	};
	const click = id => {
		f.ui.event( { kind: "activate", id } );
		step();
	};
	const starting = prefix => f.presented()?.controls.filter( c => c.id.startsWith( prefix ) ) ?? [];
	step();
	click( "open-window:Option" );
	return { click, starting };
}

test("a tab shows its own page, and only video can be applied before OK", t => {
	const { click, starting } = optionWindow( t );
	for ( const tab of PAGES.keys() ) {
		click( "option-tab:" + tab );
		assert.deepEqual( PAGES.filter( page => starting( page ).length ), [ PAGES[tab] ] );
		assert.equal( starting( "option-apply" ).length, tab === VIDEO ? 1 : 0 );
		assert.equal( starting( "option-ok" ).length, 1 );
	}
});

test("a drop-down list opens on the choice in use and closes on a new one", t => {
	const { click, starting } = optionWindow( t );
	const combo = starting( "option-video-combo:" ).at( -1 ).id, slot = combo.split( ":" )[1];
	const choices = () => starting( `option-video-choice:${slot}:` );
	assert.deepEqual( choices(), [] );
	click( combo );
	assert.equal( choices().filter( c => c.selected ).length, 1 );
	const other = choices().find( c => !c.selected ).id;
	click( other );
	assert.deepEqual( choices(), [] );
	click( combo );
	assert.deepEqual( choices().filter( c => c.selected ).map( c => c.id ), [ other ] );
});

test("the key list scrolls to its last key and no further", t => {
	const { click, starting } = optionWindow( t );
	click( "option-tab:" + INPUT );
	assert.equal( starting( "option-bind:" ).length, KEYS_SHOWN );
	for ( let i = 0; i < TURNS; i++ ) click( "option-input-down" );
	const shown = starting( "option-bind:" );
	assert.equal( shown.length, KEYS_SHOWN );
	assert.equal( shown.at( -1 ).id, "option-bind:" + (KEYS - 1) );
});

test("a game list's arrows switch off at its ends", t => {
	const { click, starting } = optionWindow( t );
	const off = () => [ "-1", "1" ].map( step => starting( "option-scroll:0:" + step )[0].disabled );
	click( "option-tab:" + GAME );
	assert.deepEqual( off(), [ true, false ] );
	for ( let i = 0; i < TURNS; i++ ) click( "option-scroll:0:1" );
	assert.deepEqual( off(), [ false, true ] );
});

test("only a character of up to level 19 can wear the beginner's mark", t => {
	for ( const [level, disabled] of [ [ BEGINNER_LEVEL, false ], [ BEGINNER_LEVEL + 1, true ] ] ) {
		const { click, starting } = optionWindow( t, level );
		click( "option-tab:" + GAME );
		assert.equal( starting( "option-beginner" )[0].disabled, disabled );
	}
});
