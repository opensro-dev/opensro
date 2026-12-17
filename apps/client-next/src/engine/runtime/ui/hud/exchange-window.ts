/*
===========================================================================

exchange-window.ts - the exchange window, drawn under both skins

CIFExchange (ginterface GDR_EXCHANGE, resinfo/ifexchange.txt): the
partner's twelve slots and gold above, the own below, the money button
and the confirm button that locks and then approves (6B2280). Under the
v1.696 interface (#5118, port-only) the later window's size and page
(365x500) draw the same state and click ids.

This file owns nothing: exchange-hud.ts owns the notes and the gold
draft, the trade state arrives in the view, and ui.ts lends the three
frame primitives createHudDraw does not carry (ExchangePaint).

===========================================================================
*/
import type { UiRect, UiView } from "@/engine/contracts/ui";
import type { ExchangeState } from "@/engine/contracts/item-process";
import { exchangeFinalTransfer } from "@/engine/foundation/gameplay/exchange";
import { authoredRect, type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { itemSlotExchangeOverlay } from "@/engine/foundation/ui/item-slot-effects";
import { textLines } from "@/engine/foundation/ui/text-lines";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudItemSlotContext } from "./hud-view";

// The later window's subframe captions "[guild - name]'s item"
// (0xa499b0), the text-box lines and the head-shot inset (0x7a8400
// draws the view 2 px inside the visual box).
const EXCHANGE_ITEMS = "UIIT_STT_SOMEONESITEM_GUILD", EXCHANGE_NO_GUILD = "UIIT_STT_WITH_OUT_GUILD";
const EXCHANGE_PORTRAIT_INSET = 2, EXCHANGE_NOTE_LINE = 14, EXCHANGE_NOTE_INSET = 4;
// A subframe caption's box inside its frame, as authoredChrome places a
// sub-frame's text: 10 px in, 7 px down, one 12 px line.
const EXCHANGE_CAPTION_X = 10, EXCHANGE_CAPTION_Y = 7, EXCHANGE_CAPTION_H = 12;
// Slots per side: twelve above, twelve below (ifexchange.txt).
const SLOT_COUNT = 12;
// The two slot grids' authored node bases.
const PARTNER_SLOT_BASE = 100, OWN_SLOT_BASE = 200;
// Authored nodes: the side captions, the gold sums, the three buttons.
const SIDE_CAPTION_NODES = [ 13, 14 ] as const;
const THEIR_GOLD_NODE = 18, OWN_GOLD_NODE = 19;
const CONFIRM_BUTTON_NODE = 11, CANCEL_BUTTON_NODE = 12, MONEY_BUTTON_NODE = 15;
// Where the gold sums are written, over their authored nodes' rects.
const THEIR_GOLD_RECT: UiRect = [ 71, 152, 100, 16 ];
const OWN_GOLD_RECT: UiRect = [ 71, 296, 100, 16 ];
// The page's chrome paint skips the buttons drawn as authored buttons
// below; under the later page also its two runtime-state arts, records
// 153 (GDR_EXCHANGE_USER_NAME, effect\icon\icon_effect1) and 155
// (GDR_EXCHANGE_USER_VISUAL_EFFECT, ch_red 128x128): their trigger is
// not traced, so the port leaves them out. The visual boxes and the
// text box draw as their authored chrome, empty (Open item).
const CLASSIC_PAGE_SKIP = [ CONFIRM_BUTTON_NODE, CANCEL_BUTTON_NODE, MONEY_BUTTON_NODE ] as const;
const LATER_PAGE_SKIP = [ CONFIRM_BUTTON_NODE, CANCEL_BUTTON_NODE, MONEY_BUTTON_NODE, 153, 155 ] as const;
// The frame-fit owner the window admits under.
const ADMISSION_OWNER = "service:Exchange";
// The window sits its own width plus this gap left of centre.
const CENTRE_GAP = 8;

