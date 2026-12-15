/*
===========================================================================
training-window.test.mjs - exercise the rank picker in the full HUD
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

test("in the normal HUD the rank picker drags without blocking the world or buying on Enter", t => {
	const commands = [], f = uiFixture( c => commands.push( c.command ) );
	t.after( () => f.dispose() );
	const game = f.state.gameplay;
	game.masteryTotalOverride = 300;
	game.progression = { level: 90, skillPoints: 100000, masteries: [ { id: 257, level: 0 } ] };
	let now = 0;
	function step() {
		f.ui.step( f.state, now += 100 );
		return f.presented()?.controls ?? [];
	}
	function click( id ) {
		f.ui.event( { kind: "activate", id } );
		return step();
	}
	step();
	click( "open-window:Skills" );
	const rect = list => list.find( c => c.id === "window-drag:Training" )?.rect;
	const start = rect( click( "mastery:257" ) );
	assert.ok( start );
	assert.equal( f.ui.blocks( 80, 210 ), false );
	f.ui.event( { kind: "drag", id: "window-drag:Training", dx: 18, dy: -12 } );
	assert.deepEqual( rect( step() ), [ start[0] + 18, start[1] - 12, start[2], start[3] ] );
	click( "skill-confirm-max" );
	f.ui.event( { kind: "key", code: "Enter" } );
	step();
	assert.equal( commands.length, 0 );
	click( "skill-confirm-ok" );
	assert.deepEqual( commands, [ { kind: "mastery-train", id: 257 } ] );
	click( "skill-confirm-cancel" );
	assert.equal( rect( step() ), undefined );
});
