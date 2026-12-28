/*
===========================================================================

shop-dialog.test.mjs - the store's buy, sell, buyback and transport questions

Each question runs with painters that only note what they are asked to draw.
A purchase grows with its currencies and lets the player type a count within
the stock's limit. A sale names its price, a bound item is destroyed instead,
a buyback shows a fixed count, and a pending trade locks every answer. A drag
moves the box from where it is drawn.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";
import { layout, LETTER_WIDTH, node, painted } from "../helpers/noted-paint.mjs";
const { draggedShopDialog, drawShopDialog, drawTransportSale, shopDialogBox } = await import(
	"../../src/engine/runtime/ui/hud/shop-dialog.ts"
);
const { merchantSelection } = await import( "../../src/engine/foundation/ui/merchant.ts" );

const NPC = 17, GOLD = 1, HONOR = 32, PRICE_ROW = 22;
const SCREEN = { width: 1600, height: 900 };
const CONFIRM = "GDR_MBS_CONFIRM_", BUY = "GDR_ITEMMALL_CONFIRM_";
// The authored text ids the assertions read.
const NAME = 1, TOTAL = 2, COUNT = 3, AMOUNT = 20, UNIT = 22;
const STYLE = { hAlign: 0, vAlign: 0, fontIndex: 0, color: [ 1, 1, 1, 1 ] };

const named = ( id, name ) => node( id, { ...STYLE, name } );
const shared = prefix => [
	named( NAME, prefix + "EDIT_ITEM_NAME" ),
	named( COUNT, prefix + "EDIT_COUNT" ),
	named( 4, prefix + "BUY_ITEM_ICON" ),
	named( 5, prefix + "SPINBTN_UP" ),
	named( 6, prefix + "SPINBTN_DOWN" )
];
const WINDOWS = {
	ifmessagebox: layout(
		...shared( CONFIRM ),
		named( TOTAL, CONFIRM + "EDIT_PRICE" ),
		...[ "STA_PRICE", "STA_GOLD", "STA_COUNT", "BTN_SELL", "BTN_CANCEL" ].map( ( name, i ) =>
			named( 7 + i, CONFIRM + name )
		)
	),
	ifitemmallconfirmbuy: layout(
		...shared( BUY ),
		...[ "BUY_TITLE", "STA_COUNT", "BTN_BUY", "BTN_CANCEL" ].map( ( name, i ) => named( 12 + i, BUY + name ) )
	)
};
const PRICE_ROW_PAGE = layout(
	named( AMOUNT, BUY + "EDIT" ),
	named( 21, BUY + "STA_1" ),
	named( UNIT, BUY + "STA_2" )
);

const item = ( slot, more = {} ) => ({
	slot,
	refObjId: 60 + slot,
	name: "Item " + slot,
	icon: "icon-" + slot,
	typeFlags: 0x8ec,
	quantity: 4,
	plus: 0,
	durability: 0,
	variance: "0",
	magic: [],
	...more
});
// A stack whose sale the player may split, one sold whole, and a bound one.
const ARROWS = item( 13, { typeFlags: 0x86c, quantity: 200 } ), BLADE = item( 14, { typeFlags: 0x32c, quantity: 1 } );
const BOUND = item( 15, { quantity: 1, binding: "character" } );
const saleOf = ( row, more ) => ({
	slot: row.slot,
	refObjId: row.refObjId,
	quantity: row.quantity,
	price: "15",
	...more
});
const SHOP = {
	npc: NPC,
	name: "Merchant",
	offers: [
		{ tab: 0, slot: 0, refObjId: 62, name: "Arrow", price: "20", maxStack: 250, purchaseLimit: 5 },
		{
			tab: 0,
			slot: 1,
			refObjId: 90,
			name: "Arms",
			price: "300",
			maxStack: 5,
			prices: [ { currency: GOLD, amount: "300" }, { currency: HONOR, amount: "7" } ]
		}
	],
	buyback: [ { index: 0, id: 9, refObjId: 63, name: "Sold", quantity: 37, price: "1234567", plus: 0 } ]
};
const QUOTES = [ saleOf( ARROWS ), saleOf( BLADE ), saleOf( BOUND, { price: "0", disposal: "free" } ) ];
const CURSOR = { focused: true, selection: [ 1, 2 ], caretVisible: true };

/*
================
question

A question about the row at index, or the bag slot of a sale. game replaces
parts of the character.
================
*/
function question( kind, index, game = {} ) {
	const world = /** @type {any} */ ({
		target: NPC,
		inventory: [ ARROWS, BLADE, BOUND ],
		progression: { gold: "1000" },
		...game
	});
	return {
		game: world,
		shop: /** @type {any} */ ({ ...SHOP, saleQuotes: QUOTES }),
		choice: merchantSelection( kind, index, /** @type {any} */ (SHOP), world.inventory ),
		count: "1",
		position: null
	};
}

