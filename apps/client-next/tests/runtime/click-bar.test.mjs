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

const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const {
	bindClickBar,
	CLICK_BAR_FIRST_SLOT,
	CLICK_BAR_SLOT_END,
	clickBarRecord,
	clickBarRows,
	defaultClickBar,
	resolveClickBarRow,
	withClickBar
} = await import( "../../src/engine/foundation/ui/click-bar.ts" );

const BAG_KIND = 0x46;
const EQUIPMENT_SLOTS = 13;
const FIRST = "hotbar:" + CLICK_BAR_FIRST_SLOT;
const NARROW_WINDOWS = [ [ 800, 400 ], [ 800, 600 ], [ 960, 540 ], [ 1024, 400 ], [ 1024, 768 ] ];
const LAST = "hotbar:" + (CLICK_BAR_SLOT_END - 1);
const FIRST_DRAW = 1000;
const PARTY_WINDOWS = [ [ 854, 393 ], [ 640, 360 ], [ 667, 375 ], [ 393, 854 ] ];
const OTHER_MEMBERS = 7;
const FIRST_MEMBER = 11;
const FIRST_ENTITY = 100;
const LEADER_STATUS = 0x87, MEMBER_STATUS = 0x85;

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

/*
================
checkNarrowWindow

The full bar must clear both message histories and the later skin's second row.
================
*/
function checkNarrowWindow( width, height, later ) {
	const w = world();
	try {
		w.f.state.width = width;
		w.f.state.height = height;
		/** @type {any} */ (w.f.state.gameplay).notices = [ { key: "", sequence: 1, text: "Newest line" } ];
		if ( later ) {
			w.f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		}
		const controls = w.settle( FIRST_DRAW )?.controls;
		assert.ok( controls );
		const chat = controls.find( c => c.id === "chat-tab:0" );
		const status = controls.find( c => c.id === "status-panel" );
		const handle = controls.find( c => c.id === "click-bar-drag" );
		const last = controls.find( c => c.id === LAST );
		const self = controls.find( c => c.id === "self-target" );
		assert.ok( chat && status && handle && last && self );
		assert.ok( handle.rect[1] >= self.rect[1] + self.rect[3] );
		const bottom = Math.max( handle.rect[1] + handle.rect[3], last.rect[1] + last.rect[3] );
		assert.ok( bottom <= chat.rect[1] && bottom <= status.rect[1] );
		const second = controls.find( c => c.id === "ext2-drag" );
		if ( later ) assert.ok( second );
		if ( second ) {
			assert.ok(
				second.rect[0] >= last.rect[0] + last.rect[2] ||
					second.rect[1] + second.rect[3] <= handle.rect[1] || second.rect[1] >= bottom
			);
		}
		assert.equal( w.saves.length, 0 );
	} finally {
		w.f.dispose();
	}
}

for ( const [width, height] of NARROW_WINDOWS ) {
	for ( const later of [ false, true ] ) {
		test(`Click bar clears messages at ${width}x${height}, v1696=${later}`, () =>
			checkNarrowWindow( width, height, later ));
	}
}

/*
================
checkPartyDock

The board wraps and scales before the bar draws. Check every shortcut
against the actual targets on both skins, including the second bar.
================
*/
function checkPartyDock( width, height, later ) {
	const { f, settle, saves } = world();
	try {
		const self = f.state.entities[0];
		const others = Array.from( { length: OTHER_MEMBERS }, ( _, i ) => ({
			id: FIRST_MEMBER + i,
			name: "Member" + i,
			status: MEMBER_STATUS
		}) );
		f.state.entities.push( ...others.map( ( m, i ) => ({ ...self, name: m.name, gid: FIRST_ENTITY + i }) ) );
		/** @type {any} */ (f.state.gameplay).social = {
			...emptySocial( self.name ),
			self: self.gid,
			leader: FIRST_MEMBER,
			members: [ { id: self.gid, name: self.name, status: LEADER_STATUS }, ...others ]
		};
		f.state.width = width;
		f.state.height = height;
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: later } }) );
		const controls = settle( FIRST_DRAW )?.controls;
		assert.ok( controls );
		const party = controls.filter( c => c.id.startsWith( "party-target:" ) );
		assert.equal( party.length, OTHER_MEMBERS );
		const otherBars = controls.filter( c =>
			c.id.startsWith( "hotbar:" ) && Number( c.id.split( ":" )[1] ) < CLICK_BAR_FIRST_SLOT
		);
		const reserved = [ ...party, ...otherBars ];
		for ( let slot = CLICK_BAR_FIRST_SLOT; slot < CLICK_BAR_SLOT_END; slot++ ) {
			const cell = controls.find( c => c.id === "hotbar:" + slot );
			assert.ok( cell );
			const [x, y, w, h] = cell.rect;
			assert.ok( x >= 0 && y >= 0 && x + w <= width && y + h <= height );
			assert.ok(
				reserved.every( ( { rect: [a, b, u, v] } ) => x + w <= a || y + h <= b || x >= a + u || y >= b + v ),
				cell.id + " covers another target"
			);
		}
		assert.equal( saves.length, 0 );
	} finally {
		f.dispose();
	}
}

for ( const [width, height] of PARTY_WINDOWS ) {
	for ( const later of [ false, true ] ) {
		test(`Click bar clears party at ${width}x${height}, v1696=${later}`, () =>
			checkPartyDock( width, height, later ));
	}
}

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
