/*
===========================================================================

stall-windows.test.mjs - what the stall windows and their page row draw

The personal stall, both looks of the stall network and the page-number row,
drawn with painters that only note what they are asked for: who may press
what, which lines and rows show, and what the caller gets back.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";
import { layout, node, painted, PLACED } from "../helpers/noted-paint.mjs";
const { drawPageManager } = await import( "../../src/engine/runtime/ui/hud/page-manager.ts" );
const { drawStallWindow } = await import( "../../src/engine/runtime/ui/hud/stall-window.ts" );
const { drawLaterStallNetworkWindow, drawStallNetworkWindow } = await import(
	"../../src/engine/runtime/ui/hud/stall-network-window.ts"
);
const { emptyStall } = await import( "../../src/engine/foundation/gameplay/stall.ts" );

const PRICE_COLUMN = 16;
const nodes = ( /** @type {number[]} */ ...ids ) => ids.map( id => node( id ) );
const named = ( /** @type {string} */ name, /** @type {number[]} */ rect ) => node( 0, { name, rect } );
const root = /** @type {any} */ (node( 1, { rect: [ 0, 0, 465, 500 ] } ));
const ids = ( /** @type {any} */ drawn ) => drawn.frame.controls.map( ( /** @type {any} */ c ) => c.id );
const item = ( /** @type {any} */ more = {} ) => ({ name: "Potion", icon: "potion", quantity: 1, ...more });

// ============================================================================
// The page row
// ============================================================================

const PAGES = layout( node( 1, { size: [ 16, 16 ] } ), node( 2 ), node( 10, { color: [ 1, 1, 1, 1 ] } ) );

/*
================
pageRow
================
*/
const pageRow = ( /** @type {number} */ page, /** @type {number} */ pages, /** @type {any} */ given = PAGES ) =>
	painted( ( frame, draw ) =>
		drawPageManager( frame, draw, {
			layout: given,
			rect: [ 80, 500, 385, 26 ],
			ox: 10,
			oy: 20,
			page,
			pages,
			prefix: "p:"
		} )
	);

test("the page row shows the group the page is in, with the current page lit", () => {
	const drawn = pageRow( 5, 9 );
	assert.deepEqual( ids( drawn ), [ "p:4", "p:5", "p:6", "p:7" ] );
	const written = drawn.calls.authoredText;
	assert.deepEqual( written.map( t => t.value ), [ "[", "]", "5", "6", "7", "8" ] );
	const lit = written.filter( t => t.fontStyle );
	assert.deepEqual( lit.map( t => t.value ), [ "6" ] );
	assert.notDeepEqual( lit[0].node.color, [ 1, 1, 1, 1 ] );
	assert.deepEqual( drawn.calls.authoredButton.map( b => b.id ), [ "p:0", "p:8" ] );
});

test("a page's number is pressed where it is written", () => {
	const drawn = pageRow( 0, 2 ), second = drawn.calls.authoredText.find( t => t.value === "2" );
	const [x, y, w, h] = second.node.rect;
	assert.deepEqual( drawn.control( "p:1" ).rect, [ x + 10, y + 20, w, h ] );
	assert.equal( drawn.calls.authoredButton, undefined, "one group has no arrows" );
});

test("no page row is drawn before its layout is there", () => {
	assert.deepEqual( pageRow( 0, 3, null ).calls, {} );
});

// ============================================================================
// The personal stall
// ============================================================================

// Two rows of chat and two of visitors, 15 pixels each.
const CHAT = layout(
	named( "GDR_CHAT_CHATMESSAGE", [ 0, 0, 200, 30 ] ),
	named( "GDR_CHAT_VSCROLL", [ 200, 0, 16, 30 ] ),
	named( "GDR_CHAT_INPUTBOX", [ 0, 30, 200, 20 ] ),
	named( "GDR_CHAT_OTHERUSER", [ 220, 0, 80, 30 ] ),
	named( "GDR_CHAT_USERVSCROLL", [ 300, 0, 16, 30 ] )
);
const said = ( /** @type {string} */ text ) => /** @type {const} */ ({
	kind: "chat",
	line: { channel: 9, name: "Bob", text, outgoing: false }
});

