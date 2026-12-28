/*
===========================================================================
covered-question.mjs - exercise a confirmation behind a fresh invitation
===========================================================================
*/
import assert from "node:assert/strict";
import "./native-source-loader.mjs";
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

const INVITATION = { type: 1, gid: 9 };

/*
================
enableMovableWindows
================
*/
export function enableMovableWindows( f ) {
	f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( { flexibleGameWindows: true } ) } );
}

/*
================
coverQuestion

Both keys must leave the underlying question intact. Restore the original
social state so the caller can exercise the same question in front.
================
*/
export function coverQuestion( f, step, id ) {
	const game = f.state.gameplay;
	const shown = name => f.presented().controls.some( c => c.id === name );
	assert.ok( shown( id ), id );
	f.state.gameplay = { ...game, social: { ...game.social, invitation: INVITATION } };
	step();
	for ( const code of [ "Enter", "NumpadEnter", "Escape" ] ) {
		assert.ok( shown( "invite-accept" ) );
		f.ui.event( { kind: "key", code } );
		step();
		assert.ok( shown( id ), id + " stayed open after " + code );
	}
	assert.ok( shown( "invite-refuse" ) );
	f.ui.event( { kind: "activate", id: "invite-refuse" } );
	f.state.gameplay = game;
	step();
	assert.ok( shown( id ) );
}
