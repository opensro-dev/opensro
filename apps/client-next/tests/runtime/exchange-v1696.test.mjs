/*
===========================================================================

exchange-v1696.test.mjs - the later exchange window's layout

Port-only, not native (v1.696 interface, #5118): with the option on the
exchange draws the later window - the v1.696 ginterface GDR_EXCHANGE root
(365x500) with the later resinfo page (resinfo\ifexchange.txt), whose
confirm and cancel sit at 96,450 and 193,450; with the option off the
v1.150 page stands and no later file is requested. Driven through the
production HUD like exchange-approve.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// The later page's published layout, requested only while the skin is on.
const IFEXCHANGE_PATH = "/assets/cif/layouts-v1696/ifexchange.json";
// The confirm and cancel buttons' own size in both pages (com_button).
const BUTTON_SIZE = [ 76, 24 ];
// How far the confirm stands left of the cancel: the later page moves the
// pair wide apart (96 against 193), the v1.150 page keeps them 80 apart.
const LATER_OFFSET = -97, EARLIER_OFFSET = -80;

/*
================
exchangeFixture

The exchange open against an empty table, the later interface on when
asked, stepping until the page's own confirm-to-cancel offset shows.
`closedRequested` says whether the later page was asked for during the
world frames before the exchange opened.
================
*/
function exchangeFixture( t, later ) {
	const f = uiFixture();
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
