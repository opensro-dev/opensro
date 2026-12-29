/*
===========================================================================

text-message-box.ts - geometry of a plain text message box with Yes and No

The CIFMessageBox frame (525D60) sized around lines of body text, with the
centred Yes/No pair the drop warning and the resurrection question use.
This module only places rects; the caller owns text and input.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { guideTokens, hasSml2Markup } from "./guide-content";
import { messageBox } from "./message-box";
import { textLines } from "./text-lines";

// CIFSimpleMessageBox_SetTextAndResize (52DB20) sets the chat block's wrap
// width to 0x258 before appending the text; ResizeToText then grows the box.
const WRAP_WIDTH = 600;
// 6888C0 seeds 360x151; 52BCF0 grows it by the body plus (60,122).
const MIN_WIDTH = 360;
const MIN_HEIGHT = 151;
const BODY_MARGIN_X = 60;
const BODY_MARGIN_Y = 122;
// 52E720 places the body at (30,65); 52A0F0 spaces its lines 23 apart.
const BODY_X = 30;
const BODY_Y = 65;
const LINE_HEIGHT = 23;
// The centred Yes/No pair: 76 wide, 37 above the bottom.
const BUTTON_WIDTH = 76;
const BUTTON_HEIGHT = 24;
const BUTTON_BOTTOM = 37;
const YES_OFFSET = -81;
const NO_OFFSET = 5;
// Port-only: the pair with words of its own, wide enough for a short phrase each.
const PHRASE_WIDTH = 104;
const PHRASE_GAP = 4;

/*
================
messageBoxLines

The body lines 52DB20 draws: each authored line wrapped at 600 px with the
chat block's breaks (chat-layout's textLines).
================
*/
export function messageBoxLines( lines: readonly string[], measure: ( value: string ) => number ): string[] {
	return lines.flatMap( line => textLines( line, WRAP_WIDTH, measure ) );
}

/*
================
MarkupLine

One authored line of a body. color is what its first words ask for, null when
they leave it to the box.
================
*/
interface MarkupLine {
	value: string;
	color: UiQuad["color"] | null;
}

/*
================
markupBody

The authored lines of one message box body. 52DB20 appends SML2 text
(Text_HasSml2Markup, 843100) through the text board, which applies its
scopes and starts a new line at each <br>, so a body such as
UIIT_MSG_MSGBOX_ASK_REBIRTH_MUTATION never shows its tags (opensro#3002).
The lines are the text between breaks, an empty line for each doubled
<br>; the caller draws them and owns their alignment. Plain text is one
line, and markup the text board cannot read falls back to the raw text as
the other SML2 boxes do.
================
*/
export function markupBody( source: string ): readonly MarkupLine[] {
	const plain = [ { value: source, color: null } ];
	if ( !hasSml2Markup( source ) ) return plain;
	let tokens;
	try {
		tokens = guideTokens( source );
	} catch {
		return plain;
	}
	const lines: MarkupLine[] = [ { value: "", color: null } ];
	for ( const token of tokens ) {
		if ( token.kind === "break" ) lines.push( { value: "", color: null } );
		if ( token.kind !== "text" ) continue;
		const line = lines.at( -1 )!;
		if ( !line.value.trim() ) line.color = token.color;
		line.value += token.value;
	}
	return lines;
}

/*
================
markupLines

The body's words alone, for a box that owns their colour.
================
*/
export function markupLines( source: string ): string[] {
	return markupBody( source ).map( line => line.value );
}

/*
================
textMessageBoxLayout

lineWidths are the measured widths of the body lines, in order.
================
*/
export function textMessageBoxLayout(
	width: number,
	height: number,
	lineWidths: readonly number[],
	position: readonly [number, number] | null = null
) {
	const w = Math.max( MIN_WIDTH, ...lineWidths.map( n => Math.ceil( n ) + BODY_MARGIN_X ) ),
		h = Math.max( MIN_HEIGHT, lineWidths.length * LINE_HEIGHT + BODY_MARGIN_Y ),
		box = messageBox( width, height, w, h, position ),
		[x, y] = box.frame;
	const lines = lineWidths.map( ( _, i ): UiRect => [
		x + BODY_X,
		y + BODY_Y + i * LINE_HEIGHT,
		w - BODY_MARGIN_X,
		LINE_HEIGHT
	] );
	const accept: UiRect = [ x + (w >> 1) + YES_OFFSET, y + h - BUTTON_BOTTOM, BUTTON_WIDTH, BUTTON_HEIGHT ],
		refuse: UiRect = [ x + (w >> 1) + NO_OFFSET, y + h - BUTTON_BOTTOM, BUTTON_WIDTH, BUTTON_HEIGHT ];
	// CIFSimpleMessageBox_LayoutControls types 0 and 2: one button at centre - 0x26.
	const single: UiRect = [ x + (w >> 1) - (BUTTON_WIDTH >> 1), y + h - BUTTON_BOTTOM, BUTTON_WIDTH, BUTTON_HEIGHT ];
	const phrase = ( offset: number ): UiRect => [
		x + (w >> 1) + offset,
		y + h - BUTTON_BOTTOM,
		PHRASE_WIDTH,
		BUTTON_HEIGHT
	];
	const phrases = [ phrase( -PHRASE_WIDTH - PHRASE_GAP ), phrase( PHRASE_GAP ) ] as const;
	return { ...box, lines, accept, refuse, single, phrases };
}
