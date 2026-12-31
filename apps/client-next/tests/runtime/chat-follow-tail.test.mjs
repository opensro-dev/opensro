/*
===========================================================================

chat-follow-tail.test.mjs - a line for the open tab brings scrolled chat current

Reproduces #6225 through the production HUD: the chat pane is read some rows
back when lines arrive. A line the open tab shows returns it to the newest
row, as the native list does on insertion; a line only another tab shows
leaves the reader's scrollback alone.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// Chat channels (chat-tabs.ts CHAT_TAB_CHANNELS): general chat and party.
const GENERAL_CHANNEL = 1;
const PARTY_CHANNEL = 4;
// The Party tab's index in the chat row.
const PARTY_TAB = 1;
const HISTORY_ROWS = 12;
const SCROLL_BACK_ROWS = 3;

/*
================
chatLine
================
*/
function chatLine( sequence, channel, text ) {
	return { sequence, channel, name: "Speaker", text, outgoing: false };
}

/*
================
withChat
================
*/
function withChat( state, lines ) {
	return { ...state, gameplay: { ...state.gameplay, chat: { pending: false, error: null, lines } } };
}

/*
================
scrollBack
================
*/
function scrollBack( ui ) {
	for ( let row = 0; row < SCROLL_BACK_ROWS; row++ ) ui.event( { kind: "activate", id: "chat-scroll-up" } );
}

/*
================
open tab follows, other tabs do not
================
*/
test("a party line brings the scrolled Party tab back to its newest row; a general line does not", () => {
	const fixture = uiFixture();
	const { ui, state } = fixture;
	const history = Array.from(
		{ length: HISTORY_ROWS },
		( _, index ) => chatLine( index + 1, PARTY_CHANNEL, "Party history " + (index + 1) )
	);
	try {
		let frame = 1;
		ui.step( withChat( state, history ), frame++ );
		ui.event( { kind: "activate", id: "chat-tab:" + PARTY_TAB } );
		ui.step( withChat( state, history ), frame++ );
		assert.ok( fixture.hasText( "Party history 12" ), "the Party tab opens on its newest row" );

		scrollBack( ui );
		ui.step( withChat( state, history ), frame++ );
		assert.ok( !fixture.hasText( "Party history 12" ), "the reader scrolled back" );

		const general = [ ...history, chatLine( HISTORY_ROWS + 1, GENERAL_CHANNEL, "General elsewhere" ) ];
		ui.step( withChat( state, general ), frame++ );
		assert.ok( !fixture.hasText( "Party history 12" ), "a line the Party tab hides keeps the scrollback" );

		const party = [ ...general, chatLine( HISTORY_ROWS + 2, PARTY_CHANNEL, "Party arrives" ) ];
		ui.step( withChat( state, party ), frame++ );
		assert.ok( fixture.hasText( "Party arrives" ), "the party line shows on its first HUD update" );

		scrollBack( ui );
		ui.step( withChat( state, party ), frame++ );
		assert.ok( !fixture.hasText( "Party arrives" ), "repainting the same lines keeps scrollback available" );
	} finally {
		fixture.dispose();
	}
});
