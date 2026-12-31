/*
===========================================================================

fortress-window-order.test.mjs - the fortress windows over the talk menu

The Cave of Discipline and the Fortress Introduction open from the fortress
administrator's talk menu, which stays open below them. Drives the real HUD
with its built layouts, apart from fortress-dungeon.test.mjs, whose checks
need no game data.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";

const { panelCloseId } = await import( sourceFileUrl( "src/engine/foundation/ui/panels.ts" ).href );
const { uiFixture } = await import( "../helpers/ui-fixture.mjs" );
const { OPENERS } = await import( "../helpers/ui-panel-scenarios.mjs" );
const TALK_END = "npc-talkend";
// One HUD step long enough for its fades and requests to settle.
const SETTLE_MS = 1600;

// The later control wins a click: a window under the menu it was opened
// from shows its buttons but cannot be pressed.
for ( const window of [ "Cave of Discipline", "Fortress Introduction" ] ) {
	test(`${window} opens over the talk menu`, () => {
		const f = uiFixture();
		let clock = 0;
		const step = () => f.ui.step( f.state, clock += SETTLE_MS );
		step();
		OPENERS[window]( f, step );
		step();
		const ids = f.presented().controls.map( control => control.id );
		f.dispose();
		assert.ok( ids.includes( TALK_END ), "the talk menu stays open" );
		assert.ok( ids.indexOf( panelCloseId( window ) ) > ids.lastIndexOf( TALK_END ), ids.join( " " ) );
	});
}
