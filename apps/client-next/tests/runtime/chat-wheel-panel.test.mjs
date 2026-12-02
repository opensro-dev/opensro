/*
===========================================================================

chat-wheel-panel.test.mjs - the wheel over the chat while a window is open

#5165: with the inventory open, the wheel over the chat box scrolled
nothing. The chat claims the wheel by its own bounds, whatever page
is open; over an open main-popup page's frame the wheel is the
popup's and the chat behind it stays put.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const LINES = Array.from( { length: 20 }, ( _, i ) => ({
	channel: "all",
	name: "Player",
	gid: 1,
	text: "WHEEL" + String( i + 1 ).padStart( 2, "0" ),
	outgoing: false
}) );

/*
================
chatPoint

A point over the drawn chat rows: the first chat-line control's centre
sits inside the strip the wheel claims.
================
*/
function chatPoint( f ) {
	const row = f.presented()?.controls.find( c => c.id.startsWith( "chat-line:" ) );
	assert.ok( row, "the chat rows are drawn" );
	return [ row.rect[0] + row.rect[2] / 2, row.rect[1] + row.rect[3] / 2 ];
}

/*
================
wheel

Turns the wheel over a point until the chat reaches its end of travel.
================
*/
function wheel( f, point, delta ) {
	for ( let i = 0; i < 10; i++ ) f.ui.event( { kind: "scroll", x: point[0], y: point[1], delta } );
	f.ui.step( f.state, 2000 );
}

test( "the wheel over the chat scrolls it while the inventory is open (#5165)", () => {
	const f = uiFixture();
	try {
		f.state.gameplay.chat = { lines: LINES };
		f.ui.step( f.state, 1000 );
		assert.ok(
			f.presented()?.controls.some( c => c.id === "chat-text" ),
			"the chat box is drawn"
		);
		// The tail is on screen first: the newest line, not the oldest.
		assert.ok( f.hasText( "WHEEL20" ), "the newest line shows" );
		assert.ok( !f.hasText( "WHEEL01" ), "the oldest line is scrolled off" );
		const point = chatPoint( f );
		// With no window open the wheel walks the chat to its top.
		wheel( f, point, -120 );
		assert.ok( f.hasText( "WHEEL01" ), "the wheel reaches the oldest line" );
		assert.ok( !f.hasText( "WHEEL20" ), "the newest line scrolled off" );
		wheel( f, point, 120 );
		assert.ok( f.hasText( "WHEEL20" ), "the wheel returns to the tail" );
		// The reported pairing: inventory open, wheel over the chat.
		f.ui.event( { kind: "activate", id: "toggle-window:Inventory" } );
		f.ui.step( f.state, 3000 );
		assert.equal( f.ui.stats().panel, "Inventory" );
		wheel( f, point, -120 );
		assert.ok( f.hasText( "WHEEL01" ), "the wheel scrolls the chat under the open inventory" );
		assert.ok( !f.hasText( "WHEEL20" ), "the newest line scrolled off under the inventory" );
		// Over the popup's own frame the wheel is the popup's: the chat
		// behind it must not move. The frame's default centre at this
		// size sits well inside it.
		wheel( f, [ 1406, 626 ], 120 );
		assert.ok( f.hasText( "WHEEL01" ), "the chat stays put under the popup frame" );
		assert.ok( !f.hasText( "WHEEL20" ), "the tail stays hidden under the popup frame" );
		// Back over the chat, the wheel is the chat's again.
		wheel( f, point, 120 );
		assert.ok( f.hasText( "WHEEL20" ), "the wheel returns the chat to its tail" );
		// A non-popup window over the chat claims the wheel the same
		// way: drag the world map over the chat strip, and a turn over
		// the covered chat leaves it where it was.
		f.ui.event( { kind: "activate", id: "toggle-window:Inventory" } );
		f.ui.step( f.state, 4000 );
		assert.equal( f.ui.stats().panel, "" );
		f.ui.event( { kind: "activate", id: "toggle-window:Map" } );
		f.ui.step( f.state, 5000 );
		assert.equal( f.ui.stats().panel, "Map" );
		f.ui.event( { kind: "drag", id: "map-drag", dx: -350, dy: 300 } );
		f.ui.step( f.state, 5500 );
		const pan = f.presented()?.controls.find( c => c.id === "map-pan" );
		assert.ok(
			pan && point[0] >= pan.rect[0] && point[0] < pan.rect[0] + pan.rect[2] &&
				point[1] >= pan.rect[1] && point[1] < pan.rect[1] + pan.rect[3],
			"the dragged map covers the chat point"
		);
		wheel( f, point, -120 );
		assert.ok( f.hasText( "WHEEL20" ), "the chat stays at its tail under the world map" );
		assert.ok( !f.hasText( "WHEEL01" ), "the oldest line stays hidden under the world map" );
		f.ui.event( { kind: "activate", id: "toggle-window:Map" } );
		f.ui.step( f.state, 6000 );
		assert.equal( f.ui.stats().panel, "" );
		wheel( f, point, -120 );
		assert.ok( f.hasText( "WHEEL01" ), "the wheel scrolls the chat again once the map closes" );
	} finally {
		f.dispose();
	}
} );