/*
================
asked

The question, drawn. more replaces parts of the view.
================
*/
function asked( kind, index, more = {}, game = {} ) {
	return painted( ( frame, draw ) =>
		drawShopDialog( frame, draw, {
			...question( kind, index, game ),
			windows: WINDOWS,
			priceRow: () => PRICE_ROW_PAGE,
			cursor: { focused: false, selection: [], caretVisible: true },
			iconPath: icon => icon ?? null,
			...more
		} )
	);
}

const button = ( shown, id ) => defined( shown.calls.authoredLabeledButton.find( b => b.id === id ) );
const arrow = ( shown, id ) => defined( shown.calls.authoredButton.find( b => b.id === id ) );
const rowsOf = ( shown, id ) => shown.calls.authoredText.filter( t => t.node.id === id );

test("a purchase shows one gold row and offers Buy and Cancel", () => {
	const shown = asked( "buy", 0, { count: "3" } );
	assert.equal( shown.texts[NAME], "Arrow" );
	assert.deepEqual( rowsOf( shown, AMOUNT ).map( t => t.value ), [ "60" ] );
	assert.equal( button( shown, "shop-trade" ).caption, "UIIT_STT_BUY" );
	assert.equal( button( shown, "shop-trade" ).disabled, false );
	assert.equal( button( shown, "shop-cancel" ).disabled, false );
	assert.equal( shown.control( "shop-dialog-drag" ).draggable, true );
});

test("under Activity Honor a package has a row per currency and a taller box", () => {
	const single = asked( "buy", 1 ), both = asked( "buy", 1, { count: "2" }, { activityHonor: true } );
	assert.equal( rowsOf( single, AMOUNT ).length, 1 );
	const rows = rowsOf( both, AMOUNT );
	assert.deepEqual( rows.map( t => t.value ), [ "600", "14" ] );
	assert.equal( rows[1].oy - rows[0].oy, PRICE_ROW );
	assert.equal( rowsOf( both, UNIT )[1].value, "HP" );
	const height = shown => shown.calls.messageChrome[0][0].frame[3];
	const fill = shown => shown.calls.messageChrome[0][0].background[3];
	assert.equal( height( both ) - height( single ), PRICE_ROW );
	assert.equal( fill( both ) - fill( single ), PRICE_ROW );
	const buttonY = shown => button( shown, "shop-trade" ).node.rect[1];
	assert.equal( buttonY( both ) - buttonY( single ), PRICE_ROW );
});

test("the count stays between one and the offer's limit", () => {
	const refused = count => {
		const shown = asked( "buy", 0, { count } );
		return [ "up", "down" ].map( way => arrow( shown, "shop-quantity-" + way ).disabled );
	};
	assert.deepEqual( refused( "1" ), [ false, true ] );
	assert.deepEqual( refused( "4" ), [ false, false ] );
	assert.deepEqual( refused( "5" ), [ true, false ] );
	assert.equal( button( asked( "buy", 0, { count: "6" } ), "shop-trade" ).disabled, true );
	assert.equal( button( asked( "buy", 0, { count: "" } ), "shop-trade" ).disabled, true );
});

test("a purchase the gold does not cover cannot be confirmed", () => {
	const poor = asked( "buy", 0, { count: "3" }, { progression: { gold: "59" } } );
	assert.equal( button( poor, "shop-trade" ).disabled, true );
	assert.equal( button( poor, "shop-cancel" ).disabled, false );
});

test("typing shows the selection and the caret where the text is", () => {
	const shown = asked( "buy", 0, { count: "123", cursor: CURSOR } );
	const [selected, caret] = shown.calls.rect.map( r => r.r );
	const text = shown.frame.quads.find( q => q.value === "123" ).rect;
	assert.deepEqual( [ selected[0] - text[0], selected[2] ], [ LETTER_WIDTH, LETTER_WIDTH ] );
	assert.equal( caret[0] - text[0], 2 * LETTER_WIDTH );
	assert.equal( asked( "buy", 0, { count: "123" } ).calls.rect, undefined );
	const between = asked( "buy", 0, { count: "123", cursor: { ...CURSOR, caretVisible: false } } );
	assert.equal( between.calls.rect.length, 1 );
});

