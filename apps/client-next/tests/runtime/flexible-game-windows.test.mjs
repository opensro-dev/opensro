/*
===========================================================================

flexible-game-windows.test.mjs - opt-in world window input and paint order

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
import { OFF } from "../helpers/experimental-off.mjs";
import { topmostControlAt } from "../../src/engine/foundation/ui/hit-test.ts";

/*
================
desktop
================
*/
function desktop( t, enabled = true ) {
	const sent = [];
	const f = uiFixture( command => sent.push( command.command ) );
	t.after( () => f.dispose() );
	let now = 0;
	function step() {
		f.ui.step( f.state, now += 100 );
		return defined( f.presented() ).controls;
	}
	f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: enabled } } );
	step();
	return { ...f, step, sent };
}

for ( const enabled of [ false, true ] ) {
	test(`exchange invitation leaves world and inventory accessible only when enabled: ${enabled}`, t => {
		const f = desktop( t, enabled );
		f.ui.event( { kind: "activate", id: "open-window:Inventory" } );
		const before = f.step();
		assert.ok( before.some( c => c.id === "slot:13" ) );
		assert.equal( f.ui.blocks( 400, 200 ), false );
		f.state.gameplay = { ...f.state.gameplay, social: { invitation: { type: 1, gid: 1 } } };
		const after = f.step();
		assert.ok( after.some( c => c.id === "invite-accept" ) );
		assert.equal( after.some( c => c.id === "slot:13" ), enabled );
		assert.equal( f.ui.blocks( 400, 200 ), !enabled );
	});
}

/*
================
control
================
*/
function control( list, id ) {
	return defined( list.find( c => c.id === id ), id );
}

test("Guild Scroll: title moves paint and input together without capturing the world", t => {
	const f = desktop( t );
	Object.assign( f.state.gameplay, {
		social: { invitation: null, guildRecallPrompt: { echoA: 7, echoB: 1, expiresAt: 20000 } }
	} );
	f.state.gameplay = { ...f.state.gameplay };
	const before = f.step();
	const body = control( before, "guild-recall-body" ).rect;
	const yes = control( before, "guild-recall-accept" ).rect;
	const drag = defined( topmostControlAt( before, body[0] + 50, body[1] + 9 ) );
	assert.ok( drag.draggable );
	const paint = () =>
		defined( f.products.at( -1 ) ).quads.filter( q =>
			q.rect[0] >= body[0] && q.rect[0] < body[0] + body[2] && q.rect[1] >= body[1] &&
			q.rect[1] < body[1] + body[3]
		);
	const original = paint();
	f.ui.event( { kind: "drag", id: drag.id, dx: 65, dy: 31 } );
	const after = f.step();
	assert.deepEqual( control( after, "guild-recall-accept" ).rect, [ yes[0] + 65, yes[1] + 31, ...yes.slice( 2 ) ] );
	assert.ok(
		original.some( q =>
			paint().some( p => p.texture === q.texture && p.rect[0] === q.rect[0] + 65 && p.rect[1] === q.rect[1] + 31 )
		)
	);
	assert.equal( f.ui.blocks( body[0] + 1, body[1] + 1 ), false );
});

test("press raises inventory above an invitation; reopening raises the invitation", t => {
	const f = desktop( t );
	f.ui.event( { kind: "activate", id: "open-window:Inventory" } );
	f.step();
	Object.assign( f.state, { gameplay: { ...f.state.gameplay, social: { invitation: { type: 1, gid: 1 } } } } );
	const opened = f.step();
	const front = list => list.indexOf( control( list, "invite-accept" ) ) > list.indexOf( control( list, "slot:13" ) );
	assert.ok( front( opened ) );
	const [sx, sy] = control( opened, "slot:13" ).rect;
	const [ix, iy] = control( opened, "invite-accept" ).rect;
	f.ui.event( { kind: "drag", id: "invite-drag", dx: sx - ix, dy: sy - iy } );
	const top = () => topmostControlAt( f.step(), sx + 5, sy + 5 )?.id;
	const paintedAbove = () => {
		const quads = defined( f.products.at( -1 ) ).quads;
		const box = quads.findIndex( q => q.texture.endsWith( "/msgbox2_window_left_up.texture" ) );
		const bag = quads.findIndex( q => q.texture.endsWith( "/int_window_left_side.texture" ) );
		assert.ok( box >= 0 && bag >= 0 );
		return box > bag;
	};
	assert.equal( top(), "invite-accept" );
	assert.ok( paintedAbove() );
	f.ui.event( { kind: "press", id: "main-popup-drag" } );
	assert.equal( top(), "slot:13" );
	assert.equal( paintedAbove(), false );
	assert.equal( front( f.step() ), false );
	Object.assign( f.state, { gameplay: { ...f.state.gameplay, social: { invitation: null } } } );
	f.step();
	Object.assign( f.state, { gameplay: { ...f.state.gameplay, social: { invitation: { type: 1, gid: 1 } } } } );
	assert.ok( front( f.step() ) );
	f.ui.event( { kind: "key", code: "KeyC" } );
	const character = f.step();
	assert.ok(
		character.indexOf( control( character, "main-popup-drag" ) ) >
			character.indexOf( control( character, "invite-accept" ) ),
		"newly opened Character page stays behind invitation"
	);
});

