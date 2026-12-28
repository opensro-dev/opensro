/*
===========================================================================

stall-window.ts - draws the personal stall

CIFStall (ginterface GDR_STALL, resinfo ifstall.txt): the title and greeting
with their change buttons (5, 6), the trading-state button (4) and line (14),
the chat module (3) with the visitors beside it, and ten ifstallslot cells
over the display (12). The owner drops bag items on empty cells and drags
offers back to the bag while the stall is being modified; a visitor buys from
an open stall. stall-hud.ts keeps the chat and the prompts, scroll.ts where
the two lists stand.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import { STALL_SLOTS, type StallOffer, type StallState } from "@/engine/foundation/gameplay/stall";
import {
	authoredControl,
	type AuthoredControl,
	type AuthoredLayout,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { moneyPresentation } from "@/engine/foundation/ui/money-presentation";
import { noticeText } from "@/engine/foundation/ui/notice-text";
import {
	STALL_CELL_INSET,
	STALL_CELL_PITCH_X,
	STALL_CELL_PITCH_Y,
	STALL_CHAT_LIMIT,
	STALL_CHAT_TEXT,
	stallCellArt,
	type StallChatEntry,
	stallTradingPresentation
} from "@/engine/foundation/ui/stall";
import { textBoxLines } from "@/engine/foundation/ui/text-lines";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext, ItemCellPaint, ItemMarkPaint } from "./hud-view";

type Color = UiQuad["color"];

// ifstall.txt
const CHAT_ID = 3, TRADING_ID = 4, CHANGE_TITLE_ID = 5, CHANGE_GREETING_ID = 6;
const TITLE_ID = 10, GREETING_ID = 11, DISPLAY_ID = 12, STATUS_ID = 14, STATUS_ICON_ID = 15;
// 0x5A2277/0x5A23F7 replace the invalid authored icon; never request it.
const PAGE_SKIP = [ CHAT_ID, TRADING_ID, CHANGE_TITLE_ID, CHANGE_GREETING_ID, STATUS_ID, STATUS_ICON_ID ] as const;
// ifstallslot.txt
const ICON_ID = 1, NAME_ID = 2, QUANTITY_ID = 3, PRICE_ID = 4, MODIFY_ID = 5;
const CELL_SKIP = [ NAME_ID, QUANTITY_ID, PRICE_ID, MODIFY_ID ] as const;
const CELL_COLUMNS = 2;
// CIFStall_OnCreate (5A2D60) adds one runtime tab, id 0x32: "Sell goods",
// selected, com_long_tab, its rect and content insets literal there.
// The loop stops before the "Buy goods" branch, so v1.150 shows only this.
const TAB_X = 0x1c, TAB_Y = 0x56, TAB_W = 0x50, TAB_H = 0x18;
const TAB_FAMILY = "com_long_tab", TAB_TOP = 10, TAB_BOTTOM = 5;
const LINE_HEIGHT = 15;
// Players print in white; the stall's own state, sale and network lines
// print in the system message gold.
const NOTICE_COLOR = [ .94, .85, .63, 1 ] as const;
const ADMISSION_OWNER = "service:Stall";

/*
================
StallItemPaint

An offered item's picture with what it carries.
================
*/
export interface StallItemPaint extends Pick<ItemCellPaint, "itemCount">, Pick<ItemMarkPaint, "itemEffects"> {
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; color?: Color; } ): void;
}

/*
================
StallPaint
================
*/
export interface StallPaint extends
	StallItemPaint,
	Pick<
		AuthoredControlPaint,
		| "beginWindow"
		| "endWindow"
		| "windowOrigin"
		| "nativeFrame"
		| "nativePage"
		| "authoredImage"
		| "authoredText"
		| "authoredButton"
		| "authoredLabeledButton"
	> {
	nativeTab(
		frame: UiAuthoredFrame,
		spec: {
			id: string;
			caption: string;
			r: UiRect;
			selected: boolean;
			style: { family: string; client?: UiRect; };
		}
	): void;
}

/*
================
StallListPlace

Where a list lies and how far it scrolls, for its scroll owner.
================
*/
export interface StallListPlace {
	readonly range: number;
	readonly travel: number;
	readonly bounds: UiRect;
}