/*
================
stallWindow

A stall of player 2, seen by player 1, or their own with owner 1.
================
*/
function stallWindow( /** @type {any} */ state, /** @type {any} */ more = {} ) {
	const placed = /** @type {any[]} */ ([]), edits = /** @type {any[]} */ ([]);
	const entities = [ { gid: 2, kind: "player", name: "Keeper", titleText: "Fine goods" }, {
		gid: 3,
		kind: "player",
		name: "Alice"
	}, { gid: 4, kind: "monster", name: "Tiger" } ];
	const drawn = painted( ( frame, draw ) =>
		drawStallWindow(
			frame,
			draw,
			/** @type {any} */ ({
				state: { ...emptyStall(), phase: "visitor", owner: 2, title: "Mine", greeting: "Hello", ...state },
				root,
				page: layout( ...nodes( 3, 4, 5, 6, 10, 11, 12, 14, 15 ) ),
				chat: CHAT,
				cell: layout( ...nodes( 1, 2, 3, 4, 5 ) ),
				entities,
				localGid: 1,
				character: "Me",
				messages: [],
				chatOffset: 0,
				draft: "typing",
				itemSlots: { iconPath: ( /** @type {any} */ icon ) => icon ?? null },
				copy: ( /** @type {string} */ key ) => key,
				placeMembers: ( /** @type {any} */ place ) => {
					placed.push( place );
					return place.range;
				},
				edit: ( /** @type {any} */ spec ) => edits.push( spec ),
				...more
			})
		)
	);
	const lines = drawn.frame.quads.filter( ( /** @type {any} */ q ) => q.value !== undefined );
	return { ...drawn, placed, edits, lines: lines.map( ( /** @type {any} */ q ) => q.value ) };
}

const OFFER = { slot: 3, bagSlot: 20, quantity: 5, price: 12345, item: item() };

test("an owner changes the stall while it is closed and only closes it while it is open", () => {
	const closed = stallWindow( { phase: "owner", owner: 1, offers: [ OFFER ] } );
	const open = stallWindow( { phase: "owner", owner: 1, offers: [ OFFER ], open: true } );
	const pick = ( /** @type {any} */ c ) => [ c.disabled, c.draggable, c.carry ];
	assert.deepEqual( pick( closed.control( "stall-slot:3" ) ), [ false, true, true ] );
	assert.deepEqual( pick( closed.control( "stall-slot:4" ) ), [ false, false, false ], "takes a dropped item" );
	assert.deepEqual( pick( open.control( "stall-slot:3" ) ), [ false, false, false ] );
	assert.deepEqual( pick( open.control( "stall-slot:4" ) ), [ true, false, false ] );
	const buttons = ( /** @type {any} */ drawn ) =>
		drawn.calls.authoredButton.map( ( /** @type {any} */ b ) => [ b.id, !!b.disabled ] );
	assert.deepEqual( buttons( closed ), [
		[ "stall-change-title", false ],
		[ "stall-change-greeting", false ],
		[ "stall-modify:3", false ]
	] );
	assert.deepEqual( buttons( open ), [
		[ "stall-change-title", true ],
		[ "stall-change-greeting", false ],
		[ "stall-modify:3", true ]
	] );
	assert.equal( closed.calls.authoredLabeledButton[0].caption, "UIIT_STT_START_STALL" );
	assert.equal( open.calls.authoredLabeledButton[0].caption, "UIIT_STT_END_STALL" );
	assert.equal( closed.calls.nativeFrame[0].closeId, "stall-close" );
	assert.equal( closed.texts[10], "Mine" );
});

