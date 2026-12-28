/*
===========================================================================

chat-panel-window.ts - draws the Chat panel window

The Chat panel: its box, channel buttons, paged channel history, recipient
and message edits and the send button. The channel, page, draft and
selection stay in ui.ts and come back clamped.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { chatLinkSpans } from "@/engine/foundation/gameplay/chat-item-links";
import { CHAT_PANEL_CHANNELS, chatPanelLabels } from "@/engine/foundation/ui/chat-panel-copy";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

const PANEL = "Chat";
const PANEL_WIDTH = 380;
const PANEL_HEIGHT = 420;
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
const HISTORY_CLIP: readonly [number, number, number, number] = [ 20, 76, 340, 205 ];
const VISIBLE_ROWS = 7;
const PAGER_Y = 244;
const PAGER_WIDTH = 160;
const PAGER_NEXT_X = 195;
const EDIT_X = 22;
const EDIT_WIDTH = 336;
const EDIT_HEIGHT = 26;
const TARGET_Y = 280;
const TARGET_LENGTH = 127;
const MESSAGE_Y = 310;
const MESSAGE_LENGTH = 140;
const SEND_X = 250;
const SEND_Y = 345;
const SEND_WIDTH = 108;
const GOLD: Color = [ .94, .85, .63, 1 ];
const EDIT_BG: Color = [ .02, .03, .02, 1 ];
const SELECTION_BG: Color = [ .3, .5, .8, .35 ];

/*
================
ChatPanelPaint

The step's bound drawing helpers, lent by ui.ts.
================
*/
export interface ChatPanelPaint {
	beginWindow(): readonly [number, number, number, number];
	endWindow( admission: readonly [number, number, number, number] ): void;
	windowBox( name: string, x: number, y: number, width: number, height: number, tile: string ): void;
	closeButton( x: number, y: number, id: CloseControlId ): void;
	button(
		id: string,
		value: string,
		x: number,
		y: number,
		width: number,
		disabled?: boolean,
		selected?: boolean
	): void;
	label( value: string, x: number, y: number, color: Color, clip: UiRect ): void;
	rect( r: UiRect, color: Color, textureId?: string, uv?: UiRect, clip?: UiRect ): void;
}

/*
================
ChatPanelView

One frame of the panel: the live chat state, the kept channel, page, draft,
selection and focus, and the lookups the rows need.
================
*/
export interface ChatPanelView {
	readonly game: GameplayState | null | undefined;
	readonly channel: number;
	readonly page: number;
	readonly text: string;
	readonly target: string;
	readonly selection: readonly number[];
	readonly composing: boolean;
	readonly focus: string | null;
	readonly chatLinks: boolean;
	readonly windowTile: string;
	readonly entityName: ( gid: number | undefined ) => string | undefined;
	readonly copy: ( key: string ) => string;
}

/*
================
ChatPanelResult

The page the row count clamped; the caller writes it back.
================
*/
export interface ChatPanelResult {
	readonly page: number;
}

