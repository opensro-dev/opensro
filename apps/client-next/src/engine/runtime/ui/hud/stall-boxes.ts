/*
===========================================================================

stall-boxes.ts - draws the boxes the stall windows ask in

One box for one item: the seller's price entry and the visitor's purchase
are the same authored box (528670 kind 3, MsgBoxStoreMoney) under two
titles. The questions without an item are simple message boxes, whose words
stallQuestion gives. hud/stall-hud.ts owns what is asked and what an answer
sends.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { StallListing, StallState } from "@/engine/foundation/gameplay/stall";
import {
	type AuthoredControl,
	authoredClientRect,
	authoredControl,
	type AuthoredLayout,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { moneyPresentation } from "@/engine/foundation/ui/money-presentation";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import { STALL_PROMPT, type StallPrompt } from "@/engine/foundation/ui/stall";
import type { AuthoredControlPaint, MessageBoxPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext } from "./hud-view";
import type { InsertMessageView } from "./insert-message-window";
import type { createStallNetworkV1696Views } from "./stall-network-v1696";
import { drawStallItem, type StallItemPaint } from "./stall-window";

// MsgBoxStoreMoney is authored 308x148.
const ITEM_BOX_WIDTH = 308, ITEM_BOX_HEIGHT = 148;
const NAME_ID = 1, QUANTITY_ID = 3, PRICE_CAPTION_IDS = [ 7, 8 ] as const, PRICE_ID = 11, ICON_ID = 12;
const OK_ID = 215, CANCEL_ID = 216;
// 528920 modes 10 and 11 hide the second name and the message.
const HIDDEN_IDS = [ 2, 9 ] as const;
// The page leaves these to drawItemBox, which keeps the original's order.
const OWN_DRAWN = [
	NAME_ID,
	QUANTITY_ID,
	...PRICE_CAPTION_IDS,
	PRICE_ID,
	ICON_ID,
	OK_ID,
	CANCEL_ID,
	...HIDDEN_IDS
] as const;
const QUANTITY_LENGTH = 5;
// 528920: mode 10 (52915C) is the seller's box, for a new offer (599900) and
// a changed one (5A1A40) alike; mode 11 (529212) is the visitor's (599C90).
const ITEM_BOX_WORDS = {
	sell: { title: "UIIT_STT_CONFIRM_BOX", confirm: "UIIT_CTL_STALL_REGISTER" },
	buy: { title: "UIIT_STT_AGREEMENT_BOX", confirm: "UIIT_STT_BUY" }
} as const;
const NETWORK_LINES = [
	"UIIT_MSG_WARENETWORK_REGIST_01",
	"UIIT_MSG_WARENETWORK_REGIST_02",
	"UIIT_MSG_WARENETWORK_REGIST_03"
] as const;

/*
================
StallBoxPaint
================
*/
export interface StallBoxPaint
	extends
		StallItemPaint,
		Pick<MessageBoxPaint, "messageChrome">,
		Pick<AuthoredControlPaint, "nativePage" | "authoredImage" | "authoredChrome" | "authoredLabeledButton"> {}

type EditSpec = { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; };

/*
================
StallBoxView

page is MsgBoxStoreMoney and later the v1.696 purchase box, when that look
is on. ask draws a simple message box, insert the box for a line of text and
edit one entry in the item box.
================
*/
export interface StallBoxView {
	readonly prompt: StallPrompt;
	readonly stall: StallState;
	readonly inventory: readonly InventoryItem[];
	readonly page: AuthoredLayout;
	readonly slots: HudItemSlotContext;
	readonly priceLength: number;
	readonly textLimits: { readonly title: number; readonly greeting: number; };
	readonly later: ResLayout | null;
	readonly laterViews: ReturnType<typeof createStallNetworkV1696Views>;
	readonly ask: ( box: ReturnType<typeof question> ) => void;
	readonly insert: ( box: Omit<InsertMessageView, "chrome" | "edit"> ) => void;
	readonly edit: ( spec: EditSpec ) => void;
}