test("a visitor reads the keeper's title and may only pick what is offered", () => {
	const drawn = stallWindow( { offers: [ OFFER ] } );
	assert.equal( drawn.texts[10], "Fine goods" );
	assert.equal( drawn.texts[11], "Hello" );
	assert.equal( drawn.calls.nativeFrame[0].closeId, "stall-leave" );
	assert.equal( drawn.calls.authoredLabeledButton, undefined );
	assert.equal( drawn.control( "stall-slot:3" ).disabled, false );
	assert.equal( drawn.control( "stall-slot:4" ).disabled, true );
	const shade = ( /** @type {any} */ of ) =>
		of.calls.image.find( ( /** @type {any} */ i ) => i.path === "potion" ).color[3];
	assert.equal( shade( drawn ), 128 / 255, "the goods of a closed stall are faded" );
	assert.equal( shade( stallWindow( { offers: [ OFFER ], open: true } ) ), 1 );
});

test("a cell writes the offer's own amount and price", () => {
	const drawn = stallWindow( { offers: [ OFFER ] } );
	const written = drawn.calls.authoredText.map( t => t.value );
	assert.ok( written.includes( "5 UIIT_STT_UNIT" ) && written.includes( "12,345 UIIT_STT_GOLD" ), String( written ) );
	assert.deepEqual( drawn.calls.itemCount, [ { item: OFFER.item, r: defined( drawn.calls.itemEffects )[0].r } ] );
	const bare = stallWindow( { offers: [ { ...OFFER, item: item( { icon: undefined } ) } ] } );
	assert.equal( bare.calls.itemCount, undefined, "no count without a picture" );
});

test("the ten cells stand in two columns on the display", () => {
	const drawn = stallWindow( {} ),
		at = ( /** @type {number} */ slot ) => drawn.control( "stall-slot:" + slot ).rect.slice( 0, 2 );
	assert.equal( ids( drawn ).filter( ( /** @type {string} */ id ) => id.startsWith( "stall-slot:" ) ).length, 10 );
	// The display (12) starts at 12, 0; the first cell 6 further in.
	const [left, top] = [ defined( PLACED[0] ) + 18, defined( PLACED[1] ) + 6 ];
	assert.deepEqual( at( 0 ), [ left, top ] );
	assert.deepEqual( at( 1 ), [ left + 206, top ] );
	assert.deepEqual( at( 9 ), [ left + 206, top + 4 * 41 ] );
});

test("the chat shows its newest lines at the bottom, or the older ones scrolled to", () => {
	const messages = [ said( "one" ), said( "two" ), said( "three" ) ];
	assert.deepEqual( stallWindow( {}, { messages } ).lines.slice( 0, 2 ), [ "Bob:two", "Bob:three" ] );
	assert.deepEqual( stallWindow( {}, { messages, chatOffset: 1 } ).lines.slice( 0, 2 ), [ "Bob:one", "Bob:two" ] );
	const single = stallWindow( {}, { messages: messages.slice( 0, 1 ) } );
	assert.equal(
		single.frame.quads.find( ( /** @type {any} */ q ) => q.value === "Bob:one" ).rect[1],
		PLACED[1] + 15
	);
	assert.deepEqual( stallWindow( {}, { messages } ).result?.range, 1 );
	assert.deepEqual( single.result?.range, 0 );
	assert.deepEqual( single.edits.map( e => [ e.id, e.value, e.maxLength ] ), [ [
		"stall-chat-text",
		"typing",
		100
	] ] );
});

test("the visitors are the keeper, everybody whose name is known, then the player", () => {
	const tall = layout(
		...Object.values( CHAT ).map( n => n.rect[1] ? n : { ...n, rect: [ ...n.rect.slice( 0, 3 ), 150 ] } )
	);
	const names = ( /** @type {any} */ state ) => stallWindow( state, { chat: tall } ).lines;
	assert.deepEqual( names( { visitors: [ 3, 99, 4, 3 ] } ), [ "Keeper", "Alice", "Me" ] );
	assert.deepEqual( names( { phase: "owner", owner: 1, visitors: [ 3 ] } ), [ "Me", "Alice" ] );
});

test("the visitor list asks its owner where it stands after telling it the size", () => {
	const top = stallWindow( { visitors: [ 3 ] } ), end = stallWindow( { visitors: [ 3 ] }, { placeMembers: () => 0 } );
	assert.deepEqual( top.placed.map( p => [ p.range, p.travel ] ), [ [ 1, 30 ] ] );
	assert.deepEqual( top.lines, [ "Keeper", "Alice" ] );
	assert.deepEqual( end.lines, [ "Alice", "Me" ] );
});

