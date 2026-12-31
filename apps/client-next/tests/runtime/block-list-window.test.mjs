/*
===========================================================================

block-list-window.test.mjs - the Block List window's art and its question

Opens the production window, so this suite needs the generated asset tree.
The window's own rules are in block-list-hud.test.mjs.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

test("a picked row's art is asked for before a name is picked", () => {
	const fixture = uiFixture();
	fixture.state.gameplay = {
		...fixture.state.gameplay,
		chat: { lines: [], pending: false, blocked: [ "someone" ], blockPending: false, blockError: null }
	};
	fixture.ui.step( fixture.state, 0 );
	fixture.ui.event( { kind: "activate", id: "open-window:Blocking" } );
	for ( let now = 100; now < 1000; now += 100 ) fixture.ui.step( fixture.state, now );
	assert.ok( fixture.requested.some( path => path.includes( "gil_bar02_select" ) ) );
	fixture.dispose();
});

test("the question beside the list keeps its name in both looks", () => {
	for ( const v1696Interface of [ false, true ] ) {
		/** @type {any[]} */
		const sent = [];
		const fixture = uiFixture( message => {
			if ( message.kind === "gameplay" ) sent.push( message.command );
		} );
		const chat = {
			lines: [],
			pending: false,
			blocked: [ "first", "second" ],
			blockPending: false,
			blockError: null
		};
		fixture.ui.event( {
			kind: "experimental-preferences",
			value: experimentalOptions( { flexibleGameWindows: true, v1696Interface } )
		} );
		fixture.state.gameplay = { ...fixture.state.gameplay, chat };
		/** @type {any} */
		let out = null;
		let now = 0;
		const press = ( /** @type {string} */ id ) => {
			fixture.ui.event( { kind: "activate", id } );
			for ( let frame = 0; frame < 8; frame++ ) out = fixture.ui.step( fixture.state, now += 100 ) ?? out;
			return out.controls.map( ( /** @type {{ id: string }} */ control ) => control.id );
		};
		press( "" );
		press( "open-window:Blocking" );
		press( "blocking-row:0" );
		assert.ok( press( "blocking-remove" ).includes( "blocking-row:1" ), "the list stays clickable" );
		press( "blocking-row:1" );
		press( "blocking-ok" );
		assert.deepEqual( sent.filter( c => c.kind === "whisper-block" ), [
			{ kind: "whisper-block", name: "first", blocked: false }
		] );
		press( "blocking-add" );
		assert.ok( !press( "blocking-tab:1" ).includes( "blocking-ok" ), "the other list withdraws it" );
		fixture.dispose();
	}
});
