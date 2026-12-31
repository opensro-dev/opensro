/*
===========================================================================

game-guide-hud.test.mjs - the Game Guide's choices, scroll places and origin

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createGameGuideHud, GUIDE_INDEX_ROWS } = await import( "../../src/engine/runtime/ui/hud/game-guide-hud.ts" );

/** @type {[number, number]} */
const SCREEN = [ 1600, 900 ];
const CENTRE = [ 590, 224 ];
const nothing = () => null;

test("another tab starts over; the open tab keeps its place", () => {
	const hud = createGameGuideHud();
	hud.press( "guide-group:7" );
	hud.press( "guide-article:9" );
	hud.press( "guide-index-down" );
	hud.press( "guide-tab:general" );
	assert.equal( hud.state().article, 9 );
	hud.press( "guide-tab:quests" );
	const { tab, article, groups, indexScroll } = hud.state();
	assert.deepEqual( [ tab, article, groups.size, indexScroll ], [ "quests", 0, 0, 0 ] );
	hud.press( "guide-tab:unknown" );
	assert.equal( hud.state().tab, "quests" );
});
test("a group shows its own page, and a second click closes it", () => {
	const hud = createGameGuideHud();
	hud.press( "guide-group:7" );
	assert.deepEqual( [ hud.state().article, hud.state().groups.has( 7 ) ], [ 7, true ] );
	hud.press( "guide-group:7" );
	assert.deepEqual( [ hud.state().article, hud.state().groups.has( 7 ) ], [ 7, false ] );
});
test("the page scrolls within what the article needs and starts over with the next one", () => {
	const hud = createGameGuideHud();
	hud.press( "guide-down" );
	hud.press( "guide-down" );
	assert.equal( hud.fitPage( 150, 75 ), 150 );
	hud.press( "guide-up" );
	assert.equal( hud.state().scroll, 50 );
	assert.equal( hud.drag( "guide-thumb", [ 0, 10 ], SCREEN ), true );
	assert.equal( hud.state().scroll, 70 );
	hud.press( "guide-article:3" );
	assert.equal( hud.state().scroll, 0 );
	hud.fitPage( 0, 0 );
	assert.equal( hud.drag( "guide-thumb", [ 0, 10 ], SCREEN ), false );
});
test("the index scrolls to its last page of rows", () => {
	const hud = createGameGuideHud();
	for ( let i = 0; i < 9; i++ ) hud.press( "guide-index-down" );
	assert.equal( hud.fitIndex( GUIDE_INDEX_ROWS + 4 ), 4 );
	hud.drag( "guide-index-thumb", [ 0, -141 ], SCREEN );
	assert.equal( hud.state().indexScroll, 2 );
	assert.equal( hud.fitIndex( 3 ), 0 );
});
test("the wheel scrolls what the pointer is on", () => {
	const hud = createGameGuideHud();
	hud.place( SCREEN, nothing );
	hud.fitPage( 100, 50 );
	const [x, y] = CENTRE;
	assert.equal( hud.wheel( [ x - 1, y + 50 ], 1, SCREEN ), false, "the index is closed" );
	hud.press( "guide-sidebar" );
	assert.equal( hud.wheel( [ x - 1, y + 50 ], 1, SCREEN ), true );
	assert.equal( hud.wheel( [ x - 206, y + 45 ], 1, SCREEN ), true );
	assert.equal( hud.wheel( [ x - 207, y + 50 ], 1, SCREEN ), false );
	assert.equal( hud.wheel( [ x - 1, y + 44 ], 1, SCREEN ), false );
	assert.deepEqual( [ hud.state().indexScroll, hud.state().scroll ], [ 2, 0 ] );
	assert.equal( hud.wheel( [ x, y + 35 ], 1, SCREEN ), true );
	assert.equal( hud.wheel( [ x + 420, y + 35 ], 1, SCREEN ), false );
	assert.equal( hud.wheel( [ x, y + 34 ], 1, SCREEN ), false );
	assert.equal( hud.wheel( [ x, y + 435 ], 1, SCREEN ), false );
	assert.deepEqual( [ hud.state().indexScroll, hud.state().scroll ], [ 2, 30 ] );
});
test("the window opens where it was left, stays on the screen and centres on a new size", () => {
	const hud = createGameGuideHud();
	hud.relay( SCREEN );
	assert.equal( hud.position(), null, "a closed guide has no place" );
	assert.deepEqual( hud.place( SCREEN, () => [ 40, 50 ] ), [ 40, 50 ] );
	assert.deepEqual( hud.place( SCREEN, nothing ), [ 40, 50 ] );
	hud.drag( "guide-drag", [ -90, 9000 ], SCREEN );
	assert.deepEqual( hud.position(), [ 0, 448 ] );
	hud.relay( [ 1000, 600 ] );
	assert.deepEqual( hud.position(), [ 290, 74 ] );
	hud.close();
	assert.deepEqual( hud.place( SCREEN, nothing ), CENTRE );
});
test("an event turns to its article, and a new session forgets everything", () => {
	const hud = createGameGuideHud();
	hud.press( "guide-sidebar" );
	hud.show( 5 );
	assert.deepEqual( [ hud.state().tab, hud.state().article ], [ "events", 5 ] );
	hud.reset();
	const { tab, article, indexOpen } = hud.state();
	assert.deepEqual( [ tab, article, indexOpen, hud.position() ], [ "general", 0, false, null ] );
	assert.equal( hud.press( "guide-indicator" ), false );
	assert.equal( hud.drag( "window-drag:Option", [ 1, 1 ], SCREEN ), false );
});
