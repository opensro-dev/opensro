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
		// Exercise both child windows on a shard that offers party travel.
		reverseReturnParty: true,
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
for ( const pet of [ true, false ] ) {
	test(
		pet ?
			"Inventory and Pet Info alternate in the overlap" :
			"Skill and Mastery confirmation stay independently draggable",
		t => {
			const f = desktop( t );
			f.ui.event( {
				kind: "experimental-preferences",
				value: { ...OFF, flexibleGameWindows: true, petClickOpensWindow: true }
			} );
			f.state.gameplay = {
				...f.state.gameplay,
				cosRecords: [ {
					gid: 7,
					refObjId: 100,
					band: 4,
					hp: 100,
					mp: 0,
					status: 0,
					dead: false,
					inventory: []
				} ]
			};
			if ( !pet ) {
				const base = {
					id: 3,
					group: 174,
					level: 1,
					name: "SKILL_CH_SWORD_SMASH_A",
					nameSymbol: "SN_SKILL_CH_SWORD_SMASH_A",
					icon: "skill/china/sword_smash_a.ddj",
					spCost: 1,
					trainable: true,
					targetRequired: true,
					cooldownMs: 3000,
					masteries: [ { ID: 257, Level: 1 }, { ID: 0, Level: 0 } ],
					prerequisites: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ]
				};
				const game = f.state.gameplay;
				game.skills = [ 3 ];
				game.skillCatalog = [ base, {
					...base,
					id: 291,
					level: 2,
					spCost: 5,
					masteries: [ { ID: 257, Level: 7 }, { ID: 0, Level: 0 } ]
				} ];
				game.progression = { level: 10, skillPoints: 5, masteries: [ { id: 257, level: 7 } ] };
			}
			f.step();
			f.ui.event( { kind: "activate", id: pet ? "open-window:Inventory" : "open-window:Skills" } );
			const before = f.step();
			const open = control( before, pet ? "cos-status:7" : "skill-learn:291" );
			f.ui.event( { kind: "activate", id: open.id } );
			let list = f.step();
			const main = "main-popup-drag", other = pet ? "window-drag:COS inventory" : "flex-title:skill-confirm";
			const hit = ( x, y ) => defined( topmostControlAt( list, x, y ) ).id;
			function move( id, dx, dy ) {
				const [x, y] = control( list, id ).rect;
				assert.equal( hit( x + 60, y + 10 ), id );
				f.ui.event( { kind: "press", id } );
				list = f.step();
				f.ui.event( { kind: "drag", id, dx, dy } );
				list = f.step();
				assert.deepEqual( control( list, id ).rect.slice( 0, 2 ), [ x + dx, y + dy ] );
				f.ui.event( { kind: "press", id: null } );
				list = f.step();
			}
			move( main, -80, -40 );
			const [x, y] = control( list, main ).rect, [x2, y2] = control( list, other ).rect;
			move( other, x - 120 - x2, y - y2 );
			assert.equal( hit( x + 60, y + 10 ), other );
			const [ax, ay] = control( list, main ).rect;
			assert.equal( hit( ax + 300, ay + 10 ), main );
			const exposed = pet ? hit( ax + 300, ay + 45 ) : main;
			if ( pet ) assert.equal( exposed, "flex-body:companion:Inventory" );
			f.ui.event( { kind: "press", id: exposed } );
			list = f.step();
			assert.equal( hit( x + 60, y + 10 ), main );
			f.ui.event( { kind: "press", id: other } );
			list = f.step();
			assert.equal( hit( x + 60, y + 10 ), other );
			if ( !pet ) {
				const [cx, cy] = control( list, "skill-confirm-cancel" ).rect;
				assert.equal( hit( cx + 5, cy + 5 ), "skill-confirm-cancel" );
				const [okX, okY] = control( list, "skill-confirm-ok" ).rect;
				f.ui.event( { kind: "activate", id: hit( okX + 5, okY + 5 ) } );
				assert.deepEqual( f.sent.at( -1 ), { kind: "skill-train", id: 291 } );
			}
		}
	);
}

test("the pet filter owns a separate flexible layer inside Experimental", t => {
	const f = desktop( t );
	f.ui.event( { kind: "activate", id: "open-window:Experimental" } );
	f.step();
	f.ui.event( { kind: "activate", id: "experimental-pet-gear-filter:open" } );
	const controls = f.step().map( c => c.id );
	assert.ok( controls.includes( "flex-body:window-drag:Experimental" ) );
	assert.ok( controls.includes( "flex-body:pet-gear-filter" ) );
	assert.equal( new Set( controls ).size, controls.length );
	f.ui.event( { kind: "activate", id: "pet-gear-filter-close" } );
	assert.ok( !f.step().some( c => c.id === "flex-body:pet-gear-filter" ) );
});