/*
================
StallWindowView

One frame of the stall. character is the player's own name, for a player whose
figure is not in entities. chatOffset counts the chat's lines from its newest.
placeMembers takes the visitor list's size and gives back where it stands,
counted from its end: names keep their row as visitors arrive.
================
*/
export interface StallWindowView {
	readonly state: StallState;
	readonly root: AuthoredControl;
	readonly page: AuthoredLayout;
	readonly chat: AuthoredLayout;
	readonly cell: AuthoredLayout;
	readonly entities: UiView["entities"];
	readonly localGid: number | undefined;
	readonly character: string;
	readonly messages: readonly StallChatEntry[];
	readonly chatOffset: number;
	readonly draft: string;
	readonly itemSlots: HudItemSlotContext;
	readonly copy: ( key: string ) => string;
	readonly placeMembers: ( place: StallListPlace ) => number;
	readonly edit: (
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; }
	) => void;
}

// The window's page with the corner it is placed at.
interface Placed {
	readonly frame: UiAuthoredFrame;
	readonly draw: StallPaint;
	readonly view: StallWindowView;
	readonly ox: number;
	readonly oy: number;
}

interface Line {
	readonly value: string;
	readonly color: Color;
}

/*
================
drawStallItem

An item somebody offers: its icon, effects and count. Nothing without an icon.
================
*/
export function drawStallItem(
	frame: UiAuthoredFrame,
	draw: StallItemPaint,
	{ slots, id, item, r, color }: {
		slots: HudItemSlotContext;
		id: string;
		item: InventoryItem;
		r: UiRect;
		color?: Color;
	}
) {
	const icon = slots.iconPath( item.icon );
	if ( !icon ) return;
	draw.image( frame, { r, path: icon, color } );
	draw.itemEffects( frame, slots, { id, owned: item, r } );
	draw.itemCount( frame, slots, { item, r } );
}

/*
================
chatLines

The kept messages, wrapped to the pane: a player's as "name:text".
================
*/
function chatLines( { frame, view }: Placed, width: number ): Line[] {
	const measure = ( value: string ) => frame.text.run( value ).width;
	return view.messages.flatMap( entry => {
		const spoken = entry.kind === "chat", color = spoken ? frame.white : NOTICE_COLOR;
		const value = spoken ?
			entry.line.name + ":" + entry.line.text :
			noticeText( view.copy, { key: entry.line.key, value: 0, arguments: entry.line.args } );
		return textBoxLines( value, width, measure ).map( line => ({ value: line, color }) );
	} );
}

/*
================
drawLines

Rows of text from the pane's top plus padding, cut at its edges.
================
*/
function drawLines( frame: UiAuthoredFrame, pane: UiRect, lines: readonly Line[], padding = 0 ) {
	lines.forEach( ( { value, color }, i ) => {
		const row: UiRect = [ pane[0], pane[1] + padding + i * LINE_HEIGHT, pane[2], LINE_HEIGHT ];
		frame.quads.push( ...frame.text.quads( value, row, pane, color, { overflow: "clip" } ) );
	} );
}

/*
================
drawScroll
================
*/
function drawScroll(
	frame: UiAuthoredFrame,
	{ id, track, total, rows, offset }: { id: string; track: UiRect; total: number; rows: number; offset: number; }
) {
	const { resources, full, hover, pressed } = frame;
	const bar = chatScrollbar( id, track, total, rows, offset, resources.size, full, hover, pressed );
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
	return { range: bar.range, travel: bar.travel };
}

/*
================
drawMessages

The chat pane, its newest line at the bottom, and the line being typed.
CIFChatModule's constructor (545BE0) attaches resinfo ifchatmodule.txt.
================
*/
function drawMessages( at: Placed, box: UiRect ): StallListPlace {
	const { frame, draw, view } = at, { chat } = view, [ox, oy] = box;
	const pane = authoredRect( chat.GDR_CHAT_CHATMESSAGE!, ox, oy );
	const rows = Math.max( 0, Math.floor( pane[3] / LINE_HEIGHT ) ), lines = chatLines( at, pane[2] );
	const end = Math.max( 0, lines.length - view.chatOffset ), first = Math.max( 0, end - rows );

	draw.nativePage( frame, { layout: chat, px: ox, py: oy } );
	drawLines( frame, pane, lines.slice( first, end ), Math.max( 0, rows - lines.length ) * LINE_HEIGHT );
	const scroll = drawScroll( frame, {
		id: "stall-chat-scroll",
		track: authoredRect( chat.GDR_CHAT_VSCROLL!, ox, oy ),
		total: lines.length,
		rows,
		offset: view.chatOffset
	} );
	view.edit( {
		node: chat.GDR_CHAT_INPUTBOX!,
		ox,
		oy,
		id: STALL_CHAT_TEXT,
		value: view.draft,
		maxLength: STALL_CHAT_LIMIT
	} );
	return { ...scroll, bounds: pane };
}

