/*
===========================================================================

chat-panel-window.ts - draws the Chat panel window

The Chat panel: its box, channel buttons, paged channel history, recipient
and message edits and the send button. The channel, page, drafts and
selection stay in ui.ts, which keeps the page this returns.

===========================================================================
*/
import type { ChatLine, GameplayState } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { chatLinkSpans } from "@/engine/foundation/gameplay/chat-item-links";
import { CHAT_PANEL_CHANNELS, chatPanelLabels } from "@/engine/foundation/ui/chat-panel-copy";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import { portWindowTile } from "@/engine/foundation/ui/window-box";
import type { UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";

type Color = UiQuad["color"];

const PANEL = "Chat";
const PANEL_WIDTH = 380;
const PANEL_HEIGHT = 420;
// It is centred as if it were a little taller than its box.
const PLACED_HEIGHT = 440;
const PANEL_MIN_X = 12;
const PANEL_MIN_Y = 150;
const CLOSE_OFFSET_X = 354;
const CLOSE_OFFSET_Y = 10;
const CHANNEL_X = 20;
const CHANNEL_Y = 42;
const CHANNEL_PITCH = 68;
const CHANNEL_WIDTH = 64;
const HISTORY_X = 22;
const HISTORY_Y = 78;
const HISTORY_STEP = 22;
const HISTORY_CLIP: UiRect = [ 20, 76, 340, 205 ];
const VISIBLE_ROWS = 7;
const PAGER_Y = 244;
const PAGER_WIDTH = 160;
const PAGER_NEXT_X = 195;
const EDIT_X = 22;
const EDIT_WIDTH = 336;
const EDIT_HEIGHT = 26;
// The value is drawn this far into the box.
const TEXT_INSET = 6;
const TARGET_Y = 280;
const TARGET_LENGTH = 127;
const MESSAGE_Y = 310;
const MESSAGE_LENGTH = 140;
const SEND_X = 250;
const SEND_Y = 345;
const SEND_WIDTH = 108;
// Chat channels by their wire number. The All tab also shows what a game
// master says and the global chat.
const ALL = 1;
const WHISPER = 2;
const ALSO_IN_ALL: readonly number[] = [ 3, 6 ];
const GOLD: Color = [ .94, .85, .63, 1 ];
const EDIT_BG: Color = [ .02, .03, .02, 1 ];
const SELECTION_BG: Color = [ .3, .5, .8, .35 ];

type ChatPanelPaint =
	& Pick<WindowButtonPaint, "beginWindow" | "endWindow" | "windowBox" | "closeButton" | "button">
	& {
		label(
			frame: UiAuthoredFrame,
			spec: { value: string; x: number; y: number; color: Color; clip: UiRect; }
		): void;
		rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: Color; clip?: UiRect; } ): void;
	};

/*
================
ChatPanelView

One frame of the panel: the live chat state, the kept channel, page, drafts,
selection and focus, and the lookups the rows need.
================
*/
export interface ChatPanelView {
	readonly game: GameplayState | null | undefined;
	readonly channel: number;
	readonly page: number;
	readonly text: string;
	readonly target: string;
	readonly selection: readonly (number | undefined)[];
	readonly composing: boolean;
	readonly focus: string | null;
	readonly chatLinks: boolean;
	readonly entityName: ( gid: number | undefined ) => string | undefined;
}

/*
================
EditField

One edit line at the panel's place px, y. name stands in it while it is
empty.
================
*/
interface EditField {
	readonly id: string;
	readonly name: string;
	readonly value: string;
	readonly px: number;
	readonly y: number;
	readonly maxLength: number;
}

/*
================
lineText

A line of the history with who said it, or whom it went to.
================
*/
function lineText( frame: UiAuthoredFrame, view: ChatPanelView, line: ChatLine ): string {
	const sender = line.name || view.entityName( line.gid ) || frame.copy( "UIIT_PORT_CHAT_PANEL_UNKNOWN_SPEAKER" );
	const speaker = line.outgoing && line.channel === WHISPER ?
		tooltipFormat( frame.copy( "UIIT_PORT_CHAT_PANEL_TO" ), sender ) :
		sender;
	return speaker + ": " + chatLinkSpans( line.text, line.links, view.chatLinks ).text;
}

/*
================
drawCursor

The selection, the caret and the line under a word still being composed.
================
*/
function drawCursor( frame: UiAuthoredFrame, draw: ChatPanelPaint, view: ChatPanelView, value: string, r: UiRect ) {
	const from = view.selection[0] ?? 0, to = view.selection[1] ?? from;
	const width = ( part: string ) => frame.text.run( part ).width;
	const left = r[0] + TEXT_INSET, caret = left + width( value.slice( 0, from ) );
	if ( to > from ) {
		const selected: UiRect = [ caret, r[1] + 2, width( value.slice( from, to ) ), 20 ];
		draw.rect( frame, { r: selected, color: SELECTION_BG, clip: r } );
	}
	draw.rect( frame, { r: [ caret, r[1] + 3, 1, 19 ], color: GOLD, clip: r } );
	if ( view.composing ) draw.rect( frame, { r: [ left, r[1] + 23, width( value ), 1 ], color: GOLD, clip: r } );
}

