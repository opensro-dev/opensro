/*
===========================================================================

stall-presentation.test.mjs - native trading-state branches and warm admission

The real HUD must replace the invalid authored icon before admission, draw
the native open/closed resource and opaque chat panes, and preserve
owner/visitor control gates. Native modal geometry keeps complete questions
readable, and a naming answer stays dismissed across asynchronous snapshots.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
import { uiFixture, fontAtlas } from "../helpers/ui-fixture.mjs";
const { emptyStall, stallRequest, stallFrame } = await import( "../../src/engine/foundation/gameplay/stall.ts" );
const { stallTradingPresentation } = await import( "../../src/engine/foundation/ui/stall.ts" );
const { POPUP_LIST_HOVER_BAR, POPUP_LIST_HOVER_TEXT, POPUP_LIST_PRESSED_TEXT, popupListRowBar } = await import(
	"../../src/engine/foundation/ui/combo-box.ts"
);

const ICON_ROOT = "/assets/images/Media_extracted/interface/stall/";
const ITEM_ICON = "/assets/images/Media_extracted/icon/item/etc/hp_potion_01.texture";
const PRICE_BACKGROUND = "/assets/images/Media_extracted/interface/messagebox/msgbox_iteminfo.texture";
const CHAT_BACKGROUND = "/assets/images/Media_extracted/interface/ifcommon/bg_tile/com_bg_tile_e.texture";
// Chat module interiors and ifstall display inside its 12px frame, relative to the stall.
const STALL_INTERIORS = [
	{ name: "message", rect: [ 34, 369, 281, 86 ] },
	{ name: "member", rect: [ 344, 369, 89, 86 ] },
	{ name: "item grid", rect: [ 34, 120, 399, 192 ] }
];
// Both retail slot DDS/PNG variants have transparent right/bottom padding.
const SLOT_IMAGE_SIZE = [ 208, 44 ];
const SLOT_OPAQUE_SIZE = [ 205, 41 ];

/*
================
glyphWindows
================
*/
function glyphWindows( value ) {
	return Array.from( value, character => {
		const glyph = fontAtlas.fonts["0"].glyphs[character.codePointAt( 0 )];
		return [
			glyph.x / fontAtlas.atlasWidth,
			glyph.y / fontAtlas.atlasHeight,
			glyph.width / fontAtlas.atlasWidth,
			glyph.height / fontAtlas.atlasHeight
		];
	} );
}

/*
================
assertStallBackgrounds

Require retail opaque coverage over both chat panes and the entire item-grid
interior. Slot padding contributes no coverage; row seams and the center gutter
must be painted by the natural slot art and the authored black divider.
================
*/
function assertStallBackgrounds( quads, origin ) {
	const backgrounds = quads.flatMap( quad => {
		if ( !quad.color.every( channel => channel === 1 ) ) return [];
		if ( quad.texture === CHAT_BACKGROUND ) return [ quad ];
		if (
			quad.texture !== ICON_ROOT + "stl_slot_02.texture" && quad.texture !== ICON_ROOT + "stl_slot_05.texture"
		) {
			return [];
		}
		assert.deepEqual( quad.rect.slice( 2 ), SLOT_IMAGE_SIZE, "slot artwork retains its native extent" );
		return [ { ...quad, rect: [ ...quad.rect.slice( 0, 2 ), ...SLOT_OPAQUE_SIZE ] } ];
	} );
	for ( const pane of STALL_INTERIORS ) {
		const [dx, dy, width, height] = pane.rect, x = origin[0] + dx, y = origin[1] + dy;
		const painted = new Uint8Array( width * height );
		for ( const quad of backgrounds ) {
			const r = quad.rect, c = quad.clip;
			const left = Math.max( x, r[0], c[0] ), top = Math.max( y, r[1], c[1] );
			const right = Math.min( x + width, r[0] + r[2], c[0] + c[2] );
			const bottom = Math.min( y + height, r[1] + r[3], c[1] + c[3] );
			if ( right <= left || bottom <= top ) continue;
			for ( let row = Math.ceil( top - y ); row < bottom - y; row++ ) {
				painted.fill( 1, row * width + Math.ceil( left - x ), row * width + Math.floor( right - x ) );
			}
		}
		assert.ok(
			painted.every( pixel => pixel === 1 ),
			`${pane.name} has complete opaque retail background coverage`
		);
	}
}

