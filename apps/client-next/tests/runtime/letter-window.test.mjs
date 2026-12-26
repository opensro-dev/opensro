/*
===========================================================================

letter-window.test.mjs - the delete question stays about its letter

Opens the production mailbox, so this suite needs the generated asset tree.
The mailbox's own order of requests is in letters.test.mjs.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const MAILBOX = [ "Alma", "Berk", "Cale" ].map( ( sender, id ) => ({
	id,
	sender,
	modelRefId: 1907,
	received: 0,
	read: false,
	body: "Hello"
}) );
const [ALMA, BERK, CALE] = MAILBOX;

/*
================
mailbox

The mailbox open in one look, with three letters.
================
*/
function mailbox( t, look ) {
	/** @type {any[]} */
	const sent = [];
	const f = uiFixture( message => {
		if ( message.kind === "gameplay" ) sent.push( message.command );
	} );
	t.after( () => f.dispose() );
	f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( look ) } );
	/** @type {any} */
	let out = null;
	let now = 0;
	const hold = rows => {
		f.state.gameplay = { ...f.state.gameplay, letters: { rows, reading: -1, alarm: false } };
		for ( let frame = 0; frame < 8; frame++ ) out = f.ui.step( f.state, now += 100 ) ?? out;
		return out.controls.map( control => control.id );
	};
	const press = id => {
		f.ui.event( { kind: "activate", id } );
		return hold( f.state.gameplay.letters.rows );
	};
	f.state.gameplay = { ...f.state.gameplay, social: emptySocial( "Player" ) };
	hold( MAILBOX );
	press( "open-window:Guild" );
	press( "guild-tab:5" );
	const row = look.v1696Interface ? "letter-open:" : "letter-row:";
	return {
		hold,
		press,
		pick: letter => press( row + letter.id ),
		deletes: () => sent.filter( c => c.kind === "letter-delete" )
	};
}

for ( const flexibleGameWindows of [ false, true ] ) {
	for ( const v1696Interface of [ false, true ] ) {
		const look = { flexibleGameWindows, v1696Interface };
		test( "a delete question stays about its letter: " + JSON.stringify( look ), t => {
			const { hold, press, pick, deletes } = mailbox( t, look );
			pick( BERK );
			assert.ok( press( "letter-delete" ).includes( "letter-delete-ok" ) );
			assert.ok( hold( [ BERK, CALE ] ).includes( "letter-delete-ok" ), "an earlier letter left" );
			press( "letter-delete-ok" );
			assert.deepEqual( deletes(), [ { kind: "letter-delete", id: BERK.id } ] );
			press( "letter-delete" );
			assert.ok( !hold( [ CALE ] ).includes( "letter-delete-ok" ), "its letter left" );
			press( "letter-delete" );
			assert.equal( deletes().length, 1, "and with it the selection" );
		} );
	}
}

test("another pick withdraws the delete question, which names nobody", t => {
	const { press, pick, deletes } = mailbox( t, { flexibleGameWindows: true } );
	pick( ALMA );
	press( "letter-delete" );
	assert.ok( !pick( BERK ).includes( "letter-delete-ok" ) );
	press( "letter-delete-ok" );
	assert.deepEqual( deletes(), [] );
});