/*
================
drawEdit
================
*/
function drawEdit( frame: UiAuthoredFrame, draw: ChatPanelPaint, view: ChatPanelView, field: EditField ) {
	const { id, name, value, px, y, maxLength } = field;
	const r: UiRect = [ px + EDIT_X, y, EDIT_WIDTH, EDIT_HEIGHT ];
	frame.controls.push( {
		id,
		label: name,
		kind: "text",
		value,
		rect: r,
		maxLength,
		textInsets: [ TEXT_INSET, 0, 0, 0 ]
	} );
	draw.rect( frame, { r, color: EDIT_BG } );
	const at: UiRect = [ r[0] + TEXT_INSET, r[1] + 2, r[2] - TEXT_INSET, 22 ];
	const color = value ? frame.white : GOLD;
	frame.quads.push( ...frame.text.quads( value || name, at, r, color, { vAlign: 0, overflow: "clip" } ) );
	if ( view.focus === id ) drawCursor( frame, draw, view, value, r );
}

/*
================
drawHistory

The channel's lines on the open page, oldest first, and the pager. Returns
the page shown: fewer lines have fewer pages.
================
*/
function drawHistory( frame: UiAuthoredFrame, draw: ChatPanelPaint, view: ChatPanelView, px: number, py: number ) {
	const lines =
		view.game?.chat?.lines.filter( line =>
			line.channel === view.channel || (view.channel === ALL && ALSO_IN_ALL.includes( line.channel ))
		) ?? [];
	const page = Math.min( view.page, Math.max( 0, Math.ceil( lines.length / VISIBLE_ROWS ) - 1 ) );
	const end = lines.length - page * VISIBLE_ROWS, labels = chatPanelLabels( frame.copy );
	const clip: UiRect = [ px + HISTORY_CLIP[0], py + HISTORY_CLIP[1], HISTORY_CLIP[2], HISTORY_CLIP[3] ];
	for ( const [i, line] of lines.slice( Math.max( 0, end - VISIBLE_ROWS ), end ).entries() ) {
		draw.label( frame, {
			value: lineText( frame, view, line ),
			x: px + HISTORY_X,
			y: py + HISTORY_Y + i * HISTORY_STEP,
			color: frame.white,
			clip
		} );
	}
	if ( lines.length <= VISIBLE_ROWS ) return page;
	const pager = { y: py + PAGER_Y, width: PAGER_WIDTH };
	draw.button( frame, {
		...pager,
		id: "chat-older",
		value: labels.older,
		x: px + HISTORY_X,
		disabled: end <= VISIBLE_ROWS
	} );
	draw.button( frame, {
		...pager,
		id: "chat-newer",
		value: labels.newer,
		x: px + PAGER_NEXT_X,
		disabled: page === 0
	} );
	return page;
}

/*
================
drawChatPanelWindow

Returns the page of the history to keep.
================
*/
export function drawChatPanelWindow( frame: UiAuthoredFrame, draw: ChatPanelPaint, view: ChatPanelView ): number {
	const { channel, text, target } = view, mark = draw.beginWindow( frame ), labels = chatPanelLabels( frame.copy );
	const px = Math.max( PANEL_MIN_X, (frame.w - PANEL_WIDTH) / 2 );
	const py = Math.max( PANEL_MIN_Y, (frame.h - PLACED_HEIGHT) / 2 );
	draw.windowBox( frame, {
		title: PANEL,
		x: px,
		y: py,
		width: PANEL_WIDTH,
		height: PANEL_HEIGHT,
		tile: portWindowTile()
	} );
	draw.closeButton( frame, px + CLOSE_OFFSET_X, py + CLOSE_OFFSET_Y, panelCloseId( PANEL ) );
	for ( const [i, [id, name]] of CHAT_PANEL_CHANNELS.entries() ) {
		draw.button( frame, {
			id: "chat-channel:" + id,
			value: frame.copy( name ),
			x: px + CHANNEL_X + i * CHANNEL_PITCH,
			y: py + CHANNEL_Y,
			width: CHANNEL_WIDTH,
			selected: channel === id
		} );
	}
	const page = drawHistory( frame, draw, view, px, py );
	if ( channel === WHISPER ) {
		drawEdit( frame, draw, view, {
			id: "chat-target",
			name: labels.recipient,
			value: target,
			px,
			y: py + TARGET_Y,
			maxLength: TARGET_LENGTH
		} );
	}
	drawEdit( frame, draw, view, {
		id: "chat-text",
		name: labels.message,
		value: text,
		px,
		y: py + MESSAGE_Y,
		maxLength: MESSAGE_LENGTH
	} );
	draw.button( frame, {
		id: "chat-send",
		value: labels.send,
		x: px + SEND_X,
		y: py + SEND_Y,
		width: SEND_WIDTH,
		disabled: !text.trim() || !!view.game?.chat?.pending || (channel === WHISPER && !target.trim())
	} );
	draw.endWindow( frame, mark );
	return page;
}
