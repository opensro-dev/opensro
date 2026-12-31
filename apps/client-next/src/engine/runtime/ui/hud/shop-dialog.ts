/*
===========================================================================

shop-dialog.ts - the store's questions: buy, sell, buy back, sell a transport

A sale and a buyback use the store page of the client's message box
(ifmessagebox, GDR_MBS_CONFIRM_*). An active NPC package purchase uses the
item mall's box (59A100 -> 6C0540 -> 6BF320) and stacks one row per
currency. Selling a transport (CIFCOSStatus_OpenUseItemQuantityDialog,
6A9F50) is the message box again with a fixed count. The selection, the
typed count and the dragged place stay in ui.ts, which also makes each
question modal.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { ShopState } from "@/engine/foundation/gameplay/commerce";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredClientRect,
	authoredEditAlign,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import {
	MERCHANT_PRICE_ROW_STEP,
	merchantDialogPage,
	merchantPriceLabel,
	merchantPriceRows,
	merchantQuote,
	merchantRows,
	type MerchantSelection
} from "@/engine/foundation/ui/merchant";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { moneyPresentation } from "@/engine/foundation/ui/money-presentation";
import type { AuthoredControlPaint, EditCursor, MessageBoxPaint, UiAuthoredFrame } from "../frame/frame-contract";

const BOX_WIDTH = 327;
const CONFIRM_HEIGHT = 175;
const BUY_HEIGHT = 177;
// The purchase box's fill, before its extra currency rows.
const BUY_FILL: UiRect = [ 16, 40, 295, 128 ];
// Its first currency row, and its two buttons before the extra rows.
const PRICE_ROW_Y = 100;
const BUY_BUTTON_X = 82;
const BUY_CANCEL_X = 170;
const BUY_BUTTON_Y = 137;
// The controls each box fills by itself, by authored id.
const CONFIRM_FILLED: readonly number[] = [ 78, 79, 80, 81, 82, 83, 84, 85, 86, 87 ];
const BUY_FILLED: readonly number[] = [ 4, 5, 11, 21, 40, 42, 50, 51, 61, 62 ];
const PRICE_ROW_FILLED: readonly number[] = [ 3, 4, 5, 10 ];
const CONFIRM_LABELS = [ "GDR_MBS_CONFIRM_STA_PRICE", "GDR_MBS_CONFIRM_STA_GOLD", "GDR_MBS_CONFIRM_STA_COUNT" ];
// Both boxes name their shared controls alike after this.
const CONFIRM_PREFIX = "GDR_MBS_CONFIRM_";
const BUY_PREFIX = "GDR_ITEMMALL_CONFIRM_";
const COUNT_MAX_LENGTH = 5;
const CARET_WIDTH = 2;
const SELECTION_COLOR: UiQuad["color"] = [ 59 / 255, 69 / 255, 122 / 255, 1 ];
const SOLE_TRANSPORT = "1";
const DESTROY_CAPTION = "Destroy";
const TRADE_CAPTION = {
	buy: "UIIT_STT_BUY",
	sell: "UIIT_STT_SELL",
	buyback: "UIIT_STT_RE_BUY_OBJECT"
} as const;

type Quote = ReturnType<typeof merchantQuote>;
type Screen = { readonly width: number; readonly height: number; };

/*
================
ShopDialogPaint
================
*/
export interface ShopDialogPaint
	extends
		Pick<AuthoredControlPaint, "nativePage" | "authoredText" | "authoredImage" | "authoredButton">,
		Pick<MessageBoxPaint, "messageChrome" | "authoredLabeledButton"> {
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; clip?: UiRect; } ): void;
}

/*
================
ShopQuestion

What is asked about, the count typed so far and where the player dragged the
box.
================
*/
export interface ShopQuestion {
	readonly game: GameplayState;
	readonly shop: ShopState;
	readonly choice: MerchantSelection | null;
	readonly count: string;
	readonly position: readonly [number, number] | null;
}

/*
================
ShopDialogView

priceRow is the page of one currency row; only a purchase asks for it.
================
*/
export interface ShopDialogView extends ShopQuestion {
	readonly windows: Readonly<Record<string, AuthoredLayout>>;
	readonly priceRow: () => AuthoredLayout;
	readonly cursor: EditCursor;
	readonly iconPath: ( icon: string | undefined ) => string | null;
}