/*
================
ExchangePaint

The frame primitives createHudDraw does not carry, lent by ui.ts (the
frame module itself, frame/frame.ts).
================
*/
export interface ExchangePaint {
	endWindow( frame: UiAuthoredFrame, mark: readonly [number, number, number, number], owner: string ): void;
	windowOrigin( frame: UiAuthoredFrame, spec: { name: string; initial: UiRect; } ): UiRect;
	nativePage(
		frame: UiAuthoredFrame,
		spec: { layout: AuthoredLayout; px: number; py: number; exclude?: readonly number[]; }
	): void;
}

/*
================
ExchangeWindowNote

One text-box line as exchange-hud.ts keeps it: its v1.696 text key,
the name it formats, its colour.
================
*/
export interface ExchangeWindowNote {
	readonly key: string;
	readonly name: string;
	readonly color: readonly [number, number, number, number];
}

/*
================
ExchangeWindowView

One frame of the window: the trade state and everything the drawing
reads, gathered by ui.ts where it all lives. later and laterRoot are
the v1.696 window and its ginterface root, both only while an exchange
is open under the later skin. notes is the trade's text-box list
(exchange-hud.ts owns it; resetNotes clears it for a closed window).
dismissGoldDialog closes the gold draft over the exchange and drops
its focus.
================
*/
export interface ExchangeWindowView {
	readonly draw: ReturnType<typeof createHudDraw>;
	readonly state: ExchangeState | undefined;
	readonly entities: UiView["entities"];
	readonly localGid: number | undefined;
	readonly later: AuthoredLayout | null;
	readonly laterRoot: AuthoredControl | undefined;
	readonly root: AuthoredControl | undefined;
	readonly classicPage: AuthoredLayout | undefined;
	readonly goldOpen: boolean;
	readonly dismissGoldDialog: () => void;
	readonly notes: readonly ExchangeWindowNote[];
	readonly resetNotes: () => void;
	readonly hudCopy: ( key: string ) => string;
	readonly v1696Copy: ( key: string ) => string;
	readonly iconPath: ( value: string | undefined ) => string | null;
	readonly itemSlots: HudItemSlotContext;
}

/*
================
pageNode
================
*/
function pageNode( page: AuthoredLayout, id: number ): AuthoredControl {
	return Object.values( page ).find( node => node.id === id )!;
}

/*
================
paintExchangeSide

One side's twelve slots: the icon and its count, the locked side's
wash over all twelve (6B21B0 / 6B2120), and the slot controls.
================
*/
function paintExchangeSide(
	frame: UiAuthoredFrame,
	view: ExchangeWindowView,
	side: {
		readonly page: AuthoredLayout;
		readonly px: number;
		readonly py: number;
		readonly rows: ExchangeState["theirs"];
		readonly base: number;
		readonly mine: boolean;
		readonly locked: boolean;
	}
) {
	const prefix = side.mine ? "exchange-my:" : "exchange-their:";
	for ( let slot = 0; slot < SLOT_COUNT; slot++ ) {
		const node = pageNode( side.page, side.base + slot ),
			r = authoredRect( node, side.px, side.py ),
			row = side.rows.find( offer => offer.slot === slot );
		const icon = row ? view.iconPath( row.item.icon ) : null;
		if ( row && icon ) {
			view.draw.image( frame, r, icon );
			view.draw.itemEffects( frame, view.itemSlots, prefix + slot, row.item, r );
			view.draw.itemCount( frame, view.itemSlots, row.item, r );
		}
		if ( side.locked ) {
			const overlay = itemSlotExchangeOverlay( r );
			view.draw.image( frame, overlay.rect, overlay.path, frame.white, overlay.uv );
		}
		frame.controls.push( {
			id: prefix + slot,
			label: row?.item.name ?? "Exchange slot " + slot,
			rect: r,
			kind: "button",
			disabled: side.mine && side.locked
		} );
	}
}