// ============================================================================
// The stall network
// ============================================================================

const ROOTS = [ { label: "Weapons", children: [ { label: "Swords", degrees: 9, children: [] } ] } ];
const DRAFT = { large: -1, medium: -1, degree: 0, combo: 0, comboFirst: 0, row: -1, sort: "number", ascending: true };
const row = ( /** @type {string} */ name, /** @type {bigint} */ price ) => ({
	item: item( { name } ),
	owner: 9,
	slot: 0,
	quantity: 2,
	price,
	serial: 1n
});

/*
================
networkView
================
*/
const networkView = (
	/** @type {any} */ network,
	/** @type {any} */ draft = {},
	/** @type {any} */ more = {}
) => /** @type {any} */ ({
	network: { open: true, rows: [], pages: 0, page: 0, category: 0, buying: null, ...network },
	draft: { ...DRAFT, ...draft },
	roots: ROOTS,
	searchReady: true,
	gold: 5000000,
	pageManager: PAGES,
	itemSlots: { iconPath: ( /** @type {any} */ icon ) => icon ?? null },
	lineHeight: 12,
	copy: ( /** @type {string} */ key ) => key,
	...more
});

/*
================
classic
================
*/
function classic( /** @type {any} */ network, /** @type {any} */ draft = {}, /** @type {any} */ more = {} ) {
	const page = layout(
		...nodes( 41, 42, 43, 44, 45, 46, 47, 50, 51, 52, 53, 55, 60, 61, 62, 63, 64, 65, 80 ),
		...Array.from( { length: 15 }, ( _, i ) => node( 100 + i, { rect: [ 20, 100 + i * 30, 600, 30 ] } ) )
	);
	const cell = layout( ...nodes( 11, 12, 13, 14, 15, PRICE_COLUMN ) );
	return painted( ( frame, draw ) =>
		drawStallNetworkWindow( frame, draw, networkView( network, draft, more ), { root, page, cell } )
	);
}

/*
================
later

The later window over a view that notes what it is given.
================
*/
function later( /** @type {any} */ network, /** @type {any} */ draft = {}, /** @type {any} */ more = {} ) {
	/** @type {any} */ let given;
	const view = {
		draw( /** @type {any} */ _, /** @type {any} */ input ) {
			given = input;
			const icons = input.rows.map( ( /** @type {any} */ __, /** @type {number} */ i ) => [ i, 0, 32, 32 ] );
			return {
				combos: [ [ 0, 0, 90, 20 ], [ 100, 0, 90, 20 ], [ 200, 0, 90, 20 ] ],
				page: [ 0, 500, 385, 26 ],
				icons
			};
		}
	};
	const drawn = painted( ( frame, draw ) =>
		drawLaterStallNetworkWindow(
			frame,
			draw,
			networkView( network, draft, more ),
			/** @type {any} */ ({ layout: { root }, views: { view: () => view } })
		)
	);
	return { ...drawn, given };
}

const disabled = ( /** @type {any} */ drawn, /** @type {string} */ id ) =>
	drawn.calls.authoredLabeledButton.find( ( /** @type {any} */ b ) => b.id === id ).disabled;

test("a search needs its middle category and the wait since the last one to be over", () => {
	const chosen = { large: 0, medium: 0 };
	for (
		const [draft, searchReady, off]
			of /** @type {const} */ ([ [ {}, true, true ], [ chosen, true, false ], [ chosen, false, true ] ])
	) {
		assert.equal( disabled( classic( {}, draft, { searchReady } ), "stall-net-search" ), off );
		assert.equal( later( {}, draft, { searchReady } ).given.searchDisabled, off );
	}
});

