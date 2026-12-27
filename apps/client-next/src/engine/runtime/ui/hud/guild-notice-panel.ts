/*
===========================================================================

guild-notice-panel.ts - the guild window's notice panel

The authored notice contents page (ifguildnotifycontents) drawn at the
guild window's notice panel: its frame pieces, the scrolling notice text
and its bar, and the close button. ui.ts keeps the notice state and the
copies; this module draws the panel.

===========================================================================
*/
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { textBoxLines } from "@/engine/foundation/ui/text-lines";
import type { UiAuthoredFrame } from "../frame/frame-contract";

// One line of the notice text: 18 pixels tall, inside a 117 third.
const LINE_HEIGHT = 18;
const NOTICE_WIDTH = 440;
const NOTICE_HEIGHT = 177;
// Six native baselines need 108 pixels; clip within the 117-pixel backing,
// rather than cutting the sixth glyph row at the authored 101.
const BODY_HEIGHT = 108;

/*
================
GuildNoticePaint

The frame's own drawing steps, lent by ui.ts, and a glyph width probe for
wrapping the notice text into its board.
================
*/
export interface GuildNoticePaint {
	readonly frame: UiAuthoredFrame;
	authoredChrome( node: AuthoredControl, ox: number, oy: number ): void;
	authoredLabeledButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		caption: string,
		disabled?: boolean
	): void;
	measure( value: string ): number;
}

/*
================
GuildNoticeView

The notice contents layout, where the panel stands and how big it is,
the notice text, the scroll position lookup and the text lookup.
================
*/
export interface GuildNoticeView {
	readonly page: AuthoredLayout;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly contents: string;
	readonly position: ( lines: number, visible: number ) => number;
	readonly copy: ( key: string ) => string;
}

/*
================
drawGuildNoticePanel

The notice panel at its place: the three authored pieces grown to the
panel's size, the wrapped notice text with its bar, and the close button.
================
*/
export function drawGuildNoticePanel( paint: GuildNoticePaint, view: GuildNoticeView ) {
	const { frame } = paint, { page, x: px, y: py, width, height, copy } = view;
	const at = ( id: number ) => Object.values( page ).find( node => node.id === id )!;
	const dx = width - NOTICE_WIDTH, dy = height - NOTICE_HEIGHT;
	for ( const id of [ 2, 3, 1 ] ) {
		const node = at( id ), r = node.rect;
		paint.authoredChrome(
			{ ...node, rect: [ r[0], r[1] + (id === 2 ? dy : 0), r[2] + dx, r[3] + (id === 2 ? 0 : dy) ] },
			px,
			py
		);
	}
	const body: [number, number, number, number] = [ px + 27, py + 27, 371 + dx, BODY_HEIGHT + dy ];
	const lines = textBoxLines( view.contents, body[2], value => paint.measure( value ) );
	const visible = Math.max( 1, Math.ceil( body[3] / LINE_HEIGHT ) ),
		offset = view.position( lines.length, visible );
	frame.controls.push( {
		id: "guild-notice-body",
		label: lines.slice( offset, offset + visible ).join( "\n" ),
		rect: body,
		kind: "region"
	} );
	lines.slice( offset, offset + visible ).forEach( ( line, index ) =>
		frame.quads.push(
			...frame.text.quads(
				line,
				[ body[0], body[1] + index * LINE_HEIGHT, body[2], LINE_HEIGHT ],
				body,
				frame.white,
				{ vAlign: 0, overflow: "clip" }
			)
		)
	);
	const scroll = chatScrollbar(
		"guild-notice-scroll",
		[ px + 406 + dx, py + 32, 16, 75 + dy ],
		lines.length,
		visible,
		Math.max( 0, lines.length - visible - offset ),
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls.map( c => ({ ...c, disabled: lines.length <= visible }) ) );
	const confirm = at( 4 );
	paint.authoredLabeledButton(
		{ ...confirm, rect: [ confirm.rect[0] + dx / 2, confirm.rect[1] + dy, 76, 24 ] },
		px,
		py,
		"guild-notice-close",
		copy( confirm.text )
	);
}
