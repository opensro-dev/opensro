/*
===========================================================================

whole-chat-window.ts - draws the one-line entry window items open

CIFWholeChat (ginterface GDR_WHOLE_CHAT, resinfo ifwholechat.txt): an edit
box, the item's count, Use and Cancel. The Global Chatting item opens it
natively; the name-change scroll reuses the same frame under its own title
(#1689, port-only). Each window's state, its item and its checks stay with
its owner (global-chat-hud.ts, name-change-hud.ts).

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";

type WindowMark = readonly [number, number, number, number];

/*
================
WholeChatPaint

The frame primitives ui.ts lends this window.
================
*/
export interface WholeChatPaint {
	beginWindow( frame: UiAuthoredFrame ): WindowMark;
	endWindow( frame: UiAuthoredFrame, mark: WindowMark, owner: string ): void;
	windowOrigin( frame: UiAuthoredFrame, spec: { name: string; initial: UiRect; } ): UiRect;
	nativeFrame(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; px: number; py: number; caption: string; closeId: CloseControlId; }
	): void;
	nativePage(
		frame: UiAuthoredFrame,
		spec: { layout: AuthoredLayout; px: number; py: number; exclude?: readonly number[]; }
	): void;
	authoredText(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; value: string; }
	): void;
	authoredLabeledButton(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; caption: string; disabled?: boolean; }
	): void;
}

/*
================
WholeChatEntry

One open entry window. prefix starts its control ids, panel names its
placement, count is what is left of the item and canUse the owner's own
check. edit draws the text box at the authored control: ui.ts owns the
focus, selection and caret.
================
*/
interface WholeChatEntry {
	readonly panel: string;
	readonly prefix: string;
	readonly title: string;
	readonly count: number;
	readonly canUse: boolean;
	readonly edit: ( node: AuthoredControl, px: number, py: number ) => void;
}

// The controls drawn below with live values, left out of the page's chrome:
// the edit box, the count and the two buttons.
const LIVE_CONTROLS = [ 31, 32, 35, 36 ] as const;
const EDIT_NAME = "GDR_WHOLE_CHAT_EDITBOX_INPUT";
const COUNT_NAME = "GDR_WHOLE_CHAT_ODDITEM";
const USE_NAME = "GDR_WHOLE_CHAT_BTN_OK";
const CANCEL_NAME = "GDR_WHOLE_CHAT_BTN_CANCEL";

/*
================
drawWholeChatWindow

Use waits for an item left (6D1D90) and the owner's check. The frame's
close and Cancel have the same effect but need two control ids.
================
*/
export function drawWholeChatWindow( frame: UiAuthoredFrame, draw: WholeChatPaint, entry: WholeChatEntry ) {
	const layout = frame.hud?.windows.ifwholechat, root = frame.hud?.root.GDR_WHOLE_CHAT;
	if ( !layout || !root ) return;
	const [, , width, height] = root.rect, nodes = Object.values( layout );
	const byName = ( name: string ) => nodes.find( node => node.name === name );
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: entry.panel,
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
	const button = ( name: string, id: string, disabled: boolean ) => {
		const node = byName( name );
		if ( !node ) return;
		draw.authoredLabeledButton( frame, { node, ox: px, oy: py, id, caption: frame.copy( node.text ), disabled } );
	};

	draw.nativeFrame( frame, { node: root, px, py, caption: entry.title, closeId: `${entry.prefix}-close` } );
	draw.nativePage( frame, { layout, px, py, exclude: LIVE_CONTROLS } );
	const edit = byName( EDIT_NAME ), count = byName( COUNT_NAME );
	if ( edit ) entry.edit( edit, px, py );
	if ( count ) draw.authoredText( frame, { node: count, ox: px, oy: py, value: String( entry.count ) } );
	button( USE_NAME, `${entry.prefix}-use`, entry.count === 0 || !entry.canUse );
	button( CANCEL_NAME, `${entry.prefix}-exit`, false );
	draw.endWindow( frame, mark, "service:" + entry.panel );
}
