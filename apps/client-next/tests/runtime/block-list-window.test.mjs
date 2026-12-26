/*
===========================================================================

block-list-window.test.mjs - the art the Block List window asks for

Opens the production window, so this suite needs the generated asset tree.
The window's own rules are in block-list-hud.test.mjs.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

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
