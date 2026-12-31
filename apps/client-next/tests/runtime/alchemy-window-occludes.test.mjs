/*
===========================================================================

alchemy-window-occludes.test.mjs - the Alchemy window takes the pointer
over its whole footprint

#6206: with the Alchemy window over the inventory, hovering and clicking
the window's empty parchment reached the bag and equipment slots behind it
(their tooltips showed, an item was picked up). A native CGWnd takes the
pointer anywhere inside its rect, so no control drawn before the window
may win a hit test inside it.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
import { topmostControlAt } from "../../src/engine/foundation/ui/hit-test.ts";
import { panelCloseId } from "../../src/engine/foundation/ui/panels.ts";

// A sword in the bag, so the inventory draws a filled slot.
const SWORD = { slot: 13, refObjId: 3633, typeFlags: 0x132c, quantity: 1, name: "Sword" };
const BODY_ID = "window-body:Alchemy";
// The grid the footprint is probed on, in UI units.
const PROBE_STEP = 6;

/*
================
alchemyOwned

A control the Alchemy window draws: its body, drag bar, close button and
its own slots, tabs and buttons.
================
*/
function alchemyOwned( id ) {
	return id === BODY_ID || id === "window-drag:Alchemy" || id.startsWith( "alchemy" ) ||
		id === panelCloseId( "Alchemy" );
}

/*
================
inside
================
*/
function inside( r, x, y ) {
	return x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3];
}

/*
================
boundsOf
================
*/
function boundsOf( rects ) {
	const x0 = Math.min( ...rects.map( r => r[0] ) ), y0 = Math.min( ...rects.map( r => r[1] ) );
	const x1 = Math.max( ...rects.map( r => r[0] + r[2] ) ), y1 = Math.max( ...rects.map( r => r[1] + r[3] ) );
	return [ x0, y0, x1 - x0, y1 - y0 ];
}

/*
================
stepUi
================
*/
function stepUi( f ) {
	let now = 1000, last = null;
	return () => {
		for ( let i = 0; i < 20; i++ ) last = f.ui.step( f.state, now += 50 ) ?? last;
		return defined( last );
	};
}

test("no control behind the Alchemy window wins a hit test inside it", t => {
	const f = uiFixture( () => {} );
	t.after( () => f.dispose() );
	Object.assign( f.state.gameplay, { inventory: [ SWORD ], inventorySlotCount: 45, equipmentSlotCount: 13 } );
	const step = stepUi( f );
	step();
	f.ui.event( { kind: "activate", id: "open-window:Alchemy" } );
	let shown = step();
	const inventory = shown.controls.find( c => c.id === "slot:" + SWORD.slot );
	const drag = shown.controls.find( c => c.id === "window-drag:Alchemy" );
	assert.ok( inventory && drag, "the inventory and the Alchemy window are both open" );
	// Lay the window over the bag slot, as the reporter had it.
	f.ui.event( {
		kind: "drag",
		id: "window-drag:Alchemy",
		dx: inventory.rect[0] - drag.rect[0],
		dy: inventory.rect[1] - drag.rect[1] - 200
	} );
	shown = step();

	const controls = shown.controls, own = controls.filter( c => alchemyOwned( c.id ) );
	const footprint = boundsOf( own.map( c => c.rect ) );
	let overlapped = 0;
	for ( let x = footprint[0]; x < footprint[0] + footprint[2]; x += PROBE_STEP ) {
		for ( let y = footprint[1]; y < footprint[1] + footprint[3]; y += PROBE_STEP ) {
			const hit = topmostControlAt( controls, x, y );
			if ( hit && !alchemyOwned( hit.id ) ) {
				assert.fail( `(${x}, ${y}) inside the Alchemy window reached ${hit.id} behind it` );
			}
			if ( controls.some( c => c.id.startsWith( "slot:" ) && inside( c.rect, x, y ) ) ) overlapped++;
		}
	}
	assert.ok( overlapped > 0, "the window was laid over at least one bag slot" );
});
