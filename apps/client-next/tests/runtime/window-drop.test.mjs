/*
===========================================================================

window-drop.test.mjs - a bag item dropped anywhere on the window that takes it

The original's equipment and alchemy windows hear a drop themselves and find
the place from the item alone (client 594980, 62B6D0). The port asked for the
exact slot for an avatar piece, and for one of the alchemy window's controls.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { ALCHEMY_BODY } = await import( "../../src/engine/foundation/ui/bench-slots.ts" );

const DRESS = { slot: 13, refObjId: 1, typeFlags: 0x16ac, quantity: 1, name: "Dress" };
const SWORD = { slot: 14, refObjId: 3633, typeFlags: 0x132c, quantity: 1, name: "Sword" };
const SETTLE_STEPS = 20;
const STEP_MS = 50;
// Inside the alchemy window, left of its page's slots.
const BARE_PART = [ 12, 300 ];

/*
================
bagFixture

A HUD with both items in the bag and one window open beside it.
================
*/
/** @param {import("node:test").TestContext} t @param {string} panel */
function bagFixture( t, panel ) {
	/** @type {any[]} */
	const sent = [];
	const f = uiFixture( command => sent.push( command ) );
	t.after( () => f.dispose() );
	Object.assign( f.state.gameplay, {
		inventory: [ DRESS, SWORD ],
		avatarInventory: [],
		inventorySlotCount: 45,
		equipmentSlotCount: 13
	} );
	let now = 1000;
	const step = () => {
		let last = null;
		for ( let i = 0; i < SETTLE_STEPS; i++ ) last = f.ui.step( f.state, now += STEP_MS ) ?? last;
		return last;
	};
	step();
	f.ui.event( { kind: "activate", id: "open-window:" + panel } );
	let shown = defined( step() );
	const rectOf = ( /** @type {string} */ id ) => defined( shown.controls.find( c => c.id === id ), id ).rect;
	return {
		rectOf,
		has: ( /** @type {string} */ id ) => shown.controls.some( c => c.id === id ),
		moves: () => sent.filter( row => row.kind === "gameplay" ).map( row => row.command ),
		/** @param {number} slot @param {number} x @param {number} y */
		drop( slot, x, y ) {
			const id = "slot:" + slot;
			f.ui.event( { kind: "drag", id, dx: 36, dy: 0 } );
			f.ui.event( { kind: "drag-end", id, x, y } );
			shown = step() ?? shown;
		},
		/** @param {string} id */
		press( id ) {
			f.ui.event( { kind: "activate", id } );
			shown = step() ?? shown;
		}
	};
}

/*
================
middle
================
*/
/** @param {readonly number[]} r */
function middle( r ) {
	return /** @type {const} */ ([ r[0] + r[2] / 2, r[1] + r[3] / 2 ]);
}

test("an avatar piece goes on from the doll and from an equipment slot", t => {
	const ui = bagFixture( t, "Inventory" );
	for ( const id of [ "equipment-drop-zone", "slot:6" ] ) ui.drop( DRESS.slot, ...middle( ui.rectOf( id ) ) );
	const wears = { kind: "avatar-move", equip: true, source: DRESS.slot, destination: 0 };
	assert.deepEqual( ui.moves(), [ wears, wears ] );
});

test("a weapon dropped on an avatar slot goes to the weapon's", t => {
	const ui = bagFixture( t, "Inventory" );
	ui.press( "equipment-view" );
	ui.drop( SWORD.slot, ...middle( ui.rectOf( "avatar:1" ) ) );
	assert.deepEqual( ui.moves(), [ { kind: "inventory-move", source: SWORD.slot, destination: 6, quantity: 1 } ] );
});

test("an item dropped on a bare part of the alchemy window is placed", t => {
	const ui = bagFixture( t, "Alchemy" ), [x, y] = ui.rectOf( ALCHEMY_BODY );
	assert.ok( !ui.has( "alchemy-slot:" + SWORD.slot ) );
	ui.drop( SWORD.slot, x + BARE_PART[0], y + BARE_PART[1] );
	assert.ok( ui.has( "alchemy-slot:" + SWORD.slot ) );
});