// The item box's contents. The visitor's quantity and price are only shown:
// 599C90 gives both edits style 0x20, which takes no keys (521EFB) and shows
// no caret (522F8A).
interface ItemBox {
	readonly item: InventoryItem | undefined;
	readonly quantity: string;
	readonly price: string;
	readonly words: typeof ITEM_BOX_WORDS[keyof typeof ITEM_BOX_WORDS];
	readonly typed: boolean;
}

/*
================
drawAmounts

The quantity and the price: two entries, or two values.
================
*/
function drawAmounts( frame: UiAuthoredFrame, view: StallBoxView, box: ItemBox, ox: number, oy: number ) {
	const amounts = [
		{ id: STALL_PROMPT.quantity, at: QUANTITY_ID, value: box.quantity, maxLength: QUANTITY_LENGTH },
		{ id: STALL_PROMPT.price, at: PRICE_ID, value: box.price, maxLength: view.priceLength }
	];
	for ( const { id, at, value, maxLength } of amounts ) {
		const node = authoredControl( view.page, at );
		if ( box.typed ) {
			view.edit( { node, ox, oy, id, value, maxLength } );
			continue;
		}
		const r = authoredClientRect( node, ox, oy ), { hAlign, vAlign } = node;
		frame.quads.push( ...frame.text.quads( value, r, r, frame.white, { hAlign, vAlign, overflow: "clip" } ) );
	}
}

/*
================
drawItemBox
================
*/
function drawItemBox( frame: UiAuthoredFrame, draw: StallBoxPaint, view: StallBoxView, box: ItemBox ) {
	const { page } = view, { item, words } = box, icon = view.slots.iconPath( item?.icon );
	const layout = messageBox( frame.w, frame.h, ITEM_BOX_WIDTH, ITEM_BOX_HEIGHT ), [ox, oy] = layout.frame;
	const node = ( id: number ) => authoredControl( page, id ), name = node( NAME_ID );
	const { fontIndex, hAlign, vAlign } = name;

	draw.messageChrome( frame, layout, frame.copy( words.title ) );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: OWN_DRAWN } );
	draw.authoredImage( frame, { node: name, ox, oy } );
	// A plain CIFStatic does not clip its text (5381D0): a long name leaves its
	// field, but not the box (inferred).
	frame.quads.push(
		...frame.text.quads( item?.name ?? "", authoredClientRect( name, ox, oy ), layout.frame, name.color, {
			fontIndex,
			hAlign,
			vAlign
		} )
	);
	// The captions are created after the name, so they lie over its opaque background.
	for ( const id of PRICE_CAPTION_IDS ) draw.authoredChrome( frame, { node: node( id ), ox, oy } );
	draw.authoredImage( frame, { node: node( QUANTITY_ID ), ox, oy } );
	if ( icon ) draw.image( frame, { r: authoredRect( node( ICON_ID ), ox, oy ), path: icon } );
	drawAmounts( frame, view, box, ox, oy );
	draw.authoredLabeledButton( frame, {
		node: node( OK_ID ),
		ox,
		oy,
		id: STALL_PROMPT.ok,
		caption: frame.copy( words.confirm )
	} );
	draw.authoredLabeledButton( frame, {
		node: node( CANCEL_ID ),
		ox,
		oy,
		id: STALL_PROMPT.cancel,
		caption: frame.copy( "UIIT_CTL_CANCEL" )
	} );
}