test("Reverse scroll: draggable choice with usable inventory and world outside", t => {
	const f = desktop( t );
	Object.assign( f.state.gameplay, {
		social: { members: [ { id: 42, name: "Mate" }, { id: 43, name: "Other" } ] },
		inventorySlotCount: 58,
		equipmentSlotCount: 13,
		inventory: [ {
			slot: 13,
			refObjId: 3795,
			typeFlags: 3 << 2 | 3 << 5 | 3 << 7 | 3 << 11,
			quantity: 2,
			name: "Reverse return scroll"
		} ]
	} );
	f.ui.event( { kind: "key", code: "KeyI" } );
	f.step();
	f.ui.event( { kind: "double-activate", id: "slot:13" } );
	const before = f.step();
	const cancel = control( before, "reverse-scroll-cancel" );
	control( before, "slot:13" );
	assert.equal( f.ui.blocks( 400, 200 ), false );
	const drag = control( before, "flex-title:premium-reverse-return" );
	f.ui.event( { kind: "drag", id: drag.id, dx: -53, dy: 20 } );
	assert.equal( control( f.step(), cancel.id ).rect[0], cancel.rect[0] - 53 );
	for ( const dest of [ "party", "user" ] ) {
		const button = control( f.step(), "reverse-scroll-" + dest );
		f.ui.event( { kind: "activate", id: button.id } );
		const child = f.step();
		control( child, "slot:13" );
		const close = control( child, "reverse-window-close" );
		const bar = control( child, "flex-title:reverse-" + dest );
		assert.equal( topmostControlAt( child, bar.rect[0] + 30, bar.rect[1] + 8 )?.id, bar.id );
		f.ui.event( { kind: "drag", id: bar.id, dx: 25, dy: 13 } );
		assert.equal( control( f.step(), close.id ).rect[0], close.rect[0] + 25 );
		f.ui.event( { kind: "activate", id: close.id } );
	}
	f.ui.event( { kind: "key", code: "KeyI" } );
	assert.ok( !f.step().some( c => c.id === "slot:13" ) );
});

test("passive window backgrounds report a press without taking a drag", t => {
	const f = desktop( t );
	f.ui.event( { kind: "activate", id: "open-window:Inventory" } );
	const body = control( f.step(), "flex-body:main:Inventory" );
	assert.ok( body.pressable );
	assert.ok( !body.draggable );
});

test("flexible child: split amount does not swallow another window's answer", t => {
	const f = desktop( t );
	Object.assign( f.state.gameplay, {
		inventory: [ { slot: 14, refObjId: 1, typeFlags: 0x6c, quantity: 10, name: "Stack", magic: [] } ],
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		inventoryPending: false
	} );
	f.ui.event( { kind: "activate", id: "open-window:Inventory" } );
	f.step();
	f.ui.event( { kind: "activate", id: "slot:14", shift: true } );
	control( f.step(), "split-amount" );
	Object.assign( f.state.gameplay, { social: { invitation: { type: 1, gid: 1 } } } );
	control( f.step(), "invite-refuse" );
	f.ui.event( { kind: "activate", id: "invite-refuse" } );
	assert.deepEqual( f.sent.at( -1 ), { kind: "social-consent", accept: false } );
});