/*
================
TransportSaleView
================
*/
export interface TransportSaleView {
	readonly windows: Readonly<Record<string, AuthoredLayout>>;
	readonly name: string;
	readonly price: number;
	readonly icon: string | null;
	readonly locked: boolean;
}

// A box's page and the corner its controls are placed from.
interface Placed {
	readonly frame: UiAuthoredFrame;
	readonly draw: ShopDialogPaint;
	readonly page: AuthoredLayout;
	readonly prefix: string;
	readonly ox: number;
	readonly oy: number;
}

/*
================
shopQuote

What the asked trade costs, null while nothing is asked.
================
*/
export function shopQuote( question: ShopQuestion | undefined ) {
	if ( !question ) return null;
	const { choice, shop, game, count } = question;
	return merchantQuote( choice, shop, merchantRows( game ), count, game.progression?.gold );
}

/*
================
quoted

The quote and its currency rows. A package priced in several currencies stacks
one row per price, under Activity Honor only; off is the native single gold
row. extra is the height the further rows add.
================
*/
function quoted( question: ShopQuestion ) {
	const { choice, game } = question, quote = shopQuote( question );
	const prices = choice?.kind === "buy" ?
		merchantPriceRows( quote?.item, quote?.quantity ?? 0, quote?.total ?? null, game.activityHonor === true ) :
		[];
	return { quote, prices, extra: Math.max( 0, prices.length - 1 ) * MERCHANT_PRICE_ROW_STEP };
}

/*
================
shopDialogBox

The box's parts at the place it was dragged to, kept on the screen. A
purchase is taller, and grows with its currency rows.
================
*/
export function shopDialogBox( screen: Screen, question: ShopQuestion, { extra } = quoted( question ) ) {
	const height = question.choice?.kind === "buy" ? BUY_HEIGHT + extra : CONFIRM_HEIGHT;
	return messageBox( screen.width, screen.height, BOX_WIDTH, height, question.position );
}

/*
================
draggedShopDialog

Where the box stands after it is dragged by dx, dy.
================
*/
export function draggedShopDialog( screen: Screen, question: ShopQuestion, dx: number, dy: number ) {
	const [x, y] = shopDialogBox( screen, question ).frame;
	return [ x + dx, y + dy ] as const;
}

/*
================
write
================
*/
function write( at: Placed, node: AuthoredControl, value: string ) {
	at.draw.authoredText( at.frame, { node, ox: at.ox, oy: at.oy, value } );
}

/*
================
drawIcon
================
*/
function drawIcon( at: Placed, icon: string | null ) {
	const node = at.page[at.prefix + "BUY_ITEM_ICON"]!;
	if ( icon ) at.draw.authoredImage( at.frame, { node: { ...node, texture: icon }, ox: at.ox, oy: at.oy } );
}

/*
================
drawSaleRows

The message box's one gold row, its fixed count if it has one, and the words
beside them.
================
*/
function drawSaleRows( at: Placed, total: string | null, count?: string ) {
	const { page, frame } = at;
	write( at, page.GDR_MBS_CONFIRM_EDIT_PRICE!, total === null ? "" : moneyPresentation( total ).text );
	if ( count !== undefined ) write( at, page.GDR_MBS_CONFIRM_EDIT_COUNT!, count );
	for ( const label of CONFIRM_LABELS ) write( at, page[label]!, frame.copy( page[label]!.text ) );
}

/*
================
drawPriceRows

One row per price, "Price" beside the first. 6BD2FD supplies L"%d" to the
currency-row editor: Inventory's grouped, threshold-colored money control is
a different native presentation.
================
*/
function drawPriceRows( at: Placed, row: AuthoredLayout, prices: ReturnType<typeof merchantPriceRows> ) {
	const { frame, draw, page, ox } = at, copy = frame.copy;
	const rows = prices.length ? prices : [ { currency: 0, amount: null } ];
	for ( const [index, price] of rows.entries() ) {
		const oy = at.oy + PRICE_ROW_Y + index * MERCHANT_PRICE_ROW_STEP, place = { ...at, oy };
		draw.nativePage( frame, { layout: row, px: ox, py: oy, exclude: PRICE_ROW_FILLED } );
		write( place, row.GDR_ITEMMALL_CONFIRM_EDIT!, price.amount?.toString() ?? "" );
		if ( index === 0 ) write( place, row.GDR_ITEMMALL_CONFIRM_STA_1!, copy( "UIIT_CTL_WARENETWORK_RESULT_PRICE" ) );
		write( place, row.GDR_ITEMMALL_CONFIRM_STA_2!, merchantPriceLabel( price.currency, copy( "UIIT_STT_GOLD" ) ) );
	}
	write( at, page.GDR_ITEMMALL_CONFIRM_STA_COUNT!, copy( "UIIT_STT_AMOUNT" ) );
}

