/*
===========================================================================

quickbar-keys.test.mjs - the player's own skill bar keys

The rules of foundation/ui/quickbar-keys.ts, then the whole interface with
the Experimental row off (v1.150's keys) and on.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const keysModule = await import( "../../src/engine/foundation/ui/quickbar-keys.ts" );
const { inputOptions } = await import( "../../src/engine/foundation/ui/input-options.ts" );
const {
	ALT_MODIFIER,
	assignQuickbarKey,
	CLICK_ACTION,
	defaultQuickbarKeys,
	EXTENDED_ACTION,
	NEXT_PAGE_ACTION,
	NO_MODIFIER,
	quickbarAction,
	quickbarKeyAllowed,
	quickbarKeyLabel,
	quickbarKeys,
	quickbarKeysRecord,
	SHIFT_MODIFIER,
	SLOT_ACTION,
	SPACE_MODIFIER,
	yieldQuickbarKeys
} = keysModule;

const VK_Q = 81;
const VK_F1 = 0x70;
const NO_NATIVE_KEYS = [];
// Action shortcuts the fixture can always run, one for each bar.
const ROWS = [
	{ slot: 1, kind: 0x4a, payload: 4001 },
	{ slot: 2, kind: 0x4a, payload: 4002 },
	{ slot: 11, kind: 0x4a, payload: 4003 },
	{ slot: 41, kind: 0x4a, payload: 4004 }
];

/*
================
world

The interface in the world with quickbarKeys on or off.
================
*/
function world( on, /** @type {unknown} */ stored = null ) {
	const commands = [], saved = [], claims = [];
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
				saveClickBar: () => {},
				loadQuickbarKeys: () => stored,
				saveQuickbarKeys: record => saved.push( record ),
				claimQuickbarKeys: ( keys, capture ) => claims.push( { keys, capture } )
			}
		})
	);
	/** @type {any} */ (f.state.gameplay).quickSlots = ROWS;
	f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { quickbarKeys: on } }) );
	const settle = now => {
		let scene = null;
		for ( let i = 0; i < 60; i++ ) scene = f.ui.step( f.state, now + i * 50 ) ?? scene;
		return scene;
	};
	/*
	================
	press

	The action the key ran, or undefined.
	================
	*/
	const press = event => {
		commands.length = 0;
		f.ui.event( { kind: "key", ...event } );
		const run = commands.find( c => c.kind === "gameplay" && c.command.kind === "action-command" );
		return run?.command.id;
	};
	return { f, settle, press, saved, claims };
}

test("the original keys are F1-F4, 1-0 and Space+1-0", () => {
	const keys = defaultQuickbarKeys(), run = press => quickbarAction( keys, press, NO_NATIVE_KEYS );
	assert.equal( run( { code: "F1" } ), 0 );
	assert.equal( run( { code: "F4" } ), 3 );
	assert.equal( run( { code: "Digit1" } ), SLOT_ACTION );
	assert.equal( run( { code: "Digit0" } ), SLOT_ACTION + 9 );
	assert.equal( run( { code: "Digit1", space: true } ), EXTENDED_ACTION );
	// A native digit ignores Shift, Ctrl and Alt.
	assert.equal( run( { code: "Digit3", shift: true } ), SLOT_ACTION + 2 );
	assert.equal( run( { code: "Digit3", ctrl: true } ), SLOT_ACTION + 2 );
	assert.equal( run( { code: "KeyQ" } ), -1 );
	assert.equal( keys.length, keysModule.QUICKBAR_ACTION_COUNT );
});

test("a key bound to a window in Options beats an original key, not a chosen one", () => {
	const native = [ VK_F1, VK_Q ];
	assert.equal( quickbarAction( defaultQuickbarKeys(), { code: "F1" }, native ), -1 );
	const keys = assignQuickbarKey( defaultQuickbarKeys(), CLICK_ACTION, { key: VK_Q, modifier: NO_MODIFIER } );
	assert.equal( quickbarAction( keys, { code: "KeyQ" }, native ), CLICK_ACTION );
});

test("one key serves one action", () => {
	const key = { key: VK_Q, modifier: SHIFT_MODIFIER };
	let keys = assignQuickbarKey( defaultQuickbarKeys(), SLOT_ACTION, key );
	keys = assignQuickbarKey( keys, NEXT_PAGE_ACTION, key );
	assert.equal( keys[SLOT_ACTION].key, 0 );
	assert.equal( quickbarAction( keys, { code: "KeyQ", shift: true }, NO_NATIVE_KEYS ), NEXT_PAGE_ACTION );
	assert.equal( quickbarAction( keys, { code: "KeyQ" }, NO_NATIVE_KEYS ), -1 );
});

test("keys the game or browser keeps are refused", () => {
	for ( const key of [ 8, 13, 27, 32, 37, 116, 122, 123 ] ) {
		assert.equal( quickbarKeyAllowed( { key, modifier: NO_MODIFIER } ), false, String( key ) );
	}
	assert.equal( quickbarKeyAllowed( { key: 87, modifier: keysModule.CTRL_MODIFIER } ), false );
	assert.equal( quickbarKeyAllowed( { key: 0x73, modifier: ALT_MODIFIER } ), false );
	assert.equal( quickbarKeyAllowed( { key: 87, modifier: SHIFT_MODIFIER } ), true );
});

