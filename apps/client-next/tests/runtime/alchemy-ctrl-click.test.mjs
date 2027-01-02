/*
===========================================================================

alchemy-ctrl-click.test.mjs - Ctrl+click puts a bag item into the alchemy window

Port-only, not native (owner decision 2026-10-10): with the alchemy window
open, Ctrl+click on a bag item places it as double-clicking it does.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

// A sword (TypeID 3/1/6/2): equipment, so the reinforce window takes it.
const SWORD = { slot: 13, refObjId: 3633, typeFlags: 0x132c, quantity: 1, name: "Sword" };
// An attribute stone (3/3/11/2) and the Alchemy catalyst (3/3/11/17).
const STONE = { slot: 14, refObjId: 3700, typeFlags: 0x15ec, quantity: 1, name: "Stone" };
const CATALYST = {
	slot: 15,
	refObjId: 44051,
	codename: "ITEM_EVENT_ARCHEMY_REINFORCE_RATIO_100",
	typeFlags: 0x8dec,
	quantity: 1,
	name: "Alchemy catalyst"
};

/*
================
alchemyFixture
================
*/
function alchemyFixture( t, inventory = [ SWORD ], send = () => {} ) {
	const f = uiFixture( send );
	t.after( () => f.dispose() );
	Object.assign( f.state.gameplay, { inventory, inventorySlotCount: 45, equipmentSlotCount: 13 } );
	let now = 1000, last = null;
	const step = () => {
		for ( let i = 0; i < 20; i++ ) last = f.ui.step( f.state, now += 50 ) ?? last;
		return defined( last );
	};
	step();
	f.ui.event( { kind: "activate", id: "open-window:Alchemy" } );
	step();
	return { f, step };
}

/*
================
placed
================
*/
function placed( presentation ) {
	return presentation.controls.some( c => c.id === "alchemy-slot:" + SWORD.slot );
}

test("Ctrl+click on a bag item places it in the open alchemy window, as double-click does", t => {
	const ctrl = alchemyFixture( t );
	assert.ok( !placed( ctrl.step() ), "the window started with the sword placed" );
	ctrl.f.ui.event( { kind: "activate", id: "slot:" + SWORD.slot, ctrl: true } );
	assert.ok( placed( ctrl.step() ), "Ctrl+click did not place the sword" );

	const double = alchemyFixture( t );
	double.f.ui.event( { kind: "double-activate", id: "slot:" + SWORD.slot } );
	assert.ok( placed( double.step() ), "the double-click path no longer places it" );
});

test("the classic window takes the Alchemy catalyst behind a stone and sends it with the stone", t => {
	/** @type {{ command?: { kind: string; }; }[]} */
	const sent = [];
	const { f, step } = alchemyFixture( t, [ SWORD, STONE, CATALYST ], row => sent.push( row ) );
	for ( const item of [ SWORD, STONE, CATALYST ] ) {
		f.ui.event( { kind: "double-activate", id: "slot:" + item.slot } );
		step();
	}
	const held = step().controls.find( c => c.id === "alchemy-slot:" + CATALYST.slot );
	assert.ok( held && !held.disabled, "the catalyst is not in the window" );
	f.ui.event( { kind: "activate", id: "alchemy-start" } );
	const started = () => sent.find( row => row.command?.kind === "alchemy-start" )?.command;
	assert.deepEqual( started(), { kind: "alchemy-start", mode: "attribute", slots: [ 13, 14, 15 ] } );

	// The run spent the only catalyst; the next one goes without it.
	Object.assign( f.state.gameplay, { inventory: [ SWORD, STONE ] } );
	f.state.gameplay.alchemy = {
		visible: true,
		outcome: { sequence: 1, flags: 0x10, plus: 0, previousPlus: 0, durability: 1, previousDurability: 1 }
	};
	step();
	for ( let i = 0; i < 20; i++ ) step();
	sent.length = 0;
	f.ui.event( { kind: "activate", id: "alchemy-start" } );
	assert.deepEqual( started(), { kind: "alchemy-start", mode: "attribute", slots: [ 13, 14 ] } );
});

test("the Alchemy catalyst goes in when it is dropped on a closed slot", t => {
	// The classic page with a sword and a stone: three places are left, all closed.
	for ( const target of [ "alchemy-empty:2", "alchemy-empty:3", "alchemy-empty:4" ] ) {
		const { f, step } = alchemyFixture( t, [ SWORD, STONE, CATALYST ] );
		for ( const item of [ SWORD, STONE ] ) {
			f.ui.event( { kind: "double-activate", id: "slot:" + item.slot } );
			step();
		}
		const [x, y, w, h] = defined( step().controls.find( c => c.id === target ) ).rect;
		f.ui.event( { kind: "drag", id: "slot:" + CATALYST.slot, dx: 36, dy: 0 } );
		step();
		f.ui.event( { kind: "drag-end", id: "slot:" + CATALYST.slot, x: x + w / 2, y: y + h / 2 } );
		const slots = step().controls.filter( c => c.id.startsWith( "alchemy-slot:" ) ).map( c => c.id );
		assert.deepEqual( slots, [ SWORD, STONE, CATALYST ].map( item => "alchemy-slot:" + item.slot ), target );
	}
});