/*
================
drawChatPanelWindow
================
*/
export function drawChatPanelWindow(
	frame: UiAuthoredFrame,
	draw: ChatPanelPaint,
	view: ChatPanelView
): ChatPanelResult {
	const admission = draw.beginWindow();
	const px = Math.max( PANEL_MIN_X, (frame.w - PANEL_WIDTH) / 2 ),
		py = Math.max( PANEL_MIN_Y, (frame.h - PANEL_HEIGHT) / 2 );
	draw.windowBox( PANEL, px, py, PANEL_WIDTH, PANEL_HEIGHT, view.windowTile );
	draw.closeButton( px + CLOSE_OFFSET_X, py + CLOSE_OFFSET_Y, panelCloseId( PANEL ) );
	const labels = chatPanelLabels( view.copy );
	for ( const [i, [id, name]] of CHAT_PANEL_CHANNELS.entries() ) {
		draw.button(
			"chat-channel:" + id,
			view.copy( name ),
			px + CHANNEL_X + i * CHANNEL_PITCH,
			py + CHANNEL_Y,
			CHANNEL_WIDTH,
			false,
			view.channel === id
		);
	}
	const history = view.game?.chat?.lines.filter( line =>
		line.channel === view.channel ||
		(view.channel === 1 && (line.channel === 3 || line.channel === 6))
	) ?? [];
	let page = view.page;
	const maxPage = Math.max( 0, Math.ceil( history.length / VISIBLE_ROWS ) - 1 );
	page = Math.min( page, maxPage );
	const end = history.length - page * VISIBLE_ROWS,
		visible = history.slice( Math.max( 0, end - VISIBLE_ROWS ), end );
	for ( const [i, line] of visible.entries() ) {
		const sender = line.name || view.entityName( line.gid ) ||
			view.copy( "UIIT_PORT_CHAT_PANEL_UNKNOWN_SPEAKER" );
		const speaker = line.outgoing && line.channel === 2 ?
			tooltipFormat( view.copy( "UIIT_PORT_CHAT_PANEL_TO" ), sender ) + ": " :
			sender + ": ";
		draw.label(
			speaker + chatLinkSpans( line.text, line.links, view.chatLinks ).text,
			px + HISTORY_X,
			py + HISTORY_Y + i * HISTORY_STEP,
			frame.white,
			[ px + HISTORY_CLIP[0], py + HISTORY_CLIP[1], HISTORY_CLIP[2], HISTORY_CLIP[3] ]
		);
	}
	if ( history.length > VISIBLE_ROWS ) {
		draw.button( "chat-older", labels.older, px + HISTORY_X, py + PAGER_Y, PAGER_WIDTH, end <= VISIBLE_ROWS );
		draw.button( "chat-newer", labels.newer, px + PAGER_NEXT_X, py + PAGER_Y, PAGER_WIDTH, page === 0 );
	}
	const editBox = ( id: string, name: string, value: string, yy: number, maxLength: number ) => {
		const r: UiRect = [ px + EDIT_X, yy, EDIT_WIDTH, EDIT_HEIGHT ];
		frame.controls.push( {
			id,
			label: name,
			kind: "text",
			value,
			rect: r,
			maxLength,
			textInsets: [ 6, 0, 0, 0 ]
		} );
		draw.rect( r, EDIT_BG );
		frame.quads.push(
			...frame.text.quads(
				value || name,
				[ r[0] + 6, r[1] + 2, r[2] - 6, 22 ],
				r,
				value ? frame.white : GOLD,
				{ vAlign: 0, overflow: "clip" }
			)
		);
		if ( view.focus !== id ) return;
		const from = view.selection[0] ?? 0,
			to = view.selection[1] ?? from,
			prefix = frame.text.run( value.slice( 0, from ) ),
			selected = frame.text.run( value.slice( from, to ) );
		if ( to > from ) {
			draw.rect(
				[ r[0] + 6 + prefix.width, r[1] + 2, selected.width, 20 ],
				SELECTION_BG,
				"",
				[ 0, 0, 1, 1 ],
				r
			);
		}
		draw.rect( [ r[0] + 6 + prefix.width, r[1] + 3, 1, 19 ], GOLD, "", [ 0, 0, 1, 1 ], r );
		if ( view.composing ) {
			draw.rect(
				[ r[0] + 6, r[1] + 23, frame.text.run( value ).width, 1 ],
				GOLD,
				"",
				[ 0, 0, 1, 1 ],
				r
			);
		}
	};
	if ( view.channel === 2 ) editBox( "chat-target", labels.recipient, view.target, py + TARGET_Y, TARGET_LENGTH );
	editBox( "chat-text", labels.message, view.text, py + MESSAGE_Y, MESSAGE_LENGTH );
	draw.button(
		"chat-send",
		labels.send,
		px + SEND_X,
		py + SEND_Y,
		SEND_WIDTH,
		!view.text.trim() || !!view.game?.chat?.pending || (view.channel === 2 && !view.target.trim())
	);
	draw.endWindow( admission );
	return { page };
}