test("a stored record comes back whole and a damaged one is refused", () => {
	const keys = assignQuickbarKey( defaultQuickbarKeys(), 0, { key: VK_Q, modifier: SPACE_MODIFIER } );
	assert.deepEqual( quickbarKeys( JSON.parse( JSON.stringify( quickbarKeysRecord( keys ) ) ) ), keys );
	const twice = keys.map( () => ({ key: VK_Q, modifier: NO_MODIFIER }) );
	const damaged = [ null, {}, { version: 2, keys }, { version: 1, keys: keys.slice( 1 ) }, {
		version: 1,
		keys: twice
	} ];
	for ( const value of damaged ) {
		assert.throws( () => quickbarKeys( value ), JSON.stringify( value )?.slice( 0, 40 ) );
	}
});

test("a key newly given to a window leaves the skill bars; labels name the chord", () => {
	const keys = assignQuickbarKey( defaultQuickbarKeys(), 0, { key: VK_Q, modifier: NO_MODIFIER } );
	assert.equal( yieldQuickbarKeys( keys, [ VK_Q ] )[0].key, 0 );
	assert.equal( yieldQuickbarKeys( keys, [ 70 ] ), keys );
	assert.equal( quickbarKeyLabel( { key: VK_Q, modifier: SHIFT_MODIFIER } ), "S+Q" );
	assert.equal( quickbarKeyLabel( { key: VK_Q, modifier: SHIFT_MODIFIER }, true ), "Shift+Q" );
});

test("off, the interface keeps the original keys and ignores a stored record", () => {
	const stored = quickbarKeysRecord(
		assignQuickbarKey( defaultQuickbarKeys(), SLOT_ACTION, { key: VK_Q, modifier: SHIFT_MODIFIER } )
	);
	const w = world( false, stored );
	try {
		w.settle( 1000 );
		assert.equal( w.press( { code: "Digit1" } ), 4001 );
		assert.equal( w.press( { code: "Digit2", shift: true } ), 4002 );
		assert.equal( w.press( { code: "Digit1", space: true } ), 4004 );
		w.press( { code: "F2" } );
		assert.equal( w.press( { code: "Digit1" } ), 4003 );
		assert.equal( w.press( { code: "KeyQ", shift: true } ), undefined );
		assert.equal( w.claims.length, 0 );
	} finally {
		w.f.ui.dispose();
	}
});

test("on, a stored key runs its slot and the replaced key is free", () => {
	const stored = quickbarKeysRecord(
		assignQuickbarKey( defaultQuickbarKeys(), SLOT_ACTION, { key: VK_Q, modifier: SHIFT_MODIFIER } )
	);
	const w = world( true, stored );
	try {
		// The saved options arrive before the platform can answer a claim.
		assert.equal( w.claims.length, 0 );
		w.settle( 1000 );
		assert.equal( w.claims.length, 1 );
		assert.equal( w.press( { code: "KeyQ", shift: true } ), 4001 );
		assert.equal( w.press( { code: "Digit1" } ), undefined );
		assert.equal( w.press( { code: "Digit2" } ), 4002 );
		assert.ok( w.f.hasText( "S+Q" ) );
	} finally {
		w.f.ui.dispose();
	}
});

test("choosing: point at a slot, press the key, and nothing reaches the game", () => {
	const w = world( true );
	try {
		w.settle( 1000 );
		w.f.ui.event( { kind: "activate", id: "open-window:Experimental" } );
		w.settle( 5000 );
		w.f.ui.event( { kind: "activate", id: "experimental-quickbar-key-editor:open" } );
		let scene = w.settle( 9000 );
		assert.ok( scene?.controls.some( c => c.id === "quickbar-keys-done" ) );
		assert.equal( w.claims.at( -1 ).capture, true );
		w.f.ui.event( /** @type {any} */ ({ kind: "hover", id: "hotbar:1", x: 0, y: 0 }) );
		assert.equal( w.press( { code: "ShiftLeft", shift: true } ), undefined );
		assert.equal( w.press( { code: "KeyQ", shift: true } ), undefined );
		assert.deepEqual( w.saved.at( -1 ).keys[SLOT_ACTION], { key: VK_Q, modifier: SHIFT_MODIFIER } );
		// A click on a slot aims at it and does not use it.
		w.f.ui.event( { kind: "activate", id: "hotbar:2" } );
		w.press( { code: "Backspace" } );
		assert.equal( w.saved.at( -1 ).keys[SLOT_ACTION + 1].key, 0 );
		w.press( { code: "Escape" } );
		scene = w.settle( 14000 );
		assert.equal( scene?.controls.some( c => c.id === "quickbar-keys-done" ) ?? false, false );
		assert.equal( w.claims.at( -1 ).capture, false );
		assert.equal( w.press( { code: "KeyQ", shift: true } ), 4001 );
		assert.equal( w.press( { code: "Digit2" } ), undefined );
	} finally {
		w.f.ui.dispose();
	}
});
