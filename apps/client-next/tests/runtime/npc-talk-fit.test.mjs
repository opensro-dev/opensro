/*
===========================================================================

npc-talk-fit.test.mjs - the NPC talk window on screens smaller than it

The window is about 386 by 427 pixels. On a phone it has to shrink with its
rows, its close button and its scroll bar, and the wheel and the thumb have
to work where the player sees them.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { OFF } from "../helpers/experimental-off.mjs";

const NPC = 5;
const TALK = 0x2;
const LONG_TALK_ROWS = 40;
// Fewer than the rows such a talk scrolls by.
const HIDDEN_ROWS = 20;
const SCREENS = /** @type {const} */ ([ [ 320, 568 ], [ 568, 320 ], [ 195, 422 ], [ 700, 400 ] ]);
const STEP_MS = 100;

/*
================
longTalk

A talk with more answers than the window holds, on a screen of that size.
================
*/
function longTalk( t, screen, movable = false ) {
	const [width, height] = screen;
	const f = uiFixture();
	t.after( () => f.dispose() );
	let now = 0;
	const step = () => {
		for ( let i = 0; i < 3; i++ ) f.ui.step( f.state, now += STEP_MS );
	};
	Object.assign( f.state, { width, height } );
	step();
	f.ui.event( { kind: "activate", id: "mall-notice-close" } );
	f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: movable } } );
	f.state.entities.push( { ...f.state.entities[0], gid: NPC, kind: "npc", name: "Smith" } );
	const options = Array.from( { length: LONG_TALK_ROWS }, ( _, choice ) => ({ choice, symbol: "UIIT_STT_CONFIRM" }) );
	Object.assign( f.state.gameplay, {
		target: NPC,
		targetCapabilities: TALK,
		npcConversation: {
			phase: "ready",
			gid: NPC,
			dialogueRevision: 1,
			dialogue: { prompt: "UIIT_STT_YES", options }
		}
	} );
	step();
	const controls = () => f.presented().controls.filter( c => c.id.startsWith( "npc-" ) );
	const rect = id => controls().find( c => c.id === id )?.rect ?? [ 0, 0, 0, 0 ];
	return { controls, rect, send: event => (f.ui.event( event ), step()) };
}

/*
================
firstChoice

The number of the first answer the window shows.
================
*/
const firstChoice = talk =>
	Number( talk.controls().find( c => c.id.startsWith( "npc-choice:" ) )?.id.slice( "npc-choice:".length ) );

for ( const movable of [ false, true ] ) {
	for ( const screen of SCREENS ) {
		test(`every part of the talk is on a ${screen.join( " x " )} screen, movable windows ${movable ? "on" : "off"}`, t => {
			const talk = longTalk( t, screen, movable ), parts = talk.controls();
			for ( const id of [ "npc-close", "npc-scroll-up", "npc-scroll-down", "npc-scroll-thumb" ] ) {
				assert.ok( parts.some( c => c.id === id ), id );
			}
			for ( const { id, rect: [x, y, w, h] } of parts ) {
				assert.ok(
					x >= 0 && y >= 0 && x + w <= screen[0] + 1 && y + h <= screen[1] + 1,
					id + " " + [ x, y, w, h ]
				);
			}
		});
	}
}

test("the thumb follows the finger to the last answer of a shrunk talk", t => {
	const talk = longTalk( t, [ 568, 320 ] );
	assert.equal( firstChoice( talk ), 0 );
	const thumb = talk.rect( "npc-scroll-thumb" ), down = talk.rect( "npc-scroll-down" );
	const travel = down[1] - thumb[1] - thumb[3];
	talk.send( { kind: "drag", id: "npc-scroll-thumb", dx: 0, dy: travel / 2 } );
	const middle = talk.rect( "npc-scroll-thumb" );
	// The thumb rests on whole rows.
	assert.ok(
		Math.abs( middle[1] - thumb[1] - travel / 2 ) < travel / HIDDEN_ROWS,
		`moved ${middle[1] - thumb[1]} of ${travel / 2}`
	);
	talk.send( { kind: "drag", id: "npc-scroll-thumb", dx: 0, dy: travel / 2 + 1 } );
	assert.ok( talk.controls().some( c => c.id === "npc-choice:" + (LONG_TALK_ROWS - 1) ), "the last answer" );
});

test("the wheel turns the talk over its rows and nowhere else", t => {
	const talk = longTalk( t, [ 568, 320 ] ), [x, y, w] = talk.rect( "npc-choice:0" ), frame = talk.rect( "npc-drag" );
	talk.send( { kind: "scroll", x: frame[0] - 20, y: y + 40, delta: 1 } );
	assert.equal( firstChoice( talk ), 0 );
	talk.send( { kind: "scroll", x: x + w / 2, y: y + 40, delta: 1 } );
	assert.ok( firstChoice( talk ) > 0 );
});