for ( const owner of [ true, false ] ) {
	test(`${owner ? "owner" : "visitor"} stall admits and updates every trading-state branch`, t => {
		const f = uiFixture();
		t.after( () => f.dispose() );
		f.state.entities.push(
			{ ...f.state.entities[0], gid: 2, name: "Keeper" },
			{ ...f.state.entities[0], gid: 3, name: "Alice" },
			{ ...f.state.entities[0], gid: 4, name: "Bob" }
		);
		f.ui.step( f.state, 0 );
		f.ui.event( { kind: "key", code: "KeyI" } );
		let now = 100;
		for ( const open of [ false, true, false, true ] ) {
			const stall = {
				...emptyStall(),
				phase: owner ? "owner" : "visitor",
				owner: owner ? 1 : 2,
				open,
				visitors: [ 3, 99, 4, 3, 1 ],
				offers: [ {
					slot: 0,
					bagSlot: 13,
					quantity: 2,
					price: 12345,
					item: {
						slot: 13,
						refObjId: 1,
						typeFlags: 0x6c,
						quantity: 2,
						plus: 0,
						durability: 0,
						variance: "0",
						magic: [],
						name: "Potion",
						icon: "item/etc/hp_potion_01.ddj"
					}
				} ]
			};
			Object.assign( f.state.gameplay, {
				stall,
				chat: { lines: [ { channel: 9, name: "Seller", text: "X".repeat( 80 ), outgoing: false } ] }
			} );
			let frame;
			for ( let i = 0; i < 20; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
			assert.ok( frame );
			const control = id => frame.controls.find( row => row.id === id );
			assert.ok( control( owner ? "stall-close" : "stall-leave" ), "stall admits with retail artwork" );
			assert.equal( frame.controls.filter( row => row.id === "main-popup-drag" ).length, 1 );
			assert.equal( control( "stall-modify:0" )?.disabled, !owner || open );
			assert.equal( control( "stall-modify:1" ), undefined, "empty offers have no price button" );
			assert.equal( control( "stall-slot:0" )?.disabled, false, "5A2140 never disables an occupied stall slot" );
			assert.equal( control( "stall-slot:1" )?.disabled, owner ? open : true );
			f.ui.event( { kind: "hover", id: "stall-slot:0" } );
			f.ui.step( f.state, now += 20 );
			assert.ok( f.hasText( "Potion" ), "occupied stall slot shows item tooltip in every owner/open state" );
			f.ui.event( { kind: "hover", id: null } );
			f.ui.step( f.state, now += 20 );
			assert.equal( !!control( "stall-trading" ), owner );
			assert.equal( control( "stall-change-title" )?.disabled, owner ? open : undefined );
			const quads = f.scenes.at( -1 )?.quads ?? [];
			const drag = control( "window-drag:Stall" );
			assert.ok( drag );
			assertStallBackgrounds( quads, [ drag.rect[0] - 10, drag.rect[1] ] );
			const origin = [ drag.rect[0] - 10, drag.rect[1] ];
			assert.deepEqual( control( "stall-slot:0" )?.rect, [ origin[0] + 28, origin[1] + 114, 208, 44 ] );
			// 5A2D60's one runtime tab: "Sell goods", selected, owner and visitor alike.
			assert.deepEqual( control( "stall-tab-sell" )?.rect, [ origin[0] + 28, origin[1] + 86, 80, 24 ] );
			assert.equal( control( "stall-tab-sell" )?.selected, true );
			assert.deepEqual( control( "stall-slot:9" )?.rect, [ origin[0] + 234, origin[1] + 278, 208, 44 ] );
			assert.deepEqual( control( "stall-chat-text" )?.rect, [ origin[0] + 31, origin[1] + 443, 270, 20 ] );
			const messageClip = [ origin[0] + 31, origin[1] + 365, 270, 75 ];
			assert.ok(
				f.products.at( -1 )?.quads.some( quad =>
					quad.run && quad.clip.every( ( value, i ) => value === messageClip[i] )
				),
				"stall messages remain inside the native left message pane"
			);
			const memberClip = [ origin[0] + 340, origin[1] + 366, 80, 90 ];
			const memberRuns = f.products.at( -1 )?.quads.filter( quad =>
				quad.run && quad.clip.every( ( value, i ) =>
					value === memberClip[i]
				)
			) ?? [];
			const memberNames = owner ? [ "Player", "Alice", "Bob" ] : [ "Keeper", "Alice", "Bob", "Player" ];
			assert.deepEqual(
				memberRuns.map( quad => quad.run?.glyphs.map( glyph => glyph.uv ) ),
				memberNames.map( glyphWindows ),
				"roster paints the owner, known visitors in packet order, and the local visitor once"
			);
			assert.equal( quads.filter( row => row.texture === ICON_ROOT + "stl_slot_02.texture" ).length, 1 );
			assert.equal( quads.filter( row => row.texture === ICON_ROOT + "stl_slot_05.texture" ).length, 9 );
			assert.ok( f.hasText( "12,345" ), "price uses native three-digit grouping" );
			const expected = ICON_ROOT + `stl_condition_icon_${open ? "01" : "02"}.texture`;
			assert.ok( quads.some( row => row.texture === expected ), expected );
			assert.ok(
				!quads.some( row => row.texture === ICON_ROOT + `stl_condition_icon_${open ? "02" : "01"}.texture` )
			);
			assert.ok(
				quads.some( row => row.texture === ITEM_ICON && row.color[3] === (!owner && !open ? 128 / 255 : 1) )
			);
			assert.ok(
				!f.requested.includes( ICON_ROOT + "stl_condition_icon_1.texture" ),
				"authored placeholder is never requested"
			);
			const presentation = stallTradingPresentation( owner, open );
			assert.equal( presentation.status, open ? "UIIT_STT_TRADING_NOW" : "UIIT_STT_STALL_MODIFYING" );
			assert.equal( presentation.toggle, open ? "UIIT_STT_END_STALL" : "UIIT_STT_START_STALL" );
			stall.offers = [];
			for ( let i = 0; i < 20; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
			const emptyQuads = f.scenes.at( -1 )?.quads ?? [];
			assertStallBackgrounds( emptyQuads, origin );
			assert.equal( emptyQuads.filter( quad => quad.texture === ICON_ROOT + "stl_slot_05.texture" ).length, 10 );
		}
	});
}

test("stall chat wraps native rows, scrolls retained messages, and clears on reentry", t => {
	const f = uiFixture();
	t.after( () => f.dispose() );
	f.ui.step( f.state, 0 );
	const stall = { ...emptyStall(), phase: "owner", owner: 1 };
	let now = 0, frame;
	const draw = () => {
		for ( let i = 0; i < 10; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
		assert.ok( frame );
		return frame;
	};
	const gameplay = Object.assign( f.state.gameplay, {
		stall,
		chat: { lines: [ { sequence: 1, channel: 9, name: "Seller", text: "X".repeat( 80 ), outgoing: false } ] }
	} );
	draw();
	const origin = () => {
		const drag = frame.controls.find( control => control.id === "window-drag:Stall" );
		assert.ok( drag );
		return [ drag.rect[0] - 10, drag.rect[1] ];
	};
	const runs = () => {
		const [x, y] = origin(), clip = [ x + 31, y + 365, 270, 75 ];
		return f.products.at( -1 )?.quads.filter( quad =>
			quad.run && quad.clip.every( ( value, i ) => value === clip[i] )
		) ?? [];
	};
	assert.ok( runs().length > 1, "a long token wraps instead of losing its clipped suffix" );
	assert.deepEqual(
		runs().flatMap( quad => quad.run.glyphs.map( glyph => glyph.uv ) ),
		glyphWindows( "Seller:" + "X".repeat( 80 ) )
	);
	// The bitmap run has a three-pixel vertical inset within its 15px row.
	assert.equal( runs().at( -1 ).rect[1], origin()[1] + 428, "short chat lists end on the fifth 15px row" );
	assert.ok( runs().every( quad => quad.rect[2] <= 270 ) );
	gameplay.chat = {
		lines: Array.from( { length: 60 }, ( _, i ) => ({
			sequence: i + 2,
			channel: 9,
			name: "Seller",
			text: i === 10 ? "X".repeat( 80 ) : "Message" + i,
			outgoing: false
		}) )
	};
	draw();
	assert.deepEqual(
		runs().map( quad => quad.run.glyphs.map( glyph => glyph.uv ) ),
		[ 55, 56, 57, 58, 59 ].map( i => glyphWindows( "Seller:Message" + i ) )
	);
	f.ui.event( { kind: "drag", id: "stall-chat-scroll-thumb", dx: 0, dy: -10000 } );
	draw();
	const oldest = runs(), wrapped = glyphWindows( "Seller:" + "X".repeat( 80 ) );
	assert.deepEqual(
		oldest.flatMap( quad => quad.run.glyphs.map( glyph => glyph.uv ) ).slice( 0, wrapped.length ),
		wrapped,
		"50 logical messages remain before wrapping; the oldest still includes all its wrapped rows"
	);
	f.ui.event( { kind: "activate", id: "stall-chat-scroll-down" } );
	draw();
	assert.deepEqual(
		runs()[0].run.glyphs.map( glyph => glyph.uv ),
		oldest[1].run.glyphs.map( glyph => glyph.uv ),
		"the linked scroll button advances one painted row"
	);
	// Worker snapshots clone lines: sequence identity keeps unchanged history from appending again.
	gameplay.chat.lines = gameplay.chat.lines.map( line => ({ ...line }) );
	gameplay.chat.lines.push( { sequence: 62, channel: 9, name: "Seller", text: "New", outgoing: false } );
	draw();
	assert.deepEqual(
		runs().at( -1 ).run.glyphs.map( glyph => glyph.uv ),
		glyphWindows( "Seller:New" ),
		"an arriving message returns the native scrollbar to the tail"
	);
	f.ui.event( { kind: "edit", id: "stall-chat-text", value: "Unsent draft", start: 12, end: 12, composing: false } );
	const drafted = draw();
	assert.equal( drafted.controls.find( control => control.id === "stall-chat-text" )?.value, "Unsent draft" );
	gameplay.stall = emptyStall();
	draw();
	gameplay.stall = stall;
	const reopened = draw();
	assert.equal( reopened.controls.find( control => control.id === "stall-chat-text" )?.value, "" );
	assert.equal( runs().length, 0, "reopening does not replay a previous stall's channel history" );
	for ( let gid = 2; gid <= 9; gid++ ) {
		f.state.entities.push( { ...f.state.entities[0], gid, name: "Member" + gid } );
	}
	stall.visitors = Array.from( { length: 8 }, ( _, i ) => i + 2 );
	draw();
	const memberRuns = () => {
		const [x, y] = origin(), clip = [ x + 340, y + 366, 80, 90 ];
		return f.products.at( -1 )?.quads.filter( quad =>
			quad.run && quad.clip.every( ( value, i ) => value === clip[i] )
		) ?? [];
	};
	assert.deepEqual(
		memberRuns().map( quad => quad.run.glyphs.map( glyph => glyph.uv ) ),
		[ "Player", "Member2", "Member3", "Member4", "Member5", "Member6" ].map( glyphWindows ),
		"the native member textbox starts with the first six names"
	);
	f.ui.event( { kind: "activate", id: "stall-member-scroll-down" } );
	draw();
	assert.deepEqual( memberRuns()[0].run.glyphs.map( glyph => glyph.uv ), glyphWindows( "Member2" ) );
	f.state.entities.push( { ...f.state.entities[0], gid: 10, name: "Member10" } );
	stall.visitors = [ ...stall.visitors, 10 ];
	draw();
	assert.deepEqual(
		memberRuns()[0].run.glyphs.map( glyph => glyph.uv ),
		glyphWindows( "Member2" ),
		"a new visitor preserves the manually selected first row"
	);
});

test("stall prompts use native edits, item artwork and nonoverlapping confirmation buttons", t => {
	const sent = [], f = uiFixture( command => sent.push( command ) );
	t.after( () => f.dispose() );
	const item = { slot: 13, refObjId: 1, quantity: 20, name: "Potion", icon: "item/etc/hp_potion_01.ddj" };
	Object.assign( f.state.gameplay, {
		inventory: [ item ],
		stall: {
			...emptyStall(),
			phase: "owner",
			owner: 1,
			offers: [ { slot: 0, bagSlot: 13, quantity: 2, price: 12345, item: { ...item, quantity: 2 } } ]
		}
	} );
	let now = 0, frame;
	const draw = () => {
		for ( let i = 0; i < 10; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
		assert.ok( frame );
	};
	const control = id => frame.controls.find( row => row.id === id );
	draw();
	for (
		const [opener, width, input, maximum, buttons] of /** @type {const} */ ([
			[ "stall-change-title", 280, [ 18, 70, 243, 20 ], 40, [ 55, 143 ] ],
			[ "stall-change-greeting", 420, [ 16, 68, 386, 20 ], 64, [ 128, 216 ] ]
		])
	) {
		f.ui.event( { kind: "activate", id: opener } );
		draw();
		const x = (1600 - width) / 2, y = (900 - 144) / 2;
		assert.deepEqual( control( "stall-prompt-text" )?.rect, [ x + input[0], y + input[1], input[2], input[3] ] );
		assert.equal( control( "stall-prompt-text" )?.maxLength, maximum );
		assert.deepEqual( control( "stall-prompt-ok" )?.rect, [ x + buttons[0], y + 104, 76, 24 ] );
		assert.deepEqual( control( "stall-prompt-cancel" )?.rect, [ x + buttons[1], y + 104, 76, 24 ] );
		const value = "W".repeat( maximum - 5 ) + "ABCDE", clip = control( "stall-prompt-text" ).rect;
		for (
			const [start, end, direction] of /** @type {const} */ ([
				[ maximum, maximum, undefined ],
				[ maximum - 5, maximum, undefined ],
				[ 0, 0, undefined ],
				[ 0, maximum, "backward" ],
				[ 0, maximum, "forward" ]
			])
		) {
			f.ui.event( { kind: "edit", id: "stall-prompt-text", value, start, end, direction, composing: false } );
			draw();
			const quads = f.scenes.at( -1 )?.quads.filter( quad =>
				quad.clip[0] >= clip[0] && quad.clip[1] >= clip[1] &&
				quad.clip[0] + quad.clip[2] <= clip[0] + clip[2] && quad.clip[1] + quad.clip[3] <= clip[1] + clip[3]
			) ?? [];
			const caret = quads.find( quad =>
				quad.texture === "" && quad.rect[2] === 2 && quad.color.every( c => c === 1 )
			);
			assert.ok( caret, "the focused overflowing prompt paints its caret" );
			assert.ok(
				caret.rect[0] >= clip[0] && caret.rect[0] + caret.rect[2] <= clip[0] + clip[2],
				"the active caret remains inside the prompt viewport at End and Home"
			);
			const visible = quads.filter( quad =>
				quad.texture === fontAtlas.image && quad.rect[0] >= quad.clip[0] &&
				quad.rect[0] + quad.rect[2] <= quad.clip[0] + quad.clip[2]
			).map( quad => quad.uv );
			if ( direction === "backward" ? start : end ) {
				assert.deepEqual( visible.slice( -5 ), glyphWindows( "ABCDE" ), "End reveals the complete suffix" );
			} else {
				assert.deepEqual( visible[0], glyphWindows( "W" )[0], "Home restores the beginning of the text" );
				assert.equal( caret.rect[0], clip[0], "Home and backward selection follow the active beginning" );
			}
			if ( end > start ) {
				const highlight = quads.find( quad => quad.texture === "" && quad.color[3] === .6 );
				assert.ok( highlight, "the visible suffix selection is painted" );
				if ( start ) assert.ok( highlight.rect[0] >= clip[0] );
				assert.equal(
					direction === "backward" ? highlight.rect[0] : highlight.rect[0] + highlight.rect[2],
					caret.rect[0],
					"the normalized highlight range retains its active endpoint"
				);
			}
		}
		f.ui.event( { kind: "activate", id: "stall-prompt-cancel" } );
		draw();
	}
	f.ui.event( { kind: "activate", id: "stall-modify:0" } );
	draw();
	const x = (1600 - 308) / 2, y = (900 - 148) / 2;
	assert.deepEqual( control( "stall-prompt-price" )?.rect, [ x + 127, y + 68, 121, 18 ] );
	assert.deepEqual( control( "stall-prompt-quantity" )?.rect, [ x + 20, y + 102, 42, 20 ] );
	assert.deepEqual( control( "stall-prompt-ok" )?.rect, [ x + 123, y + 101, 76, 24 ] );
	assert.deepEqual( control( "stall-prompt-cancel" )?.rect, [ x + 203, y + 101, 76, 24 ] );
	// 5A1B78 opens a changed offer in 528920's mode 10, whose primary button
	// reads UIIT_CTL_STALL_REGISTER, as a new offer's does. Mode 11, with Buy,
	// is the visitor's (599D8A).
	const okRect = control( "stall-prompt-ok" )?.rect ?? [ 0, 0, 0, 0 ];
	const captionRun = f.products.at( -1 )?.quads.find( quad =>
		quad.run && quad.run.glyphs.length === "Register".length &&
		quad.rect[0] >= okRect[0] && quad.rect[1] >= okRect[1] &&
		quad.rect[0] + quad.rect[2] <= okRect[0] + okRect[2] &&
		quad.rect[1] + quad.rect[3] <= okRect[1] + okRect[3]
	);
	assert.ok( captionRun, "the modify prompt's primary button carries a caption of that length" );
	assert.deepEqual(
		captionRun.run.glyphs.map( glyph => glyph.uv ),
		glyphWindows( "Register" ),
		"the modify prompt's primary button reads Register"
	);
	assert.ok(
		f.scenes.at( -1 )?.quads.some( quad =>
			quad.texture === ITEM_ICON && quad.rect.every( ( value, i ) => value === [ x + 25, y + 51, 32, 32 ][i] )
		),
		"the price prompt displays the offered item in its native icon frame"
	);
	const priceQuads = f.products.at( -1 )?.quads ?? [];
	const background = priceQuads.findLastIndex( quad => quad.texture === PRICE_BACKGROUND );
	assert.ok( background >= 0, "the price prompt paints the native item information background" );
	for (
		const [value, dx, dy, width, height] of /** @type {const} */ ([
			[ "Price", 77, 71, 43, 12 ],
			[ "Gold", 255, 72, 23, 12 ]
		])
	) {
		// Centered "Gold" is 24px wide in the native 23px label; allow its one-pixel overhang.
		const label = priceQuads.findIndex( quad =>
			quad.run && quad.rect[0] + quad.rect[2] / 2 >= x + dx &&
			quad.rect[0] + quad.rect[2] / 2 <= x + dx + width && quad.rect[1] >= y + dy &&
			quad.rect[1] + quad.rect[3] <= y + dy + height
		);
		assert.ok( label >= 0, `${value} paints at its native label rectangle` );
		assert.deepEqual( priceQuads[label].run.glyphs.map( glyph => glyph.uv ), glyphWindows( value ) );
		assert.ok( label > background, `${value} remains visible above the opaque item information background` );
	}
	// The widest measured retail item name exceeds NAME1's centered client width.
	const name = "Summon of Crossbow Guard (Europe/Defense)";
	f.state.gameplay.stall.offers[0].item.name = name;
	draw();
	const nameRun = f.products.at( -1 )?.quads.findLast( quad =>
		quad.run?.glyphs.length === name.length && quad.rect[1] >= y + 51 && quad.rect[1] < y + 63
	);
	assert.ok( nameRun, "the price prompt retains the complete retail name in its text run" );
	assert.deepEqual( nameRun.run.glyphs.map( glyph => glyph.uv ), glyphWindows( name ) );
	const ink = nameRun.run.glyphs.map( glyph => [
		Math.max( nameRun.rect[0] + glyph.x, nameRun.clip[0] ),
		Math.min( nameRun.rect[0] + glyph.x + glyph.width, nameRun.clip[0] + nameRun.clip[2] )
	] ).filter( ( [left, right] ) => right > left );
	assert.ok(
		ink.length && ink.every( ( [left, right] ) => left >= x && right <= x + 308 ),
		"the retail price-name ink stays inside the fixed native modal frame"
	);
	f.ui.event( { kind: "edit", id: "stall-prompt-price", value: "9999999999", start: 10, end: 10, composing: false } );
	f.ui.event( { kind: "edit", id: "stall-prompt-quantity", value: "99", start: 2, end: 2, composing: false } );
	draw();
	assert.equal( control( "stall-prompt-price" )?.value, "1000000000" );
	assert.equal( control( "stall-prompt-quantity" )?.value, "20" );
	f.ui.event( { kind: "activate", id: "stall-prompt-cancel" } );
	draw();
	assert.equal( sent.length, 0, "cancelling each prompt leaves the stall unchanged" );
	for ( const kind of [ "network-buy", "register" ] ) {
		for ( const name of [ "HP recovery potion", "Divine Sword of the Heavenly Dragon King", "W".repeat( 120 ) ] ) {
			const offer = { slot: 0, bagSlot: 13, quantity: 9999, price: 1000000000, item: { ...item, name } };
			f.state.gameplay.stall = {
				...emptyStall(),
				phase: kind === "register" ? "owner" : "visitor",
				owner: 2,
				open: kind !== "register",
				offers: [ offer ],
				network: {
					...emptyStall().network,
					open: kind === "network-buy",
					rows: [ { ...offer, owner: 2, serial: 1 } ]
				}
			};
			draw();
			if ( kind === "network-buy" ) {
				f.ui.event( { kind: "activate", id: "stall-net-row:0" } );
				draw();
				f.ui.event( { kind: "activate", id: "stall-net-buy" } );
			} else f.ui.event( { kind: "activate", id: "stall-trading" } );
			draw();
			const quads = f.products.at( -1 )?.quads ?? [],
				corners = quads.filter( quad => quad.texture.endsWith( "/msgbox2_window_left_up.texture" ) ),
				corner = corners.at( -1 ),
				bottom = quads.filter( quad => quad.texture.endsWith( "/msgbox2_window_right_down.texture" ) ).at( -1 );
			assert.ok( corner && bottom && control( "stall-prompt-ok" ), `${kind} opens its question` );
			const left = corner.rect[0],
				top = corner.rect[1],
				right = bottom.rect[0] + bottom.rect[2],
				foot = bottom.rect[1] + bottom.rect[3],
				body = quads.slice( quads.indexOf( corner ) ).filter( quad =>
					quad.run && quad.rect[1] > top + 40 && quad.rect[1] < foot - 37
				),
				space = glyphWindows( " " )[0];
			assert.ok( body.length, "the complete question is painted above the buttons" );
			assert.ok(
				body.every( quad =>
					quad.rect[0] >= left + 30 && quad.rect[0] + quad.rect[2] <= right - 30 &&
					quad.rect[1] + quad.rect[3] <= foot - 37
				),
				`${kind} body stays inside the native message-box margins`
			);
			const lines = kind === "register" ?
				[
					"Register items at stall network?",
					"Items registered at stall networks can be sold fast and with ease",
					"but 1% of the sold item will be payed as commission."
				] :
				[ `Are you sure you want to purchase [${name}]/ [9999]`, "1000000000" ];
			assert.deepEqual(
				body.flatMap( quad => quad.run.glyphs.map( glyph => glyph.uv ) ).filter( uv =>
					uv.some( ( value, i ) => value !== space[i] )
				),
				glyphWindows( lines.join( "" ).replace( /\s/g, "" ) ),
				"wrapping retains all purchase or commission text in reading order"
			);
			assert.equal( control( "stall-prompt-ok" ).rect[1], foot - 37, "buttons follow the resized native frame" );
			f.ui.event( { kind: "activate", id: "stall-prompt-cancel" } );
			draw();
			if ( kind === "register" ) break;
		}
	}
});

test("a visitor's purchase shows the item with its quantity and price, and Buy sends the slot", t => {
	const sent = [], f = uiFixture( command => sent.push( command ) );
	t.after( () => f.dispose() );
	const item = {
		slot: 13,
		refObjId: 1,
		typeFlags: 0x6c,
		quantity: 20,
		plus: 0,
		durability: 0,
		variance: "0",
		magic: [],
		name: "Potion",
		icon: "item/etc/hp_potion_01.ddj"
	};
	f.state.gameplay.stall = {
		...emptyStall(),
		phase: "visitor",
		owner: 2,
		open: true,
		offers: [ { slot: 3, bagSlot: 13, quantity: 20, price: 12345, item } ]
	};
	let now = 0;
	const draw = () => {
		for ( let i = 0; i < 10; i++ ) f.ui.step( f.state, now += 100 );
	};
	const control = id => f.presented().controls.find( row => row.id === id );
	draw();
	for ( const answer of [ "stall-prompt-cancel", "stall-prompt-ok" ] ) {
		f.ui.event( { kind: "activate", id: "stall-slot:3" } );
		draw();
		assert.equal( control( "stall-prompt-ok" )?.label, "Buy" );
		assert.equal( control( "stall-prompt-price" ), undefined, "the price is only shown" );
		assert.equal( control( "stall-prompt-quantity" ), undefined, "the quantity is only shown" );
		const [x, y] = [ (1600 - 308) / 2, (900 - 148) / 2 ];
		const icon = f.scenes.at( -1 )?.quads.find( quad =>
			quad.texture === ITEM_ICON && quad.rect.every( ( value, i ) => value === [ x + 25, y + 51, 32, 32 ][i] )
		);
		assert.ok( icon, "the item stands in the box's icon frame" );
		const written = f.products.at( -1 )?.quads.filter( quad => quad.run ).map( quad => quad.run.glyphs );
		for ( const value of [ "12345", "20", "Agreement window" ] ) {
			const wanted = JSON.stringify( glyphWindows( value ) );
			assert.ok(
				written.some( glyphs => JSON.stringify( glyphs.map( glyph => glyph.uv ) ) === wanted ),
				`the box shows ${value}`
			);
		}
		f.ui.event( { kind: "activate", id: answer } );
		draw();
		assert.equal( control( "stall-prompt-ok" ), undefined, "the answer closes the box" );
	}
	assert.deepEqual( sent, [ { kind: "gameplay", command: { kind: "stall-buy", slot: 3 } } ] );
});

test("a purchase box closes when another buyer takes the item, and OK then sends nothing", t => {
	const sent = [], f = uiFixture( command => sent.push( command ) );
	t.after( () => f.dispose() );
	const item = { slot: 13, refObjId: 1, typeFlags: 0x6c, quantity: 20, plus: 0, durability: 0, variance: "0" };
	const offers = [
		{ slot: 3, bagSlot: 13, quantity: 20, price: 12345, item: { ...item, magic: [], name: "Potion" } }
	];
	const shown = { ...emptyStall(), phase: "visitor", owner: 2, open: true, offers };
	let now = 0;
	const publish = stall => {
		f.state.gameplay.stall = stall;
		for ( let i = 0; i < 10; i++ ) f.ui.step( f.state, now += 100 );
		return f.presented().controls.some( row => row.id === "stall-prompt-ok" );
	};
	publish( shown );
	f.ui.event( { kind: "activate", id: "stall-slot:3" } );
	assert.equal( publish( structuredClone( shown ) ), true, "a new snapshot of the same offer keeps the box" );
	assert.equal( publish( { ...shown, offers: [] } ), false );
	f.ui.event( { kind: "activate", id: "stall-prompt-ok" } );
	assert.deepEqual( sent, [] );
});

test("a naming answer stays dismissed across queued commands and coalesced server acknowledgments", t => {
	for ( const outcome of [ "success", "delayed", "refusal", "cancel" ] ) {
		const queued = [], f = uiFixture( command => queued.push( command ) );
		t.after( () => f.dispose() );
		let state = { ...f.state, gameplay: { ...f.state.gameplay, stall: emptyStall() } }, now = 0, frame;
		const draw = stall => {
			// Worker publications are immutable, including repeated snapshots of naming.
			state = { ...state, gameplay: { ...state.gameplay, stall } };
			for ( let i = 0; i < 10; i++ ) frame = f.ui.step( state, now += 100 ) ?? frame;
			assert.ok( frame );
		};
		const input = () => frame.controls.find( control => control.id === "stall-prompt-text" );
		draw( state.gameplay.stall );
		draw( stallRequest( state.gameplay.stall, { kind: "stall-name" } ).state );
		assert.ok( input(), "a new naming action opens its title entry" );
		f.ui.event( { kind: "activate", id: outcome === "cancel" ? "stall-prompt-cancel" : "stall-prompt-ok" } );
		draw( { ...state.gameplay.stall } );
		assert.equal( input(), undefined, "the answered prompt cannot reopen while its command waits for the worker" );
		f.ui.event( { kind: "activate", id: "stall-prompt-ok" } );
		assert.equal( queued.length, 1, "a repeated confirmation cannot queue another creation" );
		const requested = stallRequest( state.gameplay.stall, queued[0].command ).state;
		if ( outcome === "delayed" ) draw( requested );
		if ( outcome === "cancel" ) draw( requested );
		else {
			const replied = stallFrame( requested, {
				opcode: 0xb049,
				payload: Uint8Array.from( outcome === "refusal" ? [ 2, 0x3b ] : [ 1 ] )
			}, { localGid: 1, refs: new Map() } );
			assert.ok( replied );
			if ( outcome === "refusal" ) assert.equal( replied.notice?.code, 0x3b, "the real refusal is preserved" );
			draw( replied.state );
		}
		assert.equal( input(), undefined, "the final acknowledgment leaves no creation modal above the stall" );
		if ( state.gameplay.stall.phase === "owner" ) {
			f.ui.event( { kind: "activate", id: "stall-change-title" } );
			draw( state.gameplay.stall );
			assert.ok( input(), "the owner can still open a separate title edit" );
			f.ui.event( { kind: "activate", id: "stall-prompt-cancel" } );
			draw( state.gameplay.stall );
		}
		draw( emptyStall() );
		draw( stallRequest( state.gameplay.stall, { kind: "stall-name" } ).state );
		assert.ok( input(), "a later naming action opens a fresh title entry" );
		if ( outcome === "cancel" ) {
			for ( let cycle = 0; cycle < 3; cycle++ ) {
				queued.length = 0;
				f.ui.event( { kind: "activate", id: "stall-prompt-cancel" } );
				draw( { ...state.gameplay.stall } );
				assert.equal( input(), undefined, "cancel stays dismissed before the worker consumes it" );
				f.ui.event( { kind: "double-activate", id: "action:1009" } );
				assert.deepEqual( queued.map( row => row.command.kind ), [ "stall-name-cancel", "stall-name" ] );
				let next = state.gameplay.stall;
				for ( const row of queued ) next = stallRequest( next, row.command ).state;
				// No publication of the intermediate none phase reaches the UI.
				draw( next );
				assert.ok( input(), "each coalesced Cancel -> Stall action reopens a fresh naming prompt" );
			}
		}
	}
});

test("a bag item dropped anywhere on an empty owner stall cell opens its focused price edit", t => {
	const sent = [], f = uiFixture( command => sent.push( command ) );
	t.after( () => f.dispose() );
	const item = {
		slot: 13,
		refObjId: 1,
		typeFlags: 0x6c,
		quantity: 20,
		plus: 0,
		durability: 0,
		variance: "0",
		magic: [],
		name: "Potion",
		icon: "item/etc/hp_potion_01.ddj"
	};
	Object.assign( f.state.gameplay, {
		inventory: [ item ],
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		stall: { ...emptyStall(), phase: "owner", owner: 1 }
	} );
	let now = 0, frame;
	const draw = () => {
		for ( let i = 0; i < 10; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
		assert.ok( frame );
		return frame;
	};
	const control = id => frame.controls.find( row => row.id === id );
	const drop = ( x, y ) => {
		f.ui.event( { kind: "drag", id: "slot:13", dx: 0, dy: 0 } );
		f.ui.event( { kind: "drag-end", id: "slot:13", x, y } );
		return draw();
	};
	draw();
	const cell = defined( control( "stall-slot:5" ) );
	assert.deepEqual( cell.rect.slice( 2 ), [ 208, 44 ], "CIFStallSlot owns its whole backplate" );
	// The name/price rows, not the 32x32 icon.
	const promptFrame = drop( cell.rect[0] + 120, cell.rect[1] + 34 );
	// A drop on the cell's price area opens the price prompt.
	const price = defined( control( "stall-prompt-price" ), "the price prompt" );
	assert.equal( price.value, "" );
	assert.equal( control( "stall-prompt-quantity" )?.value, "20" );
	assert.equal( promptFrame?.focusRequest?.id, "stall-prompt-price", "5A1D9B focuses the price edit" );
	// 528920 mode 0xA (entry 52915C) falls into the tail at 52918F, which
	// captions the +0x800 button UIIT_CTL_STALL_REGISTER: a fresh
	// registration's price prompt confirms with Register.
	const okButton = defined( control( "stall-prompt-ok" ), "the register prompt's primary button" );
	assert.equal( okButton.label, "Register", "the register prompt's primary button reads Register" );
	const caret = (f.scenes.at( -1 )?.quads ?? []).find( quad =>
		quad.texture === "" && quad.rect[2] === 2 && quad.color.every( c => c === 1 ) &&
		quad.clip.every( ( value, i ) => value === price.rect[i] )
	);
	assert.ok( caret, "the focused empty price edit paints its caret" );
	assert.ok(
		caret.rect[0] >= price.rect[0] && caret.rect[0] + caret.rect[2] <= price.rect[0] + price.rect[2],
		"the caret stays inside the right-aligned price field"
	);
	f.ui.event( { kind: "edit", id: "stall-prompt-price", value: "123", start: 3, end: 3, composing: false } );
	draw();
	assert.equal( control( "stall-prompt-price" )?.value, "123", "typed digits land in the price" );
	f.ui.event( { kind: "activate", id: "stall-prompt-cancel" } );
	draw();
	// An occupied cell is never a drop target.
	Object.assign( f.state.gameplay, {
		stall: {
			...emptyStall(),
			phase: "owner",
			owner: 1,
			offers: [ { slot: 0, bagSlot: 13, quantity: 2, price: 12345, item: { ...item, quantity: 2 } } ]
		}
	} );
	draw();
	const occupied = defined( control( "stall-slot:0" ) );
	drop( occupied.rect[0] + 120, occupied.rect[1] + 34 );
	assert.equal( control( "stall-prompt-price" ), undefined, "an occupied cell refuses the drop" );
	// A visitor's stall refuses it too.
	Object.assign( f.state.gameplay, {
		stall: {
			...emptyStall(),
			phase: "visitor",
			owner: 2,
			open: true,
			offers: [ { slot: 0, bagSlot: 13, quantity: 2, price: 12345, item: { ...item, quantity: 2 } } ]
		}
	} );
	draw();
	const visiting = defined( control( "stall-slot:0" ) );
	drop( visiting.rect[0] + 120, visiting.rect[1] + 34 );
	assert.equal( control( "stall-prompt-price" ), undefined, "a visitor's stall refuses the drop" );
	assert.deepEqual( sent, [] );
});

test("the stall network page manager is the mall's: groups of four 20 pixel pages", async () => {
	const { pageManagerLayout } = await import( "../../src/engine/foundation/ui/item-mall-layout.ts" );
	// ifstallnetwork 80 (PAGE_MGR) at 80,582 385x26; 5ABE5B: InitializePages( 1, 4, 0x14 ).
	assert.deepEqual( pageManagerLayout( [ 80, 582, 385, 26 ], 0, 1 ), {
		first: 0,
		count: 1,
		pages: 1,
		x: 262,
		y: 588,
		width: 20,
		height: 14,
		left: 245,
		right: 299,
		previous: -4,
		next: 4
	} );
	// The sixth page of nine shows the second group, both ways open.
	const second = pageManagerLayout( [ 80, 582, 385, 26 ], 5, 9 );
	assert.equal( second.first, 4 );
	assert.equal( second.count, 4 );
	assert.equal( second.previous, 0 );
	assert.equal( second.next, 8 );
});

test("an open stall network combo shows twelve rows at the font height plus four", async () => {
	const { comboListLayout } = await import( "../../src/engine/foundation/ui/combo-box.ts" );
	const { STALL_COMBO_ROWS } = await import( "../../src/engine/foundation/ui/stall-network.ts" );
	assert.equal( STALL_COMBO_ROWS, 12 );
	// Fourteen large categories: a scroll bar, a list 20 narrower, the top clamped to the range.
	const long = comboListLayout( [ 100, 50, 96, 20 ], 14, STALL_COMBO_ROWS, 12, 5 );
	assert.deepEqual( long.popup, [ 100, 70, 96, 200 ] );
	assert.equal( long.first, 2 );
	assert.equal( long.range, 2 );
	assert.equal( long.rows.length, 12 );
	assert.deepEqual( long.rows[0], { index: 2, rect: [ 104, 74, 68, 16 ] } );
	assert.deepEqual( long.rows[11], { index: 13, rect: [ 104, 250, 68, 16 ] } );
	assert.deepEqual( long.track, [ 176, 90, 16, 144 ] );
	// Three medium categories: no scroll bar, the full width, the popup still twelve rows tall.
	const short = comboListLayout( [ 100, 50, 96, 20 ], 3, STALL_COMBO_ROWS, 12, 0 );
	assert.deepEqual( short.popup, [ 100, 70, 96, 200 ] );
	assert.equal( short.rows.length, 3 );
	assert.deepEqual( short.rows[2], { index: 2, rect: [ 104, 106, 88, 16 ] } );
	assert.equal( short.track, undefined );
});

/*
================
argb

A native 0xAARRGGBB colour as the renderer's [r, g, b, a].
================
*/
function argb( value ) {
	return [ (value >>> 16 & 255) / 255, (value >>> 8 & 255) / 255, (value & 255) / 255, (value >>> 24 & 255) / 255 ];
}

test("the stall network's combo rows hover pale yellow over a blue bar and press blue, as the original (#4403)", () => {
	// 536E20: CIFListCtrl_SetRowStateColors (523CD0) state 1 0xFFFFFF80 and
	// state 2 0xFF8080FF; CIFListCtrl_SetHoverBarColor (523D30) 0xFF8080FF.
	assert.deepEqual( [ ...POPUP_LIST_HOVER_TEXT ], argb( 0xFFFFFF80 ) );
	assert.deepEqual( [ ...POPUP_LIST_PRESSED_TEXT ], argb( 0xFF8080FF ) );
	assert.deepEqual( [ ...POPUP_LIST_HOVER_BAR ], argb( 0xFF8080FF ) );
	// The bar spans the row's client width at the text height, centred in
	// the pitch (font 12, pitch 16).
	assert.deepEqual( popupListRowBar( [ 104, 224, 92, 16 ], 12 ), [ 104, 226, 92, 12 ] );
});

test("an open stall network combo draws the hover bar behind the row under the cursor only (#4403)", () => {
	const fixture = uiFixture();
	try {
		let time = 0, published;
		const draw = () => {
			for ( let i = 0; i < 4; i++ ) published = fixture.ui.step( fixture.state, ++time * 100 ) ?? published;
			assert.equal( fixture.ui.stats().error, null );
			return defined( published );
		};
		fixture.state.gameplay.stall = /** @type {any} */ ({
			network: { open: true, rows: [], page: 0, pages: 1 }
		});
		draw();
		fixture.ui.event( { kind: "activate", id: "stall-net-combo:41" } );
		const opened = draw();
		const row = defined( opened.controls.find( c => c.id === "stall-net-choice:1" ) );
		const bars = () =>
			defined( fixture.scenes.at( -1 ) ).quads.filter( q =>
				q.texture === "" && q.color[0] === POPUP_LIST_HOVER_BAR[0] && q.color[2] === POPUP_LIST_HOVER_BAR[2] &&
				q.color[1] === POPUP_LIST_HOVER_BAR[1]
			);
		assert.equal( bars().length, 0, "no bar before the cursor is on a row" );
		fixture.ui.event( { kind: "hover", id: row.id } );
		draw();
		const drawn = bars();
		assert.equal( drawn.length, 1 );
		const [x, y, w, h] = defined( drawn[0] ).rect;
		assert.equal( x, row.rect[0] );
		assert.equal( w, row.rect[2] );
		assert.ok( y >= row.rect[1] && y + h <= row.rect[1] + row.rect[3], "inside the hovered row" );
	} finally {
		fixture.dispose();
	}
});
