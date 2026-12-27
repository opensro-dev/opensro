/*
===========================================================================

click-bar.test.mjs - the Click bar, ten more shortcuts for the mouse

The record and its moved items (foundation/ui/click-bar.ts), then the bar in
the interface with its Experimental row off and on.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const {
	bindClickBar,
	CLICK_BAR_FIRST_SLOT,
	clickBarRecord,
	clickBarRows,
	defaultClickBar,
	resolveClickBarRow,
	withClickBar
} = await import( "../../src/engine/foundation/ui/click-bar.ts" );

const BAG_KIND = 0x46;
const EQUIPMENT_SLOTS = 13;
const FIRST = "hotbar:" + CLICK_BAR_FIRST_SLOT;
const NARROW_DESKTOP = 800;
const FIRST_DRAW = 1000;

/*
================
bag

A gameplay state holding the given items by bag slot.
================
*/
function bag( ...items ) {
	return /** @type {any} */ ({
		inventory: items.map( ( [slot, refObjId] ) => ({ slot: slot + EQUIPMENT_SLOTS, refObjId, icon: "a.ddj" }) )
	});
}

/*
================
world
================
*/
/** @param {boolean} [on] */
function world( on ) {
	const commands = [], saves = [];
	const f = uiFixture(
		command => commands.push( command ),
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		/** @type {any} */ ({
			quickbar: {
				loadClickBar: () => null,
				saveClickBar: ( options, scope, rows ) => saves.push( { options, scope, rows } ),
				loadQuickbarKeys: () => null,
				saveQuickbarKeys: () => {},
				claimQuickbarKeys: () => {}
			}
		})
	);
	/** @type {any} */ (f.state.gameplay).quickSlots = [ { slot: 1, kind: 0x4a, payload: 4001 } ];
	if ( on !== undefined ) {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { clickBar: on } }) );
	}
	const settle = now => {
		let scene = null;
		for ( let i = 0; i < 60; i++ ) scene = f.ui.step( f.state, now + i * 50 ) ?? scene;
		return scene;
	};
	const drop = ( id, target ) => {
		const [x, y, w, h] = target.rect;
		f.ui.event( /** @type {any} */ ({ kind: "drag-end", id, x: x + w / 2, y: y + h / 2, dx: 0, dy: 0 }) );
	};
	return { f, commands, saves, settle, drop };
}

test("an item shortcut follows its item through the bag and waits when it is gone", () => {
	const rows = bindClickBar( [], { slot: CLICK_BAR_FIRST_SLOT, kind: BAG_KIND, payload: 0 }, bag( [ 0, 7 ] ) );
	assert.equal( rows[0].refObjId, 7 );
	assert.equal( resolveClickBarRow( rows[0], bag( [ 0, 9 ], [ 5, 7 ] ) )?.payload, 5 );
	assert.equal( resolveClickBarRow( rows[0], bag( [ 0, 9 ] ) ), null );
});

test("saving one character's bar leaves another's alone", () => {
	const row = { slot: CLICK_BAR_FIRST_SLOT, kind: 0x4a, payload: 4001 }, { options } = defaultClickBar();
	const one = withClickBar( defaultClickBar(), options, "a", [ row ] );
	const both = clickBarRecord( JSON.parse( JSON.stringify( withClickBar( one, options, "b", [] ) ) ) );
	assert.deepEqual( clickBarRows( both, "a" ), [ row ] );
	assert.deepEqual( clickBarRows( both, "b" ), [] );
	assert.throws( () => clickBarRecord( { ...both, version: 9 } ) );
});

test("a fresh desktop shows the Click bar clear of chat without saving shortcuts", t => {
	const w = world();
	t.after( () => w.f.dispose() );
	w.f.state.width = NARROW_DESKTOP;
	const controls = w.settle( FIRST_DRAW )?.controls;
	assert.ok( controls );
	assert.ok( controls.some( c => c.id === FIRST ) );
	const chat = controls.find( c => c.id === "chat-text" );
	const handle = controls.find( c => c.id === "click-bar-drag" );
	assert.ok( chat && handle );
	assert.ok( handle.rect[0] >= chat.rect[0] + chat.rect[2] );
	assert.equal( w.saves.length, 0 );
});

test("off, there is no Click bar and nothing is stored", () => {
	const w = world( false );
	try {
		const scene = w.settle( 1000 );
		assert.ok( scene?.controls.some( c => c.id === "hotbar:1" ) );
		assert.equal( scene?.controls.some( c => c.id === FIRST || c.id.startsWith( "click-bar-" ) ), false );
		assert.equal( w.saves.length, 0 );
	} finally {
		w.f.ui.dispose();
	}
});

test("on, a dropped shortcut is kept in the browser and a click uses it", () => {
	const w = world( true );
	try {
		let scene = w.settle( 1000 );
		const cell = scene?.controls.find( c => c.id === FIRST );
		assert.ok( cell );
		w.commands.length = 0;
		w.drop( "hotbar:1", cell );
		assert.deepEqual( w.saves.at( -1 ).rows.map( row => [ row.slot, row.payload ] ), [ [
			CLICK_BAR_FIRST_SLOT,
			4001
		] ] );
		// The server never hears of a slot it does not have.
		assert.equal(
			w.commands.some( c => c.kind === "gameplay" && c.command.slot >= CLICK_BAR_FIRST_SLOT ),
			false
		);
		scene = w.settle( 5000 );
		w.commands.length = 0;
		w.f.ui.event( { kind: "activate", id: FIRST } );
		assert.ok( w.commands.some( c => c.kind === "gameplay" && c.command.id === 4001 ) );
	} finally {
		w.f.ui.dispose();
	}
});

test("on, the bar moves, folds and locks", () => {
	const w = world( true );
	try {
		let scene = w.settle( 1000 );
		w.f.ui.event( /** @type {any} */ ({ kind: "drag", id: "click-bar-drag", x: 0, y: 0, dx: 25, dy: -30 }) );
		assert.equal( w.saves.length, 0 );
		w.f.ui.event( /** @type {any} */ ({ kind: "drag-end", id: "click-bar-drag", x: 0, y: 0, dx: 0, dy: 0 }) );
		assert.equal( w.saves.at( -1 ).options.position.length, 2 );
		w.f.ui.event( { kind: "activate", id: "click-bar-options" } );
		scene = w.settle( 5000 );
		assert.ok( scene?.controls.some( c => c.id === "click-bar-slot-lock" ) );
		w.f.ui.event( { kind: "activate", id: "click-bar-slot-lock" } );
		w.f.ui.event( { kind: "activate", id: "click-bar-options-ok" } );
		assert.equal( w.saves.at( -1 ).options.slotLock, true );
		scene = w.settle( 9000 );
		const count = w.saves.length;
		w.drop( "hotbar:1", scene?.controls.find( c => c.id === FIRST ) );
		assert.equal( w.saves.length, count );
		w.f.ui.event( { kind: "activate", id: "click-bar-open" } );
		scene = w.settle( 13000 );
		assert.equal( scene?.controls.some( c => c.id === FIRST ), false );
	} finally {
		w.f.ui.dispose();
	}
});