/*
================
drawLaterPurchase

Port-only, not native (v1.696 interface, #5118): the later purchase box,
centred at its root's size (nifstallnetworkmsgbox.2dt 300, 454x192).
================
*/
function drawLaterPurchase(
	frame: UiAuthoredFrame,
	draw: StallBoxPaint,
	{ slots, stall, laterViews }: StallBoxView,
	layout: ResLayout,
	listing: StallListing | undefined
) {
	const [, , width, height] = layout.root.rect, price = moneyPresentation( String( listing?.price ?? 0 ) );
	const r = laterViews.buy( layout ).draw( frame, {
		x: Math.floor( (frame.w - width) / 2 ),
		y: Math.floor( (frame.h - height) / 2 ),
		copy: frame.copy,
		buyDisabled: stall.network.buying !== null,
		name: listing?.item.name ?? "",
		quantity: String( listing?.quantity ?? 0 ),
		price: price.text,
		priceColor: price.color
	} );
	if ( listing ) drawStallItem( frame, draw, { slots, id: "stall-prompt-item", item: listing.item, r } );
}

/*
================
question

A simple message box (6888C0), asked before a stall opens on the network
(5A2795) and before a purchase there (5ADA0F).
================
*/
function question( copy: ( key: string ) => string, lines: readonly string[], busy: boolean ) {
	return {
		title: copy( "UIIT_STT_CONFIRM_BOX" ),
		lines,
		yes: STALL_PROMPT.ok,
		no: STALL_PROMPT.cancel,
		yesDisabled: busy
	};
}

/*
================
purchaseLines
================
*/
function purchaseLines( copy: ( key: string ) => string, listing: StallListing | undefined ) {
	const asked = copy( "UIIT_MSG_WARENETWORK_BUY_CONFIRM" );
	const named = asked.replace( "%s", () => listing?.item.name ?? "" );
	return [ named.replace( "%d", String( listing?.quantity ?? 0 ) ), String( listing?.price ?? "" ) ];
}

/*
================
insertBox

52C870 submodes 0 and 1 size MsgBoxInsertMsg for the two texts (5A1DF0).
================
*/
function insertBox(
	frame: UiAuthoredFrame,
	{ insert, textLimits }: StallBoxView,
	kind: "title" | "greeting",
	value: string
) {
	insert( {
		mode: kind === "title" ? 0 : 1,
		prompt: frame.copy( kind === "title" ? "UIIT_STT_INSERT_STALL_NAME" : "UIIT_STT_INSERT_OWNER_MESSAGE" ),
		id: STALL_PROMPT.text,
		value,
		limit: textLimits[kind],
		buttons: [ STALL_PROMPT.ok, STALL_PROMPT.cancel ]
	} );
}

/*
================
drawStallBox
================
*/
export function drawStallBox( frame: UiAuthoredFrame, draw: StallBoxPaint, view: StallBoxView ) {
	const { prompt, stall, later } = view, { copy } = frame;
	switch ( prompt.kind ) {
		case "title":
		case "greeting":
			return insertBox( frame, view, prompt.kind, prompt.text );
		case "register":
			return view.ask( question( copy, NETWORK_LINES.map( key => copy( key ) ), false ) );
		case "network-buy": {
			const listing = stall.network.rows[prompt.row];
			if ( later ) return drawLaterPurchase( frame, draw, view, later, listing );
			return view.ask( question( copy, purchaseLines( copy, listing ), stall.network.buying !== null ) );
		}
		case "buy": {
			const offer = stall.offers.find( row => row.slot === prompt.slot );
			const quantity = String( offer?.quantity ?? 0 ), price = String( offer?.price ?? 0 );
			return drawItemBox( frame, draw, view, {
				item: offer?.item,
				quantity,
				price,
				words: ITEM_BOX_WORDS.buy,
				typed: false
			} );
		}
		case "price": {
			const { quantity, price, slot, bagSlot } = prompt;
			const item = prompt.modify ?
				stall.offers.find( row => row.slot === slot )?.item :
				view.inventory.find( row => row.slot === bagSlot );
			return drawItemBox( frame, draw, view, {
				item,
				quantity,
				price,
				words: ITEM_BOX_WORDS.sell,
				typed: true
			} );
		}
	}
}
