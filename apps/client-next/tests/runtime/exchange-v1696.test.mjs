/*
===========================================================================

exchange-v1696.test.mjs - the later exchange window's layout

Port-only, not native (v1.696 interface, #5118): with the option on the
exchange draws the later window - the v1.696 ginterface GDR_EXCHANGE root
(365x500) with the later resinfo page (resinfo\ifexchange.txt), whose
confirm and cancel sit at 96,450 and 193,450; with the option off the
v1.150 page stands and no later file is requested. Under the later page
each subframe names its side, the visual boxes show both head shots and
the text box lists the trade's notes. Driven through the production HUD
like exchange-approve.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture, readServedBytes } from "../helpers/ui-fixture.mjs";

// The later page's published layout, requested only while the skin is on.
const IFEXCHANGE_PATH = "/assets/cif/layouts-v1696/ifexchange.json";
// The confirm and cancel buttons' own size in both pages (com_button).
const BUTTON_SIZE = [ 76, 24 ];
// How far the confirm stands left of the cancel: the later page moves the
// pair wide apart (96 against 193), the v1.150 page keeps them 80 apart.
const LATER_OFFSET = -97, EARLIER_OFFSET = -80;
// The later English table, and the code-referenced keys the v1.696 import
// adds to it (import_v1696_resinfo.py EXTRA_TEXT_KEYS) with their text.
const V1696_TEXT_PATH = "/assets/data/v1696-text/textuisystem.json";
const EXCHANGE_TEXT = {
	UIIT_STT_SOMEONESITEM_GUILD: "[%s - %s]'s item",
	UIIT_STT_WITH_OUT_GUILD: "Did not join any guild",
	UIIT_MSG_EXCHANGE_START: "You started to exchange with [%s].",
	UIIT_MSG_EXCHANGE_DECEPTION_COMPARE: "Opponent user is not listed in your Guild/Union/Friend",
	UIIT_MSG_EXCHANGE_DECEPTION_REAFFIRM: "Please check opponet user's ID, Gold, and detail information about equipment"
};

/*
================
exchangeFixture

The exchange open against an empty table, the later interface on when
asked, stepping until the page's own confirm-to-cancel offset shows.
`setup` adjusts the world before anything steps.
`closedRequested` says whether the later page was asked for during the
world frames before the exchange opened.
================
*/
function exchangeFixture( t, later, published = {}, setup = /** @type {(f: any) => void} */ (() => {}) ) {
	const none = () => {};
	const f = uiFixture( none, () => false, none, none, none, none, none, {}, published );
	setup( f );
	t.after( () => f.dispose() );
	if ( later ) {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
	}
	Object.assign( f.state.gameplay, {
		inventory: [],
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		inventoryPending: false
	} );
	let now = 1000, last = null;
	/*
	================
	step
	================
	*/
	const step = () => {
		for ( let i = 0; i < 20; i++ ) last = f.ui.step( f.state, now += 50 ) ?? last;
		return defined( last );
	};
	step();
	const closedRequested = f.requested.includes( IFEXCHANGE_PATH );
	Object.assign( f.state.gameplay, {
		exchange: {
			open: true,
			partner: 2,
			own: [],
			theirs: [],
			ownGold: 0,
			theirGold: 0,
			ownLocked: false,
			theirLocked: false,
			approved: false,
			requesting: false
		}
	} );
	step();
	f.ui.event( { kind: "activate", id: "open-window:Inventory" } );
	step();
	/*
	================
	awaitOffset

	The later page loads while the window stands: wait for the pair's own
	offset, which never changes with the skin off.
	================
	*/
	const awaitOffset = expected => {
		let shown = step();
		for ( let i = 0; i < 20; i++ ) {
			const confirm = shown.controls.find( row => row.id === "exchange-confirm" );
			const cancel = shown.controls.find( row => row.id === "exchange-cancel" );
			if ( confirm && cancel && confirm.rect[0] - cancel.rect[0] === expected ) break;
			shown = step();
		}
		return shown;
	};
	return { f, step, awaitOffset, closedRequested };
}

