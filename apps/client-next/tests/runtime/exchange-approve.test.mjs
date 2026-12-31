/*
===========================================================================

exchange-approve.test.mjs - the exchange confirm button's caption (#2276, #3829)

0xB095 [1] accepting the own lock (75B450) runs CIFExchange_SetConfirmMode
(6B21B0) with 1, which swaps the confirm button's caption to
UIIT_CTL_ACKNOWLEDGMENT ("Approve") at 6B21F6 and leaves the button
disabled until the partner locks. The approve answer 0xB34A [1] (75B4B0)
only disables it again; the caption stays.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

/*
================
exchangeFixture

The exchange open against an empty table, ready to read its controls.
================
*/
function exchangeFixture( t ) {
	const f = uiFixture();
	t.after( () => f.dispose() );
	Object.assign( f.state.gameplay, {
		inventory: [],
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		inventoryPending: false,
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
	f.ui.event( { kind: "activate", id: "open-window:Inventory" } );
	step();
	/*
	================
	confirm
	================
	*/
	const confirm = () => defined( step().controls.find( c => c.id === "exchange-confirm" ) );
	return { f, confirm };
}

test("the confirm button reads Approve from the own lock on", t => {
	const { f, confirm } = exchangeFixture( t );
	assert.equal( confirm().label, "Confirm" );
	assert.equal( confirm().disabled, false );
	f.state.gameplay.exchange.ownLocked = true;
	assert.equal( confirm().label, "Approve", "0xB095 [1] turns confirm mode on" );
	assert.equal( confirm().disabled, true, "until the partner locks" );
	f.state.gameplay.exchange.theirLocked = true;
	assert.equal( confirm().label, "Approve" );
	assert.equal( confirm().disabled, false, "both locked: Approve is pressable" );
	f.state.gameplay.exchange.approved = true;
	assert.equal( confirm().label, "Approve" );
	assert.equal( confirm().disabled, true );
});

test("a prize on either table changes the final action and still requires two locks", t => {
	const { f, confirm } = exchangeFixture( t );
	const state = f.state.gameplay.exchange;
	state.theirs = [ {
		slot: 1,
		item: {
			slot: 20,
			refObjId: 3630,
			typeFlags: 108,
			quantity: 1,
			plus: 0,
			durability: 0,
			variance: "0",
			magic: [],
			binding: "resale"
		}
	} ];
	state.ownLocked = true;
	assert.equal( confirm().label, "Bind" );
	assert.equal( confirm().disabled, true );
	state.theirLocked = true;
	assert.equal( confirm().disabled, false );
});

test("the Magic POP window offers two separate target controls only on enabled shards", t => {
	const f = uiFixture();
	t.after( () => f.dispose() );
	const pool = { tree: [], levelCap: 100 };
	Object.assign( f.state.gameplay, {
		shardHelp: [ "prize-choice" ],
		gacha: { visible: true, phase: "idle", npc: 1, pool }
	} );
	let now = 1000;
	function targets() {
		let frame;
		for ( let n = 0; n < 20; n++ ) frame = f.ui.step( f.state, now += 50 ) ?? frame;
		return defined( frame ).controls.filter( c => c.id === "gacha-china" || c.id === "gacha-europe" );
	}
	f.ui.event( { kind: "activate", id: "open-window:Magic Pang" } );
	const controls = targets();
	assert.deepEqual( controls.map( c => c.label ).sort(), [ "China", "Europe" ] );
	f.ui.event( { kind: "activate", id: "gacha-europe" } );
	assert.equal( targets().length, 2 );
	Object.assign( f.state.gameplay, { shardHelp: [] } );
	assert.equal( targets().length, 0 );
});
