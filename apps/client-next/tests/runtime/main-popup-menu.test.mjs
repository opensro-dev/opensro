/*
===========================================================================

main-popup-menu.test.mjs - the Menu button never leads back to the quest list

The later client's quest list is a window of its own, without the main
popup's tabs. Remembered as the popup's last page, it was all the Menu button
opened, and a phone has no window keys to reach another page with. The
original quest page does have the tabs: quest-page.test.mjs covers that one.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { publishedAssetExistsSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// A build from a plain v1.150 client has no later list (#7181).
const LIST_LAYOUTS = [ "questlist", "questminilist" ].map( name => `/assets/data/res-ui-v1696/${name}.json` );
const LIST_BUILD = {
	skip: LIST_LAYOUTS.every( path => publishedAssetExistsSync( path ) ) ? false : "needs the later quest list"
};
const SETTLE_STEPS = 20;
const STEP_MS = 100;
const MENU = "hud-menu";

/*
================
menuHud

The production HUD and a press that settles it and returns the open window.
================
*/
function menuHud( t ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	let now = 0;
	const settle = () => {
		for ( let i = 0; i < SETTLE_STEPS; i++ ) f.ui.step( f.state, now += STEP_MS );
	};
	settle();
	return id => {
		f.ui.event( { kind: "activate", id } );
		settle();
		return f.ui.stats().panel;
	};
}

test( "after the quest list the Menu button opens the last page with tabs", LIST_BUILD, t => {
	const press = menuHud( t );
	assert.equal( press( MENU ), "Character" );
	assert.equal( press( "select-window:Inventory" ), "Inventory" );
	assert.equal( press( "select-window:Quests" ), "Quests" );
	assert.equal( press( "close-window:Quests" ), "" );
	assert.equal( press( MENU ), "Inventory" );
	assert.equal( press( MENU ), "" );
} );

test( "the Menu button over the open quest list opens the popup", LIST_BUILD, t => {
	const press = menuHud( t );
	assert.equal( press( "open-window:Quests" ), "Quests" );
	assert.equal( press( MENU ), "Character" );
	assert.equal( press( MENU ), "" );
} );