test("the exchange buttons and slots follow the page the skin picked", t => {
	for ( const enabled of [ false, true ] ) {
		const { f, awaitOffset, closedRequested } = exchangeFixture( t, enabled );
		assert.equal( closedRequested, false, "no later page while no exchange is open" );
		const shown = awaitOffset( enabled ? LATER_OFFSET : EARLIER_OFFSET );
		const confirm = defined( shown.controls.find( row => row.id === "exchange-confirm" ) );
		const cancel = defined( shown.controls.find( row => row.id === "exchange-cancel" ) );
		const gold = defined( shown.controls.find( row => row.id === "exchange-gold-set" ) );
		const mine = defined( shown.controls.find( row => row.id === "exchange-my:0" ) );
		assert.deepEqual(
			[ confirm.rect[0] - cancel.rect[0], confirm.rect[1] - cancel.rect[1] ],
			enabled ? [ LATER_OFFSET, 0 ] : [ EARLIER_OFFSET, 0 ]
		);
		assert.deepEqual( confirm.rect.slice( 2 ), BUTTON_SIZE );
		// The money button (record 15, 40,296) and the first own slot (record
		// 200, 21,215) keep their authored places in both pages; the later
		// confirm (96,450) stands 154 under the money button.
		assert.deepEqual( [ mine.rect[0] - gold.rect[0], mine.rect[1] - gold.rect[1] ], [ -19, -81 ] );
		if ( enabled ) assert.equal( confirm.rect[1] - gold.rect[1], 154 );
		assert.equal( f.requested.includes( IFEXCHANGE_PATH ), enabled );
	}
});

/*
================
laterTextTable

The published later table with the exchange keys, served in its place.
================
*/
function laterTextTable() {
	const table = JSON.parse( new TextDecoder().decode( readServedBytes( V1696_TEXT_PATH ) ) );
	return { [V1696_TEXT_PATH]: new TextEncoder().encode( JSON.stringify( { ...table, ...EXCHANGE_TEXT } ) ) };
}

/*
================
withPartner

Dora, the partner gid 2, stands in the world; a friend when asked.
================
*/
function withPartner( friend ) {
	return f => {
		f.state.entities.push( {
			gid: 2,
			regionId: 1,
			x: 0,
			y: 0,
			z: 0,
			heading: 0,
			kind: "player",
			name: "Dora",
			mountedOn: 0
		} );
		if ( !friend ) return;
		f.state.gameplay.friends = {
			rows: [ { jid: 7, name: "Dora", modelRefId: 1907, online: true } ],
			prompt: null,
			pending: false,
			conclusion: null
		};
	};
}

test("the later page names both sides, shows both head shots and logs the trade", t => {
	const { f, step, awaitOffset } = exchangeFixture( t, true, laterTextTable(), withPartner( false ) );
	awaitOffset( LATER_OFFSET );
	// 0xa499b0: "[guild - name]'s item" on each subframe, no guild spelled out.
	assert.ok( f.hasText( "[Did not join any guild - Dora]'s item" ), "partner caption" );
	assert.ok( f.hasText( "[Did not join any guild - Player]'s item" ), "own caption" );
	// 0xa484e0: the partner's head shot over 150, the own over 250.
	// The player gauge draws its own; count those inside the window.
	const frame = defined( f.presented()?.controls.find( c => c.id === "window-drag:Exchange" ) ).rect;
	const inside = q => q.rect[0] >= frame[0] && q.rect[0] + q.rect[2] <= frame[0] + frame[2];
	const portraits = defined( f.scenes.at( -1 ) ).quads.filter( q => q.portraitGid && inside( q ) );
	assert.deepEqual( portraits.map( q => q.portraitGid ).sort(), [ 1, 2 ] );
	// 0xa49310: START, then COMPARE for a partner outside friends, guild and union.
	assert.ok( f.hasText( "You started to exchange with [Dora]." ), "start note" );
	assert.ok( f.hasText( "Opponent user is not listed in your Guild/Union/Friend" ), "distrust note" );
	assert.ok( !f.hasText( "Please check" ), "no reaffirm before the lock" );
	// 0xa47db0: locking before the partner adds REAFFIRM, wrapped to the box.
	f.ui.event( { kind: "activate", id: "exchange-confirm" } );
	step();
	assert.ok( f.hasText( "Please check" ), "reaffirm note" );
});

test("a friend as partner opens with START alone", t => {
	const { f, awaitOffset } = exchangeFixture( t, true, laterTextTable(), withPartner( true ) );
	awaitOffset( LATER_OFFSET );
	assert.ok( f.hasText( "You started to exchange with [Dora]." ), "start note" );
	assert.ok( !f.hasText( "Opponent user is not listed in your Guild/Union/Friend" ), "no distrust note" );
});
