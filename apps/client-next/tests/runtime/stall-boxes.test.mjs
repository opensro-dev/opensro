/*
===========================================================================

stall-boxes.test.mjs - which box the stall windows ask in, and what it shows

Every prompt of hud/stall-boxes.ts, drawn with painters that only note what
they are asked for: the seller's price entry, the visitor's purchase, the
network's questions and the two texts.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import "../helpers/native-source-loader.mjs";
import { layout, node, painted } from "../helpers/noted-paint.mjs";
const { drawStallBox } = await import( "../../src/engine/runtime/ui/hud/stall-boxes.ts" );
const { emptyStall } = await import( "../../src/engine/foundation/gameplay/stall.ts" );

// MsgBoxStoreMoney's numbered controls, and one more the page draws itself.
const PAGE = layout( ...[ 1, 2, 3, 5, 7, 8, 9, 11, 12, 215, 216 ].map( id => node( id ) ) );
// The box is centred on the noted frame's 1600x900.
const BOX = [ (1600 - 308) / 2, (900 - 148) / 2 ];
const item = ( /** @type {string} */ name ) => ({ name, icon: name.toLowerCase(), quantity: 1, slot: 13 });
const PRICE = { kind: "price", slot: 0, bagSlot: 13, carried: 9, quantity: "4", price: "70", modify: false };
const LATER = { root: { rect: [ 0, 0, 454, 192 ] } };

// The network's one listing.
const LISTED = { slot: 0, owner: 2, serial: 1n, quantity: 6, price: 8000n, item: item( "Shield" ) };

/*
================
asked

Draws one prompt over a stall that offers a Sword and a network that lists a
Shield, with a Potion in the bag. more replaces any part of the view.
================
*/
function asked( /** @type {any} */ prompt, /** @type {any} */ more = {} ) {
	/** @type {any[]} */ const boxes = [], /** @type {any[]} */ texts = [], /** @type {any[]} */ edits = [];
	const stall = {
		...emptyStall(),
		offers: [ { slot: 0, bagSlot: 20, quantity: 5, price: 900, item: item( "Sword" ) } ]
	};
	const rows = [ LISTED ];
	const view = {
		prompt,
		stall: { ...stall, network: { ...stall.network, rows, buying: more.buying ?? null } },
		inventory: [ item( "Potion" ) ],
		page: PAGE,
		slots: { iconPath: ( /** @type {any} */ icon ) => icon ?? null },
		priceLength: 10,
		textLimits: { title: 40, greeting: 64 },
		later: null,
		ask: ( /** @type {any} */ box ) => boxes.push( box ),
		insert: ( /** @type {any} */ box ) => texts.push( box ),
		edit: ( /** @type {any} */ spec ) => edits.push( spec ),
		...more
	};
	const copy = more.copy ?? (( /** @type {string} */ key ) => key);
	const drawn = painted( ( frame, draw ) => drawStallBox( { ...frame, copy }, draw, /** @type {any} */ (view) ) );
	const values = drawn.frame.quads.map( ( /** @type {any} */ quad ) => quad.value );
	return { ...drawn, boxes, texts, edits, values };
}
const captions = ( /** @type {any} */ drawn ) =>
	drawn.calls.authoredLabeledButton.map( ( /** @type {any} */ b ) => [ b.id, b.caption ] );

test("the seller types a count and a price for the item from the bag", () => {
	const drawn = asked( PRICE );
	assert.equal( drawn.calls.messageChrome[0][1], "UIIT_STT_CONFIRM_BOX" );
	assert.deepEqual( drawn.calls.messageChrome[0][0].frame, [ ...BOX, 308, 148 ] );
	assert.deepEqual( drawn.values, [ "Potion" ] );
	assert.deepEqual( drawn.calls.image.map( i => i.path ), [ "potion" ] );
	assert.deepEqual( drawn.edits.map( e => [ e.id, e.node.id, e.value, e.maxLength, e.ox, e.oy ] ), [
		[ "stall-prompt-quantity", 3, "4", 5, ...BOX ],
		[ "stall-prompt-price", 11, "70", 10, ...BOX ]
	] );
	assert.deepEqual( captions( drawn ), [
		[ "stall-prompt-ok", "UIIT_CTL_STALL_REGISTER" ],
		[ "stall-prompt-cancel", "UIIT_CTL_CANCEL" ]
	] );
});

test("a changed offer shows the offered item and registers it again", () => {
	const drawn = asked( { ...PRICE, modify: true } );
	assert.deepEqual( drawn.values, [ "Sword" ] );
	assert.equal( drawn.edits.length, 2 );
	assert.equal( captions( drawn )[0][1], "UIIT_CTL_STALL_REGISTER" );
});

