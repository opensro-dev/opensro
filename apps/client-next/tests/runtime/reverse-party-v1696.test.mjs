/*
===========================================================================

reverse-party-v1696.test.mjs - the later party move window

Port-only, not native (v1.696 interface, #5118): with the option on, the
box's party row opens the later CNIFReversePortalParty window
(ui_return.2dt, loaded by 0x809760, string ref 0x809787) drawn from its
own published layout; with the option off the v1.150 posture stands and
no later file is requested. Driven through the production HUD like
reverse-return-scroll.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// An etc item (3/3) of type 3, type 4 = 3.
const REVERSE_SCROLL = 3 << 2 | 3 << 5 | 3 << 7 | 3 << 11;
// The later window's published layout, requested only while the skin is on.
const UI_RETURN_PATH = "/assets/data/res-ui-v1696/ui_return.json";
// The later window's header bar art (record 4), which the window paints
// itself: the layout runtime draws a static's text alone.
const HEADER_BAR_PATH = "/assets/images/v1696/interface/ifcommon/com_return_combar_title.texture";
// The later window's own geometry (ui_return.2dt): the move button of slot
// 16 at 635,259 44x20, of slot 17 at 635,291, and the cancel (7) at
// 455,493 76x24 - all relative to the root at 262,179.
const LATER_MOVE_PITCH = 32, LATER_MOVE_SIZE = [ 44, 20 ], LATER_CANCEL_SIZE = [ 76, 24 ];
// The v1.150 posture (party-proposal.ts reverseReturnLayout): 252 x 24
// buttons at a 31 px pitch, the cancel one row under the members.
const EARLIER_MOVE_PITCH = 31, EARLIER_BUTTON_SIZE = [ 252, 24 ];

/*
================
open

A fixture holding a reverse return scroll in bag slot 13, inventory open,
in a party with two other members; the later interface is on when asked,
and the party's leader is the given gid.
================
*/
function open( sent, later, leader ) {
	const f = uiFixture( command => sent.push( command ) );
	f.state.gameplay = /** @type {any} */ ({
		...f.state.gameplay,
		reverseReturnParty: true,
		inventorySlotCount: 58,
		equipmentSlotCount: 13,
		inventory: [ {
			slot: 13,
			refObjId: 3795,
			typeFlags: REVERSE_SCROLL,
			quantity: 2,
			name: "Reverse return scroll",
			icon: "item/etc/hp_potion_01.ddj"
		} ],
		social: {
			...(f.state.gameplay.social ?? {}),
			leader,
			members: [ { id: 42, name: "Mate" }, { id: 43, name: "Other" } ]
		}
	});
	if ( later ) {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
	}
	for ( let time = 0; time < 300; time += 100 ) f.ui.step( f.state, time );
	f.ui.event( { kind: "key", code: "KeyI" } );
	f.ui.step( f.state, 1200 );
	return f;
}

/*
================
partyWindow

Open the box from a bag use and step to its party row's window. With the
skin on the window first draws the v1.150 posture until its layout lands
and admits, so the loop waits for the later cancel's own width; the
posture never changes with the skin off.
================
*/
function partyWindow( f, later ) {
	f.ui.event( { kind: "double-activate", id: "slot:13" } );
	f.ui.step( f.state, 1300 );
	f.ui.event( { kind: "activate", id: "reverse-scroll-party" } );
	let shown = f.ui.step( f.state, 1400 );
	for ( let time = 1500; time < 9000; time += 100 ) {
		const cancel = shown?.controls.find( row => row.id === "reverse-window-close" );
		if ( cancel && (!later || cancel.rect[2] === LATER_CANCEL_SIZE[0]) ) break;
		shown = f.ui.step( f.state, time ) ?? shown;
	}
	return defined( shown );
}

/*
================
control
================
*/
function control( view, id ) {
	return defined( view.controls.find( row => row.id === id ) );
}

test("the party window lists the members either way, and a member is the answer", () => {
	for ( const enabled of [ false, true ] ) {
		const sent = [], f = open( sent, enabled, 0 );
		try {
			const shown = partyWindow( f, enabled );
			const moves = shown.controls.filter( row => row.id.startsWith( "reverse-party:" ) );
			assert.deepEqual( moves.map( row => row.id ), [ "reverse-party:42", "reverse-party:43" ] );
			assert.ok( shown.controls.some( row => row.id === "reverse-window-close" ) );
			assert.equal( sent.length, 0, "no use until a member is picked" );
			f.ui.event( { kind: "activate", id: "reverse-party:43" } );
			assert.deepEqual( sent.at( -1 ), {
				kind: "gameplay",
				command: { kind: "item-use", slot: 13, reverseChoice: 4, reversePartyGid: 43 }
			} );
			// The move buttons follow the drawn layout: 16/15 and 17/15 one
			// row apart, the cancel (7) under them - low and wide in the
			// later window, one row under the members in the posture.
			const first = defined( moves[0] ).rect,
				second = defined( moves[1] ).rect,
				cancel = control( shown, "reverse-window-close" ).rect;
			assert.deepEqual(
				[ second[0] - first[0], second[1] - first[1] ],
				enabled ? [ 0, LATER_MOVE_PITCH ] : [ 0, EARLIER_MOVE_PITCH ]
			);
			assert.deepEqual( first.slice( 2 ), enabled ? LATER_MOVE_SIZE : EARLIER_BUTTON_SIZE );
			assert.deepEqual(
				[ first[0] - cancel[0], first[1] - cancel[1], ...first.slice( 2 ) ],
				enabled ?
					[ 180, -234, ...LATER_MOVE_SIZE ] :
					[ 0, -2 * EARLIER_MOVE_PITCH, ...EARLIER_BUTTON_SIZE ]
			);
			assert.deepEqual( cancel.slice( 2 ), enabled ? LATER_CANCEL_SIZE : EARLIER_BUTTON_SIZE );
			assert.equal( f.requested.includes( UI_RETURN_PATH ), enabled );
			assert.equal( f.requested.includes( HEADER_BAR_PATH ), enabled );
		} finally {
			f.dispose();
		}
	}
});

test("the leader mark is drawn for the leader alone", () => {
	for ( const [leader, expected] of [ [ 42, true ], [ 1, false ] ] ) {
		const sent = [], f = open( sent, true, leader );
		try {
			partyWindow( f, true );
			// The window admits whole (admission.ts): by the time its controls
			// are published every path it named is resident or known absent.
			const mark = f.scenes.at( -1 ).quads.some( quad => quad.texture?.endsWith( "com_pt_leader.texture" ) );
			assert.equal( mark, expected, "leader " + leader );
			assert.equal( sent.length, 0 );
		} finally {
			f.dispose();
		}
	}
});