/*
================
drawCount

The count in its control's client rect. cursor is null while it cannot be
typed in.
================
*/
function drawCount( at: Placed, node: AuthoredControl, value: string, cursor: EditCursor | null ) {
	const { frame, draw } = at, r = authoredClientRect( node, at.ox, at.oy );
	const measure = ( part: string ) => frame.text.run( part ).width;
	const room = r[2] - measure( value ), selection = cursor?.selection.map( place => place ?? 0 ) ?? [ 0 ];
	const left = r[0] + (node.hAlign === 2 ? room : node.hAlign === 1 ? Math.trunc( room / 2 ) : 0);
	const start = Math.min( ...selection, value.length );
	const end = Math.min( Math.max( ...selection ), value.length );
	const before = measure( value.slice( 0, start ) ), through = measure( value.slice( 0, end ) );
	if ( cursor && end > start ) {
		const selected: UiRect = [ left + before, r[1], through - before, r[3] ];
		draw.rect( frame, { r: selected, color: SELECTION_COLOR, clip: r } );
	}
	frame.quads.push(
		...frame.text.quads( value, r, r, node.color, {
			fontIndex: node.fontIndex,
			hAlign: node.hAlign,
			vAlign: node.vAlign,
			overflow: "clip"
		} )
	);
	if ( !cursor?.caretVisible ) return;
	const caret: UiRect = [ Math.min( r[0] + r[2] - CARET_WIDTH, left + through ), r[1], CARET_WIDTH, r[3] ];
	draw.rect( frame, { r: caret, color: node.color, clip: r } );
}

/*
================
publishCount

The control the player types the count in, and the two arrows beside it.
================
*/
function publishCount( at: Placed, view: ShopDialogView, quote: Quote, locked: boolean ) {
	const { frame, draw, page, prefix, ox, oy } = at, node = page[prefix + "EDIT_COUNT"]!, count = Number( view.count );
	frame.controls.push( {
		id: "shop-quantity",
		label: frame.copy( "UIIT_STT_AMOUNT" ),
		rect: authoredRect( node, ox, oy ),
		kind: "text",
		value: view.count,
		maxLength: COUNT_MAX_LENGTH,
		disabled: locked,
		textAlign: authoredEditAlign( node.hAlign ),
		textInsets: node.client
	} );
	const arrow = { ox, oy, label: "" };
	const refused = ( next: number ) => locked || !quote || next < 1 || next > quote.maximum;
	draw.authoredButton( frame, {
		...arrow,
		node: page[prefix + "SPINBTN_UP"]!,
		id: "shop-quantity-up",
		disabled: refused( count + 1 )
	} );
	draw.authoredButton( frame, {
		...arrow,
		node: page[prefix + "SPINBTN_DOWN"]!,
		id: "shop-quantity-down",
		disabled: refused( count - 1 )
	} );
}

/*
================
drawAnswers
================
*/
function drawAnswers( at: Placed, view: ShopDialogView, quote: Quote, extra: number ) {
	const { frame, draw, page, ox, oy } = at, { choice, game } = view, locked = !!game.inventoryPending;
	const y = BUY_BUTTON_Y + extra, buying = choice?.kind === "buy";
	const trade = buying ?
		{ ...page.GDR_ITEMMALL_CONFIRM_BTN_BUY!, rect: [ BUY_BUTTON_X, y, 0, 0 ] as const } :
		page.GDR_MBS_CONFIRM_BTN_SELL!;
	const cancel = buying ?
		{ ...page.GDR_ITEMMALL_CONFIRM_BTN_CANCEL!, rect: [ BUY_CANCEL_X, y, 0, 0 ] as const } :
		page.GDR_MBS_CONFIRM_BTN_CANCEL!;
	draw.authoredLabeledButton( frame, {
		node: trade,
		ox,
		oy,
		id: "shop-trade",
		caption: quote?.disposal ? DESTROY_CAPTION : frame.copy( TRADE_CAPTION[choice?.kind ?? "buy"] ),
		disabled: locked || !quote?.valid || game.target !== view.shop.npc
	} );
	draw.authoredLabeledButton( frame, {
		node: cancel,
		ox,
		oy,
		id: "shop-cancel",
		caption: frame.copy( "UIIT_CTL_CANCEL" ),
		disabled: locked
	} );
}