/*
================
paintLaterContent

Port-only, not native (v1.696 interface, #5118): what the later
CIFExchange puts in its page. Each subframe's caption names its side
(0xa499b0); the visual boxes 150 / 250 show the partner's and the own
head shot (0xa48a50 aims each view at "Bip01 Head", 0xa484e0 draws
it); the text box 304 lists the trade's notes. Left out: the untraced
name flash 153 and the distrust blink 155 / 156 (its warning reaches
the text box instead).
================
*/
function paintLaterContent(
	frame: UiAuthoredFrame,
	view: ExchangeWindowView,
	page: AuthoredLayout,
	px: number,
	py: number,
	partner: UiView["entities"][number] | undefined
) {
	const self = view.entities.find( entity => entity.gid === view.localGid );
	for (
		const [subframe, who] of [
			[ page.GDR_EXCHANGE_OTHER_SUBFRAME, partner ],
			[ page.GDR_EXCHANGE_MY_SUBFRAME, self ]
		] as const
	) {
		if ( !subframe || !who ) continue;
		const caption = view.v1696Copy( EXCHANGE_ITEMS )
			.replace( "%s", () => who.guildName || view.v1696Copy( EXCHANGE_NO_GUILD ) )
			.replace( "%s", () => who.name );
		const r = authoredRect( subframe, px, py );
		frame.quads.push(
			...frame.text.quads(
				caption,
				[
					r[0] + EXCHANGE_CAPTION_X,
					r[1] + EXCHANGE_CAPTION_Y,
					r[2] - 2 * EXCHANGE_CAPTION_X,
					EXCHANGE_CAPTION_H
				],
				frame.full,
				frame.white,
				{ hAlign: 1, vAlign: 1, overflow: "ellipsis" }
			)
		);
	}
	for (
		const [box, gid] of [
			[ page.GDR_EXCHANGE_USER_VISUAL, partner?.gid ],
			[ page.GDR_EXCHANGE_PLAYER_VISUAL, view.localGid ]
		] as const
	) {
		if ( !box || !gid ) continue;
		const r = authoredRect( box, px, py );
		frame.quads.push( {
			portraitGid: gid,
			texture: "__portrait",
			rect: [
				r[0] + EXCHANGE_PORTRAIT_INSET,
				r[1] + EXCHANGE_PORTRAIT_INSET,
				r[2] - 2 * EXCHANGE_PORTRAIT_INSET,
				r[3] - 2 * EXCHANGE_PORTRAIT_INSET
			],
			uv: [ 0, 0, 1, 1 ],
			color: frame.white,
			clip: r
		} );
	}
	const box = page.GDR_EXCHANGE_TEXT_BOX;
	if ( !box ) return;
	const r = authoredRect( box, px, py ), width = r[2] - 2 * EXCHANGE_NOTE_INSET;
	// CIFTextBox wraps each line to the box and shows the newest.
	const rows = view.notes.flatMap( note =>
		textLines(
			view.v1696Copy( note.key ).replace( "%s", () => note.name ),
			width,
			value => frame.text.run( value, 0 ).width
		).map( line => ({ line, color: note.color }) )
	);
	const shown = rows.slice( -Math.floor( (r[3] - 2 * EXCHANGE_NOTE_INSET) / EXCHANGE_NOTE_LINE ) );
	shown.forEach( ( row, index ) => {
		const y = r[1] + EXCHANGE_NOTE_INSET + index * EXCHANGE_NOTE_LINE;
		frame.quads.push(
			...frame.text.quads( row.line, [ r[0] + EXCHANGE_NOTE_INSET, y, width, EXCHANGE_NOTE_LINE ], r, [
				...row.color
			], { vAlign: 1 } )
		);
	} );
}