test("buying needs a chosen row and no purchase on its way", () => {
	for (
		const [chosen, buying, off] of /** @type {const} */ ([ [ -1, null, true ], [ 0, null, false ], [ 0, 0, true ] ])
	) {
		const network = { rows: [ row( "a", 1n ) ], buying };
		assert.equal( disabled( classic( network, { row: chosen } ), "stall-net-buy" ), off );
		assert.equal( later( network, { row: chosen } ).given.buyDisabled, off );
	}
});

test("the rows stand in the chosen order and keep the server's number and id", () => {
	const network = { rows: [ row( "b", 30n ), row( "a", 1000000n ) ], page: 2, pages: 3 };
	const drawn = classic( network, { sort: "name", row: 1 } );
	const rows = ids( drawn ).filter( ( /** @type {string} */ id ) => /^stall-net-(row|item):/.test( id ) );
	assert.deepEqual( rows, [ "stall-net-row:1", "stall-net-item:1", "stall-net-row:0", "stall-net-item:0" ] );
	assert.deepEqual( drawn.control( "stall-net-row:1" ).rect, [
		defined( PLACED[0] ) + 20,
		defined( PLACED[1] ) + 100,
		600,
		30
	] );
	assert.equal( drawn.control( "stall-net-row:1" ).selected, true );
	assert.equal( drawn.control( "stall-net-row:0" ).selected, false );
	const column = ( /** @type {number} */ id ) =>
		drawn.calls.authoredText.filter( t => t.node.id === id ).map( t => t.value );
	assert.deepEqual( column( 11 ), [ "32", "31" ] );
	assert.deepEqual( column( PRICE_COLUMN ), [ "1,000,000", "30" ] );
	const twin = later( network, { sort: "name", row: 1 } );
	assert.deepEqual(
		twin.given.rows.map( ( /** @type {any} */ r ) => [ r.index, r.number, r.name, r.price, r.selected ] ),
		[
			[ 1, "32", "a", "1,000,000", true ],
			[ 0, "31", "b", "30", false ]
		]
	);
	assert.deepEqual( twin.control( "stall-net-item:0" ).rect, [ 1, 0, 32, 32 ] );
});

test("a window shows fifteen results and no page row before the first answer", () => {
	const rows = Array.from( { length: 20 }, () => row( "a", 1n ) );
	for ( const draw of [ classic, later ] ) {
		const shown = ( /** @type {any} */ network, /** @type {string} */ prefix ) =>
			ids( draw( network ) ).filter( ( /** @type {string} */ id ) => id.startsWith( prefix ) ).length;
		assert.equal( shown( { rows, pages: 2 }, "stall-net-item:" ), 15 );
		assert.equal( shown( { rows, pages: 2 }, "stall-net-page:" ), 2 );
		assert.equal( shown( {}, "stall-net-page:" ), 0 );
	}
});

test("only the open category list drops down, and tells how far it scrolls", () => {
	const roots = [ { ...ROOTS[0], children: [ { label: "Swords", degrees: 14, children: [] } ] } ];
	for ( const draw of [ classic, later ] ) {
		const open = draw( {}, { large: 0, medium: 0, combo: 43 }, { roots } );
		// Any degree and the fourteen, twelve at a time.
		assert.equal( open.result, 3 );
		assert.equal(
			ids( open ).filter( ( /** @type {string} */ id ) => id.startsWith( "stall-net-choice:" ) ).length,
			12
		);
		const scrolled = draw( {}, { large: 0, medium: 0, combo: 43, comboFirst: 2 }, { roots } );
		assert.ok( scrolled.control( "stall-net-choice:2" ) && !scrolled.control( "stall-net-choice:1" ) );
		assert.equal( draw( {}, {}, { roots } ).result, null );
		assert.equal( draw( {}, { combo: 43 }, { roots } ).result, null, "nothing to choose a degree of" );
		const combos = open.calls.comboBox.map( ( /** @type {any} */ c ) => [ c.id, c.value, c.disabled ] );
		assert.deepEqual( combos, [
			[ "stall-net-combo:41", "Weapons", false ],
			[ "stall-net-combo:42", "Swords", false ],
			[ "stall-net-combo:43", "UIIT_CTL_WARENETWORK_SCAN_END", false ]
		] );
	}
});