/*
================
drawShopDialog
================
*/
export function drawShopDialog( frame: UiAuthoredFrame, draw: ShopDialogPaint, view: ShopDialogView ) {
	const { choice, count, cursor, game, windows } = view, buying = choice?.kind === "buy";
	const trade = quoted( view ), { quote, prices, extra } = trade, item = quote?.item;
	const locked = !!game.inventoryPending, mode = quote?.quantityMode ?? "readonly";
	const box = shopDialogBox( { width: frame.w, height: frame.h }, view, trade );
	const page = buying ? windows.ifitemmallconfirmbuy! : merchantDialogPage( windows.ifmessagebox!, true );
	const [ox, oy] = box.frame, prefix = buying ? BUY_PREFIX : CONFIRM_PREFIX;
	const at: Placed = { frame, draw, page, prefix, ox, oy }, title = frame.copy( "UIIT_STT_CONFIRM_BOX" );
	const [fillX, fillY, fillWidth, fillHeight] = BUY_FILL;
	const chrome = buying ?
		{
			frame: box.frame,
			background: [ ox + fillX, oy + fillY, fillWidth, fillHeight + extra ] as const,
			title: authoredRect( page.GDR_ITEMMALL_CONFIRM_BUY_TITLE!, ox, oy )
		} :
		box;
	draw.messageChrome( frame, chrome, title );
	frame.controls.push( { id: "shop-dialog-drag", label: title, rect: box.drag, kind: "region", draggable: true } );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: buying ? BUY_FILLED : CONFIRM_FILLED } );
	write( at, page[prefix + "EDIT_ITEM_NAME"]!, item?.name ?? "" );
	if ( buying ) drawPriceRows( at, view.priceRow(), prices );
	else drawSaleRows( at, quote?.total?.toString() ?? null );
	drawIcon( at, view.iconPath( item?.icon ) );
	if ( mode !== "hidden" ) {
		const typing = mode === "editable" && !locked && cursor.focused;
		const shown = choice?.kind === "buyback" ? String( quote?.quantity ?? "" ) : count;
		drawCount( at, page[prefix + "EDIT_COUNT"]!, shown, typing ? cursor : null );
	}
	if ( mode === "editable" ) publishCount( at, view, quote, locked );
	drawAnswers( at, view, quote, extra );
}

/*
================
drawTransportSale

6A9F50: store mode 9 and quantity mode 2, a fixed count, centred on the
screen with the row's name, its price dword and its icon.
================
*/
export function drawTransportSale( frame: UiAuthoredFrame, draw: ShopDialogPaint, view: TransportSaleView ) {
	const box = messageBox( frame.w, frame.h, BOX_WIDTH, CONFIRM_HEIGHT ), [ox, oy] = box.frame;
	const page = merchantDialogPage( view.windows.ifmessagebox!, true );
	const at: Placed = { frame, draw, page, prefix: CONFIRM_PREFIX, ox, oy };
	draw.messageChrome( frame, box, frame.copy( "UIIT_STT_CONFIRM_BOX" ) );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: CONFIRM_FILLED } );
	write( at, page.GDR_MBS_CONFIRM_EDIT_ITEM_NAME!, view.name );
	drawSaleRows( at, String( view.price ), SOLE_TRANSPORT );
	drawIcon( at, view.icon );
	draw.authoredLabeledButton( frame, {
		node: page.GDR_MBS_CONFIRM_BTN_SELL!,
		ox,
		oy,
		id: "cos-sale-trade",
		caption: frame.copy( "UIIT_STT_SELL" ),
		disabled: view.locked
	} );
	draw.authoredLabeledButton( frame, {
		node: page.GDR_MBS_CONFIRM_BTN_CANCEL!,
		ox,
		oy,
		id: "cos-sale-cancel",
		caption: frame.copy( "UIIT_CTL_CANCEL" )
	} );
}
