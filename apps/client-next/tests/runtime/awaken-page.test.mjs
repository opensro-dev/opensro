/*
===========================================================================

awaken-page.test.mjs - the Alchemy window's Upgrade page (#4574)

Exercise the rendered tab, places and buttons.

===========================================================================
*/
import { ANSWER, answer, bag, STONE_SLOT, SWORD_SLOT, upgrade } from "../helpers/awaken-bag.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

/*
================
page

The open Alchemy window over a session's bag.
================
*/
/** @param {import("node:test").TestContext} t @param {{ enabled?: boolean; alchemyBox?: boolean; sockets?: boolean; }} options */
function page( t, { enabled = true, alchemyBox = false, sockets = false } = {} ) {
	const session = bag( enabled );
	const commands = [], f = uiFixture( command => commands.push( command ) );
	t.after( () => f.dispose() );
	let now = 1000, last = null;
	const step = () => {
		const { inventory, inventoryPending, alchemy, awakenStones } = session.inventory.state();
		Object.assign( f.state.gameplay, {
			inventory,
			inventoryPending,
			alchemy,
			awakenStones,
			alchemyBox,
			socketAlchemy: sockets ? { pending: null } : undefined,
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
	const asked = () => commands.filter( c => JSON.stringify( c ).includes( '"alchemy-awaken"' ) );
	step();
	press( "open-window:Alchemy" );
	return { step, press, give, asked, session };
}

const has = ( controls, id ) => controls.some( c => c.id === id );
const disabled = ( controls, id ) => defined( controls.find( c => c.id === id ) ).disabled;

test("the tab is there only with the setting, and fits beside every other set", t => {
	assert.ok( !has( page( t, { enabled: false } ).step(), "alchemy-tab:upgrade" ) );
	for ( const [alchemyBox, sockets, count] of [ [ false, false, 3 ], [ true, false, 5 ], [ true, true, 6 ] ] ) {
		const controls = page( t, { alchemyBox: !!alchemyBox, sockets: !!sockets } ).step();
		const tabs = controls.filter( c => /^alchemy-(tab|mode):/.test( c.id ) ).map( c => c.rect );
		assert.equal( tabs.length, count );
		const body = defined( controls.find( c => c.id === "window-body:Alchemy" ) ).rect;
		tabs.sort( ( a, b ) => a[0] - b[0] ).forEach( ( r, i ) => {
			const right = i + 1 < tabs.length ? tabs[i + 1][0] : body[0] + body[2];
			assert.ok( r[0] + r[2] <= right, `tab ${i} overlaps` );
		} );
	}
});

test("the button needs both items, sends them once, and stops a running upgrade", t => {
	const ui = page( t );
	assert.equal( disabled( ui.press( "alchemy-tab:upgrade" ), "alchemy-upgrade-start" ), true );
	assert.ok( !has( ui.give( STONE_SLOT ), "alchemy-slot:" + STONE_SLOT ), "a stone needs an item first" );
	assert.equal( disabled( ui.give( SWORD_SLOT ), "alchemy-upgrade-start" ), true );
	const ready = ui.give( STONE_SLOT );
	assert.ok( has( ready, "alchemy-slot:" + SWORD_SLOT ) && has( ready, "alchemy-slot:" + STONE_SLOT ) );
	assert.equal( disabled( ready, "alchemy-upgrade-start" ), false );
	assert.deepEqual( ui.asked(), [] );
	ui.press( "alchemy-upgrade-start" );
	assert.equal( ui.asked().length, 1 );
	assert.ok( JSON.stringify( ui.asked()[0] ).includes( '"target":13,"stone":14' ) );

	ui.session.inventory.process( upgrade, 0 );
	const running = ui.step();
	assert.ok( !has( running, "alchemy-upgrade-start" ) );
	assert.equal( disabled( running, "alchemy-cancel" ), false );
	assert.equal( disabled( running, "alchemy-slot:" + SWORD_SLOT ), true );
	ui.session.inventory.receive( ANSWER, answer( 0, null ) );
	const after = ui.step();
	assert.ok( has( after, "alchemy-slot:" + SWORD_SLOT ), "the item survives a failure" );
	assert.ok( !has( after, "alchemy-slot:" + STONE_SLOT ) );
	assert.equal( disabled( after, "alchemy-upgrade-start" ), true );
});

test("a pressed place gives its item back, and another tab empties the page", t => {
	const ui = page( t );
	ui.press( "alchemy-tab:upgrade" );
	ui.give( SWORD_SLOT );
	ui.give( STONE_SLOT );
	const without = ui.press( "alchemy-slot:" + STONE_SLOT );
	assert.ok( has( without, "alchemy-slot:" + SWORD_SLOT ) && !has( without, "alchemy-slot:" + STONE_SLOT ) );
	const reinforce = ui.press( "alchemy-mode:reinforce" );
	assert.ok( has( reinforce, "alchemy-start" ) && !has( reinforce, "alchemy-upgrade-start" ) );
	assert.ok( !has( ui.press( "alchemy-tab:upgrade" ), "alchemy-slot:" + SWORD_SLOT ) );
});
