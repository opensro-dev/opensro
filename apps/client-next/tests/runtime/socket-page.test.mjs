/*
===========================================================================

socket-page.test.mjs - the Alchemy window's Socket page (#3911)

Exercise the rendered tab, slots, confirmation and cancellation controls.

===========================================================================
*/
import { ANSWER, bag, insert, STONE, STONE_SLOT, WEAPON_SLOT, weaponBody } from "../helpers/socket-bag.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const { publishedSocketStones } = await import( "../../src/engine/foundation/gameplay/socket-stones.ts" );

/*
================
page

The open Alchemy window over a session's bag. Send applies what the UI asked.
================
*/
/** @param {import("node:test").TestContext} t @param {{ sockets?: readonly (readonly [number, number, number])[]; enabled?: boolean; alchemyBox?: boolean; }} options */
function page( t, { sockets = [], alchemyBox = false, enabled = true } = {} ) {
	const session = bag( sockets );
	if ( !enabled ) session.inventory.setSocketStones( publishedSocketStones( undefined ) );
	const commands = [], f = uiFixture( command => commands.push( command ) );
	t.after( () => f.dispose() );
	let now = 1000, last = null;
	const step = () => {
		const { inventory, inventoryPending, alchemy, socketAlchemy } = session.inventory.state();
		Object.assign( f.state.gameplay, {
			inventory: inventory.map( row => ({ ...row, name: row.refObjId === STONE ? "Gold Stone" : "Sword" }) ),
			inventoryPending,
			alchemy,
			socketAlchemy,
			alchemyBox,
			inventorySlotCount: 45,
			equipmentSlotCount: 13
		} );
		for ( let i = 0; i < 20; i++ ) last = f.ui.step( f.state, now += 50 ) ?? last;
		return defined( last ).controls;
	};
	const press = id => {
		f.ui.event( { kind: "activate", id } );
		return step();
	};
	const give = slot => {
		f.ui.event( { kind: "double-activate", id: "slot:" + slot } );
		return step();
	};
	const asked = () => commands.filter( c => JSON.stringify( c ).includes( "alchemy-socket" ) );
	step();
	press( "open-window:Alchemy" );
	return { f, step, press, give, asked, session };
}

const has = ( controls, id ) => controls.some( c => c.id === id );

test("the tab is there only with the setting, beside either set of tabs, and inside the window", t => {
	assert.ok( !has( page( t, { enabled: false } ).step(), "alchemy-tab:socket" ) );
	for ( const alchemyBox of [ false, true ] ) {
		const controls = page( t, { alchemyBox } ).step();
		const tabs = controls.filter( c => /^alchemy-(tab|mode):/.test( c.id ) ).map( c => c.rect );
		assert.equal( tabs.length, alchemyBox ? 5 : 3 );
		const body = defined( controls.find( c => c.id === "window-body:Alchemy" ) ).rect;
		tabs.sort( ( a, b ) => a[0] - b[0] ).forEach( ( r, i ) => {
			const right = i + 1 < tabs.length ? tabs[i + 1][0] : body[0] + body[2];
			assert.ok( r[0] + r[2] <= right, `tab ${i} overlaps` );
		} );
	}
});

test("a stone goes into the chosen socket only after the question", t => {
	const ui = page( t, { sockets: [ [ 0, STONE, 1 ], [ 1, 0, 0 ] ] } );
	ui.press( "alchemy-tab:socket" );
	assert.ok( !has( ui.give( STONE_SLOT ), "alchemy-socket-yes" ), "a stone needs an item first" );
	let controls = ui.give( WEAPON_SLOT );
	assert.ok( has( controls, "alchemy-slot:" + WEAPON_SLOT ) );
	assert.equal( controls.find( c => c.id === "alchemy-socket:1" )?.selected, true );
	assert.ok( has( ui.give( STONE_SLOT ), "alchemy-socket-yes" ) );
	assert.ok( !has( ui.press( "alchemy-socket-no" ), "alchemy-socket-yes" ) );
	assert.deepEqual( ui.asked(), [] );
	ui.give( STONE_SLOT );
	ui.press( "alchemy-socket-yes" );
	assert.equal( ui.asked().length, 1 );
	assert.ok( JSON.stringify( ui.asked()[0] ).includes( '"stone":14' ) );

	ui.session.inventory.process( insert, 0 );
	controls = ui.step();
	assert.ok( has( controls, "alchemy-cancel" ), "the running insertion has a stop button" );
	assert.equal( controls.find( c => c.id === "alchemy-socket-make" )?.disabled, true );
	ui.session.inventory.receive(
		ANSWER,
		Uint8Array.of( 1, 2, WEAPON_SLOT, ...weaponBody( [ [ 0, STONE, 1 ], [ 1, STONE, 2 ] ] ) )
	);
	assert.equal( ui.step().find( c => c.id === "alchemy-socket:1" )?.label, "Gold Stone Lv.2" );
});

test("a full item asks nothing, and a removal is asked about first", t => {
	const ui = page( t, { sockets: [ [ 0, STONE, 1 ] ] } );
	ui.press( "alchemy-tab:socket" );
	ui.give( WEAPON_SLOT );
	assert.ok( !has( ui.give( STONE_SLOT ), "alchemy-socket-yes" ) );
	assert.ok( !has( ui.press( "alchemy-socket-remove" ), "alchemy-socket-yes" ), "the chosen place is not made" );
	ui.press( "alchemy-socket:0" );
	assert.ok( has( ui.press( "alchemy-socket-remove" ), "alchemy-socket-yes" ) );
	assert.deepEqual( ui.asked(), [] );
	ui.press( "alchemy-socket-yes" );
	assert.ok( JSON.stringify( ui.asked()[0] ).includes( "remove" ) );
	ui.press( "alchemy-socket:2" );
	ui.press( "alchemy-socket-make" );
	assert.ok( JSON.stringify( ui.asked()[1] ).includes( "make" ) );
});

test("the other tabs keep their own page", t => {
	const ui = page( t );
	ui.press( "alchemy-tab:socket" );
	ui.give( WEAPON_SLOT );
	const controls = ui.press( "alchemy-mode:reinforce" );
	assert.ok( !has( controls, "alchemy-socket-make" ) );
	assert.ok( has( controls, "alchemy-start" ) );
	assert.ok( !has( controls, "alchemy-slot:" + WEAPON_SLOT ) );
});