test("a sale names its total and only a splittable stack takes a count", () => {
	const arrows = asked( "sell", ARROWS.slot, { count: "10" } ), blade = asked( "sell", BLADE.slot );
	assert.equal( arrows.texts[TOTAL], "150" );
	assert.equal( blade.texts[TOTAL], "15" );
	assert.equal( button( arrows, "shop-trade" ).caption, "UIIT_STT_SELL" );
	assert.ok( arrows.control( "shop-quantity" ) );
	assert.equal( blade.control( "shop-quantity" ), undefined );
	assert.equal( blade.calls.authoredButton, undefined );
	assert.ok( blade.frame.quads.some( q => q.value === "1" ), "a fixed count is still shown" );
});

test("an item that can only be disposed of is destroyed, not sold", () => {
	assert.equal( button( asked( "sell", BOUND.slot ), "shop-trade" ).caption, "Destroy" );
});

test("a buyback shows the whole sold stack, not the typed count", () => {
	const shown = asked( "buyback", 0, { count: "1" }, { progression: { gold: "2000000" } } );
	assert.equal( shown.texts[TOTAL], "1,234,567" );
	assert.ok( shown.frame.quads.some( q => q.value === "37" ) );
	assert.equal( button( shown, "shop-trade" ).caption, "UIIT_STT_RE_BUY_OBJECT" );
	assert.equal( button( shown, "shop-trade" ).disabled, false );
});

test("a pending trade locks the count and both answers", () => {
	const shown = asked( "buy", 0, { count: "3", cursor: CURSOR }, { inventoryPending: { kind: "buy" } } );
	for ( const id of [ "shop-trade", "shop-cancel" ] ) assert.equal( button( shown, id ).disabled, true );
	for ( const way of [ "up", "down" ] ) assert.equal( arrow( shown, "shop-quantity-" + way ).disabled, true );
	assert.equal( shown.control( "shop-quantity" ).disabled, true );
	assert.equal( shown.calls.rect, undefined, "no caret while locked" );
});

test("the answer waits while another target is selected", () => {
	assert.equal( button( asked( "buy", 0, {}, { target: NPC + 1 } ), "shop-trade" ).disabled, true );
});

test("the box goes where it was dragged and stays on the screen", () => {
	const sale = question( "sell", BLADE.slot );
	assert.deepEqual( shopDialogBox( SCREEN, { ...sale, position: [ 40, 60 ] } ).frame.slice( 0, 2 ), [ 40, 60 ] );
	const [x, y, width, height] = shopDialogBox( SCREEN, { ...sale, position: [ 9000, 9000 ] } ).frame;
	assert.deepEqual( [ x + width, y + height ], [ SCREEN.width, SCREEN.height ] );
	const shown = asked( "buy", 0, { position: [ 40, 60 ] } );
	assert.deepEqual( shown.calls.messageChrome[0][0].frame.slice( 0, 2 ), [ 40, 60 ] );
});

// A box with two prices used to be measured without its second row, so the
// first drag dropped it 11 pixels and the bottom edge held on to it.
test("a drag moves the box from where it is drawn, with one price or two", () => {
	for ( const activityHonor of [ false, true ] ) {
		const drawnAt = position =>
			asked( "buy", 1, { position }, { activityHonor } ).calls.messageChrome[0][0].frame.slice( 0, 2 );
		const dragged = ( position, dx, dy ) =>
			draggedShopDialog( SCREEN, { ...question( "buy", 1, { activityHonor } ), position }, dx, dy );
		const [x, y] = drawnAt( null );
		assert.deepEqual( drawnAt( dragged( null, 20, 0 ) ), [ x + 20, y ] );
		const [, bottom] = drawnAt( [ x, 9000 ] );
		assert.deepEqual( drawnAt( dragged( [ x, 9000 ], 0, -5 ) ), [ x, bottom - 5 ] );
	}
});

test("a transport's sale shows its name, price and a count of one", () => {
	const sale = locked =>
		painted( ( frame, draw ) =>
			drawTransportSale( frame, draw, { windows: WINDOWS, name: "Donk", price: 24000, icon: "donkey", locked } )
		);
	const shown = sale( false );
	assert.deepEqual( [ NAME, TOTAL, COUNT ].map( id => shown.texts[id] ), [ "Donk", "24,000", "1" ] );
	assert.equal( shown.calls.authoredImage[0].node.texture, "donkey" );
	assert.equal( button( shown, "cos-sale-trade" ).disabled, false );
	assert.equal( button( sale( true ), "cos-sale-trade" ).disabled, true );
	assert.ok( !button( sale( true ), "cos-sale-cancel" ).disabled );
});