test("a purchase only shows the count and the price", () => {
	const drawn = asked( { kind: "buy", slot: 0 } );
	assert.equal( drawn.calls.messageChrome[0][1], "UIIT_STT_AGREEMENT_BOX" );
	assert.deepEqual( drawn.values, [ "Sword", "5", "900" ] );
	assert.deepEqual( drawn.edits, [] );
	assert.deepEqual( captions( drawn )[0], [ "stall-prompt-ok", "UIIT_STT_BUY" ] );
	const [, count, price] = drawn.frame.quads;
	assert.deepEqual( [ count.rect[0], price.rect[0] ], [ BOX[0] + 3, BOX[0] + 11 ], "each in its own field" );
});

test("the hidden name and message controls stay out of the item box", () => {
	const drawn = asked( PRICE ), page = drawn.calls.nativePage[0];
	assert.deepEqual( Object.values( PAGE ).map( n => n.id ).filter( id => !page.exclude.includes( id ) ), [ 5 ] );
	assert.deepEqual( drawn.calls.authoredImage.map( i => i.node.id ), [ 1, 3 ] );
	assert.deepEqual( drawn.calls.authoredChrome.map( c => c.node.id ), [ 7, 8 ] );
});

test("an item that has left leaves an empty box", () => {
	const drawn = asked( PRICE, { inventory: [] } );
	assert.deepEqual( drawn.values, [ "" ] );
	assert.equal( drawn.calls.image, undefined );
	assert.deepEqual( asked( { kind: "buy", slot: 7 } ).values, [ "", "0", "0" ] );
});

test("the network asks in words before a stall is listed and before a purchase", () => {
	const [listing] = asked( { kind: "register" } ).boxes;
	assert.deepEqual( listing.lines.map( ( /** @type {string} */ line ) => line.slice( -2 ) ), [ "01", "02", "03" ] );
	assert.equal( listing.yesDisabled, false );
	const copy = "UIIT_MSG_WARENETWORK_BUY_CONFIRM";
	const [purchase] = asked( { kind: "network-buy", row: 0 } ).boxes;
	assert.deepEqual( purchase.lines, [ copy, "8000" ] );
	assert.deepEqual( [ purchase.yes, purchase.no ], [ "stall-prompt-ok", "stall-prompt-cancel" ] );
	const [worded] = asked( { kind: "network-buy", row: 0 }, { copy: () => "Buy %s x%d?" } ).boxes;
	assert.equal( worded.lines[0], "Buy Shield x6?" );
	assert.equal( asked( { kind: "network-buy", row: 0 }, { buying: LISTED } ).boxes[0].yesDisabled, true );
	assert.deepEqual( asked( { kind: "network-buy", row: 9 } ).boxes[0].lines, [ copy, "" ] );
});

test("the later look asks for a network purchase in its own box", () => {
	/** @type {any[]} */ const drawnAt = [];
	const laterViews = {
		buy: () => ({
			draw: ( /** @type {any} */ _, /** @type {any} */ input ) => {
				drawnAt.push( input );
				return [ 1, 2, 32, 32 ];
			}
		})
	};
	const drawn = asked( { kind: "network-buy", row: 0 }, { later: LATER, laterViews, buying: LISTED } );
	const [{ x, y, name, quantity, buyDisabled }] = drawnAt;
	assert.deepEqual( [ x, y ], [ (1600 - 454) / 2, (900 - 192) / 2 ] );
	assert.deepEqual( [ name, quantity, buyDisabled ], [ "Shield", "6", true ] );
	assert.deepEqual( drawn.calls.image.map( i => [ i.r, i.path ] ), [ [ [ 1, 2, 32, 32 ], "shield" ] ] );
	assert.deepEqual( drawn.boxes, [], "not in the message box too" );
	assert.equal( asked( { kind: "network-buy", row: 9 }, { later: LATER, laterViews } ).calls.image, undefined );
});

test("the stall's name and its greeting are typed in one box of two sizes", () => {
	const [title] = asked( { kind: "title", text: "Mine" } ).texts;
	const [greeting] = asked( { kind: "greeting", text: "Hello" } ).texts;
	assert.deepEqual( [ title.mode, title.value, title.limit, title.prompt ], [
		0,
		"Mine",
		40,
		"UIIT_STT_INSERT_STALL_NAME"
	] );
	assert.deepEqual( [ greeting.mode, greeting.value, greeting.limit, greeting.prompt ], [
		1,
		"Hello",
		64,
		"UIIT_STT_INSERT_OWNER_MESSAGE"
	] );
	assert.deepEqual( [ title.id, title.buttons ], [ "stall-prompt-text", [
		"stall-prompt-ok",
		"stall-prompt-cancel"
	] ] );
});