/*
================
drawExchangeWindow
================
*/
export function drawExchangeWindow(
	frame: UiAuthoredFrame,
	paint: ExchangePaint,
	view: ExchangeWindowView
) {
	const { draw, state } = view;
	// Port-only, not native (v1.696 interface, #5118): the later
	// window's size and page, the v1.696 ginterface root (GDR_EXCHANGE,
	// 365x500) with the later resinfo page (resinfo\ifexchange.txt)
	// when both are loaded, else the v1.150 pair unchanged.
	const laterPage = !!(view.later && view.laterRoot),
		root = laterPage ? view.laterRoot : view.root,
		page = laterPage ? view.later : view.classicPage;
	if ( !state?.open || !root || !page ) {
		view.resetNotes();
		if ( view.goldOpen ) view.dismissGoldDialog();
		return;
	}
	if ( state.ownLocked && view.goldOpen ) view.dismissGoldDialog();
	const admission = draw.beginWindow( frame ),
		[px, py] = paint.windowOrigin( frame, {
			name: "Exchange",
			initial: [
				Math.max( 0, frame.w / 2 - root.rect[2] - CENTRE_GAP ),
				Math.max( 0, (frame.h - root.rect[3]) / 2 ),
				root.rect[2],
				root.rect[3]
			]
		} ),
		partner = view.entities.find( entity => entity.gid === state.partner );
	const finalTransfer = exchangeFinalTransfer( state );
	draw.nativeFrame(
		frame,
		root,
		px,
		py,
		// The later title is the bare caption: its subframes name both sides.
		finalTransfer ?
			"Prize binds to account" :
			view.hudCopy( root.text ) + (partner && !laterPage ? " - " + partner.name : ""),
		"exchange-close"
	);
	paint.nativePage( frame, { layout: page, px, py, exclude: laterPage ? LATER_PAGE_SKIP : CLASSIC_PAGE_SKIP } );
	for ( const id of SIDE_CAPTION_NODES ) {
		const node = pageNode( page, id );
		// On the classic page the warning takes the title. Keep the partner visible above their offer.
		const nameOffer = finalTransfer && !laterPage && id === SIDE_CAPTION_NODES[0] && partner;
		draw.authoredText( frame, node, px, py, nameOffer ? partner.name : view.hudCopy( node.text ) );
	}
	paintExchangeSide( frame, view, {
		page,
		px,
		py,
		rows: state.theirs,
		base: PARTNER_SLOT_BASE,
		mine: false,
		locked: state.theirLocked
	} );
	paintExchangeSide( frame, view, {
		page,
		px,
		py,
		rows: state.own,
		base: OWN_SLOT_BASE,
		mine: true,
		locked: state.ownLocked
	} );
	const theirGold = pageNode( page, THEIR_GOLD_NODE ), ownGold = pageNode( page, OWN_GOLD_NODE );
	draw.authoredText( frame, { ...theirGold, rect: THEIR_GOLD_RECT }, px, py, String( state.theirGold ) );
	draw.authoredText( frame, { ...ownGold, rect: OWN_GOLD_RECT }, px, py, String( state.ownGold ) );
	draw.authoredButton(
		frame,
		pageNode( page, MONEY_BUTTON_NODE ),
		px,
		py,
		"exchange-gold-set",
		view.hudCopy( "UIIT_STT_GOLD" ),
		state.ownLocked
	);
	// 6B21B0 (CIFExchange_SetConfirmMode): 0xB095 [1] accepting the
	// own lock (75B450) turns confirm mode on, which relabels this
	// button UIIT_CTL_ACKNOWLEDGMENT ("Approve") at 6B21F6. It stays
	// disabled until the partner locks too (6B1F40 / 540740), and
	// 0xB34A [1] (75B4B0) only disables it again (6B1F30).
	const confirm = pageNode( page, CONFIRM_BUTTON_NODE );
	draw.authoredLabeledButton(
		frame,
		confirm,
		px,
		py,
		"exchange-confirm",
		state.ownLocked && finalTransfer ? "Bind" : state.ownLocked ?
			view.hudCopy( "UIIT_CTL_ACKNOWLEDGMENT" ) || view.hudCopy( confirm.text ) :
			view.hudCopy( confirm.text ),
		state.approved || state.ownLocked && !state.theirLocked
	);
	const cancel = pageNode( page, CANCEL_BUTTON_NODE );
	draw.authoredLabeledButton( frame, cancel, px, py, "exchange-cancel", view.hudCopy( cancel.text ) );
	if ( laterPage ) paintLaterContent( frame, view, page, px, py, partner );
	paint.endWindow( frame, admission, ADMISSION_OWNER );
}