/*
================
memberNames

5A24D0 adds the owner; 751720 then adds packet visitors and the local visitor.
Somebody whose name is not known is left out.
================
*/
function memberNames( { state, entities, localGid, character }: StallWindowView ): string[] {
	const own = state.phase === "owner" ? [] : [ localGid ];
	const nameOf = ( gid: number | undefined ) =>
		entities.find( entity => entity.gid === gid && entity.kind === "player" )?.name ||
		(gid === localGid ? character : "");
	return Array.from( new Set( [ state.owner, ...state.visitors, ...own ] ), nameOf ).filter( name => name );
}

/*
================
drawMembers

545570 appends names without the message box's explicit tail selection.
================
*/
function drawMembers( { frame, view }: Placed, box: UiRect ) {
	const names = memberNames( view ), pane = authoredRect( view.chat.GDR_CHAT_OTHERUSER!, box[0], box[1] );
	const rows = Math.floor( pane[3] / LINE_HEIGHT ), range = Math.max( 0, names.length - rows );
	const track = authoredRect( view.chat.GDR_CHAT_USERVSCROLL!, box[0], box[1] );
	const offset = view.placeMembers( { range, travel: track[3], bounds: pane } ), first = range - offset;
	const shown = names.slice( first, first + rows );

	drawLines( frame, pane, shown.map( value => ({ value, color: frame.white }) ) );
	drawScroll( frame, { id: "stall-member-scroll", track, total: names.length, rows, offset } );
}

/*
================
drawHeading

The title, the greeting and the trading state, and the buttons that change
them for the owner. A stall open for business keeps its title.
================
*/
function drawHeading( { frame, draw, view, ox, oy }: Placed ) {
	const { state, page, copy } = view, owner = state.phase === "owner";
	const node = ( id: number ) => authoredControl( page, id );
	const { status, toggle } = stallTradingPresentation( owner, state.open );
	const keeper = view.entities.find( entity => entity.gid === state.owner );
	const title = owner ? state.title : keeper?.titleText ?? "";

	draw.authoredText( frame, { node: node( TITLE_ID ), ox, oy, value: title } );
	draw.authoredText( frame, { node: node( GREETING_ID ), ox, oy, value: state.greeting } );
	draw.authoredText( frame, { node: node( STATUS_ID ), ox, oy, value: copy( status ) } );
	if ( !owner ) return;
	draw.authoredLabeledButton( frame, {
		node: node( TRADING_ID ),
		ox,
		oy,
		id: "stall-trading",
		caption: copy( toggle )
	} );
	draw.authoredButton( frame, {
		node: node( CHANGE_TITLE_ID ),
		ox,
		oy,
		id: "stall-change-title",
		label: copy( "UIIT_STT_INSERT_STALL_NAME" ),
		disabled: state.open
	} );
	draw.authoredButton( frame, {
		node: node( CHANGE_GREETING_ID ),
		ox,
		oy,
		id: "stall-change-greeting",
		label: copy( "UIIT_STT_STALL" )
	} );
}

/*
================
drawOffer

What a filled cell shows: the item, its name, how many and for how much.
================
*/
function drawOffer( { frame, draw, view, ox, oy }: Placed, offer: StallOffer ) {
	const { state, cell, copy, itemSlots: slots } = view, { item } = offer;
	const { slotAlpha } = stallTradingPresentation( state.phase === "owner", state.open );
	const node = ( id: number ) => authoredControl( cell, id ), price = moneyPresentation( String( offer.price ) );

	drawStallItem( frame, draw, {
		slots,
		id: "stall-slot:" + offer.slot,
		item,
		r: authoredRect( node( ICON_ID ), ox, oy ),
		color: [ 1, 1, 1, slotAlpha ]
	} );
	draw.authoredText( frame, { node: node( NAME_ID ), ox, oy, value: item.name ?? "" } );
	draw.authoredText( frame, {
		node: node( QUANTITY_ID ),
		ox,
		oy,
		value: `${offer.quantity} ${copy( "UIIT_STT_UNIT" )}`
	} );
	draw.authoredText( frame, {
		node: { ...node( PRICE_ID ), color: price.color },
		ox,
		oy,
		value: `${price.text} ${copy( "UIIT_STT_GOLD" )}`
	} );
}

