/*
===========================================================================

party-join-progress.test.mjs - the party join progress is nonmodal

The original client opens the join progress as a child section of the Party
Match window and captures no input (634EB0, 62E820, read in Binary Ninja for
the 925194b2a release; the vSRO client's CIFPartyJoinProgress agrees: a
draggable frame with a 200 ms gauge timer, no capture). This file pins that
the port keeps the HUD live while
it waits: its own box for ten seconds, every other control still answering.
Moved out of ui-behavior.test.mjs, which held the opposite claim.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// 62E820: in joining mode the gauge fills over 0x2710 ms, then 634EB0 closes it.
const JOIN_PROGRESS_MS = 10000;
// ifpartyjoinprogress: the msgbox2 frame the port draws, centred on screen.
const PROGRESS_SIZE = [ 365, 149 ];
// The control id the port gives the progress box's own footprint.
const PROGRESS_ID = "party-join-progress";
// The gauge texture inside the box.
const GAUGE_TEXTURE = "pt_progress.texture";
// The fixture's clock: settle the HUD, then ask to join at JOIN_AT.
const SETTLE_MS = 1600;
const STEP_MS = 100;
const JOIN_AT = 2000;
const FIRST_LOOK = 2200;

/*
================
joining

The party matching state the worker holds after an outgoing join request.
================
*/
function joining( gameplay ) {
	return {
		...gameplay,
		partyMatching: {
			auto: [],
			page: 1,
			pages: 1,
			rows: [],
			own: null,
			request: null,
			pending: "join",
			joining: { name: "Peer", since: JOIN_AT }
		}
	};
}

/*
================
gaugeShown
================
*/
function gaugeShown( f ) {
	return f.scenes.at( -1 ).quads.some( q => q.texture.endsWith( GAUGE_TEXTURE ) && q.rect[2] > 0 );
}

test("native party join progress is nonmodal: its own box for ten seconds, the HUD stays live", () => {
	// 634EB0 centres "JoinProgress" in the Party Match window and disables only
	// Party Match's own buttons; the class keeps the default mouse, message and
	// focus handlers, so nothing outside its box is captured.
	const sent = [], f = uiFixture( c => sent.push( c ) );
	try {
		for ( let t = 0; t < SETTLE_MS; t += STEP_MS ) f.ui.step( f.state, t );
		f.state.gameplay = joining( f.state.gameplay );
		let scene = defined( f.ui.step( f.state, FIRST_LOOK ) );
		const box = scene.controls.find( c => c.id === PROGRESS_ID );
		assert.deepEqual( box?.rect.slice( 2 ), PROGRESS_SIZE );
		assert.ok( scene.controls.some( c => c.id !== PROGRESS_ID && !c.disabled ) );
		assert.ok( gaugeShown( f ) );
		// A hotkey still reaches the HUD while the request is out.
		f.ui.event( { kind: "key", code: "KeyI" } );
		scene = defined( f.ui.step( f.state, FIRST_LOOK + STEP_MS ) );
		assert.ok( scene.controls.some( c => c.id === "close-window:Inventory" ) );
		assert.equal( sent.length, 0 );
		scene = defined( f.ui.step( f.state, JOIN_AT + JOIN_PROGRESS_MS ) );
		assert.ok( !scene.controls.some( c => c.id === PROGRESS_ID ) );
		assert.ok( !gaugeShown( f ) );
	} finally {
		f.dispose();
	}
});