/*
================
drawCell

CIFStallSlot (5A2FED..5A3052) is the whole cell: 0x5A14C0 accepts a drop
anywhere on its ifstallslot.txt window and 5A11C0 reads the index from it,
not only the 32x32 icon. GDR_STALLSLOT_MODIFY is added after the slot, so it
stays topmost over the cell's top-right corner.
================
*/
function drawCell( at: Placed, slot: number ) {
	const { frame, draw, view, ox, oy } = at, { state, cell } = view;
	const offer = state.offers.find( row => row.slot === slot ), modifying = state.phase === "owner" && !state.open;
	const art = stallCellArt( !!offer ), size = frame.resources.size( art );
	const rect: UiRect = size ? [ ox, oy, size[0], size[1] ] : authoredRect( authoredControl( cell, ICON_ID ), ox, oy );

	frame.paths.push( art );
	if ( size ) draw.image( frame, { r: rect, path: art } );
	draw.nativePage( frame, { layout: cell, px: ox, py: oy, exclude: CELL_SKIP } );
	if ( offer ) drawOffer( at, offer );
	frame.controls.push( {
		id: "stall-slot:" + slot,
		label: offer?.item.name ?? "Stall slot " + slot,
		rect,
		kind: "button",
		disabled: !offer && !modifying,
		draggable: modifying && !!offer,
		// Item slots move by click-carry: the offer lifts the way a
		// bag item does, and the bag's release removes it.
		carry: modifying && !!offer
	} );
	if ( !offer ) return;
	draw.authoredButton( frame, {
		node: authoredControl( cell, MODIFY_ID ),
		ox,
		oy,
		id: "stall-modify:" + slot,
		label: view.copy( "UIIT_STT_TOGGLE_STORE_PRICE_CHANGE" ),
		disabled: !modifying
	} );
}

/*
================
drawStallWindow

Gives back where the chat lies, for its scroll owner.
================
*/
export function drawStallWindow( frame: UiAuthoredFrame, draw: StallPaint, view: StallWindowView ): StallListPlace {
	const { state, root, page, copy } = view, [, , width, height] = root.rect, owner = state.phase === "owner";
	const mark = draw.beginWindow( frame );
	const [ox, oy] = draw.windowOrigin( frame, {
		name: "Stall",
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
	const at: Placed = { frame, draw, view, ox, oy };
	const node = ( id: number ) => authoredControl( page, id );

	draw.nativeFrame( frame, {
		node: root,
		px: ox,
		py: oy,
		caption: copy( root.text ),
		closeId: owner ? "stall-close" : "stall-leave"
	} );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: PAGE_SKIP } );
	draw.nativeTab( frame, {
		id: "stall-tab-sell",
		caption: copy( "UIIT_STT_SELL_GOODS" ),
		r: [ ox + TAB_X, oy + TAB_Y, TAB_W, TAB_H ],
		selected: true,
		style: { family: TAB_FAMILY, client: [ 0, TAB_TOP, 0, TAB_BOTTOM ] }
	} );
	const { icon } = stallTradingPresentation( owner, state.open );
	draw.authoredImage( frame, { node: node( STATUS_ICON_ID ), ox, oy, path: icon } );
	draw.authoredImage( frame, { node: node( STATUS_ID ), ox, oy } );

	const box = authoredRect( node( CHAT_ID ), ox, oy ), messages = drawMessages( at, box );
	drawMembers( at, box );
	drawHeading( at );
	const [left, top] = node( DISPLAY_ID ).rect;
	for ( let slot = 0; slot < STALL_SLOTS; slot++ ) {
		const column = slot % CELL_COLUMNS, row = Math.floor( slot / CELL_COLUMNS );
		drawCell( {
			frame,
			draw,
			view,
			ox: ox + left + STALL_CELL_INSET + column * STALL_CELL_PITCH_X,
			oy: oy + top + STALL_CELL_INSET + row * STALL_CELL_PITCH_Y
		}, slot );
	}
	draw.endWindow( frame, mark, ADMISSION_OWNER );
	return messages;
}
