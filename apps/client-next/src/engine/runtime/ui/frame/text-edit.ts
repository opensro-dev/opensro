/*
===========================================================================

text-edit.ts - a text control's drawing: its value, selection and caret

The browser's own editor lies over the canvas and is transparent
(platform/ui/ui.ts), so what a player sees typed is drawn here. textEdit is one
line that follows the caret when the value is wider than its control, or
wraps in a tall one (wrap);
textBoard wraps the value and scrolls by whole lines. Both publish the
control the editor opens on. An internal of frame.ts, which re-exports it.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { authoredClientRect, authoredEditAlign, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { textBoardLines } from "@/engine/foundation/ui/text-lines";
import { rect } from "./draw";
import type { EditCursor, TextBoard, TextEdit, UiAuthoredFrame } from "./frame-contract";

type Color = UiQuad["color"];
type Measure = ( line: string ) => number;
type WrappedRow = { readonly line: string; readonly start: number; };

// A single-line edit's caret: 2 px wide, one line tall. The native
// CIFEdit geometry is not yet located, so the width and the line box
// below are inference from the authored-layout model (#2615).
export const EDIT_CARET_WIDTH = 2;
const BOARD_CARET_WIDTH = 1;
const BOARD_LINE_HEIGHT = 16;
const SELECTION_COLOR: Color = [ .2, .4, .7, .6 ];
// The share of the free room before the text, by authored alignment.
const ALIGN_SHARE = [ 0, .5, 1 ] as const;

/*
================
selectionRange

The selection inside the value; a cursor not known yet is its start.
================
*/
function selectionRange( value: string, { selection }: EditCursor ): readonly [number, number] {
	const start = Math.min( value.length, selection[0] ?? 0 );
	return [ start, Math.min( value.length, selection[1] ?? start ) ];
}

/*
================
boardRows

Each wrapped line with where it starts in the value. A line break in the
value belongs to no line.
================
*/
function boardRows( value: string, lines: readonly string[] ) {
	let offset = 0;
	return lines.map( line => {
		const start = offset;
		offset += line.length;
		if ( value[offset] === "\n" ) offset++;
		return { line, start };
	} );
}

/*
================
drawBoardRow
================
*/
function drawBoardRow(
	frame: UiAuthoredFrame,
	board: TextBoard,
	{ line, start: offset }: { line: string; start: number; },
	y: number,
	measure: Measure
) {
	const { r, value, focused } = board, [start, end] = selectionRange( value, board );
	if ( focused && end > offset && start < offset + line.length ) {
		const left = measure( line.slice( 0, Math.max( 0, start - offset ) ) ),
			right = measure( line.slice( 0, Math.min( line.length, end - offset ) ) );
		rect( frame, {
			r: [ r[0] + left, y, right - left, BOARD_LINE_HEIGHT ],
			color: SELECTION_COLOR,
			clip: r
		} );
	}
	frame.quads.push(
		...frame.text.quads( line, [ r[0], y, r[2], BOARD_LINE_HEIGHT ], r, frame.white, {
			vAlign: 0,
			overflow: "clip"
		} )
	);
}

/*
================
textBoard

A left-aligned multiline board (#710). With the focus it scrolls to the
line the caret is on.
================
*/
export function textBoard( frame: UiAuthoredFrame, board: TextBoard ) {
	const { r, id, label, value, maxLength, focused, caretVisible } = board;
	frame.controls.push( {
		id,
		label,
		kind: "text",
		value,
		rect: r,
		maxLength,
		multiline: true,
		textAlign: "left"
	} );
	const measure: Measure = line => frame.text.run( line ).width;
	const caretLines = textBoardLines( value.slice( 0, selectionRange( value, board )[1] ), r[2], measure );
	const capacity = Math.max( 1, Math.floor( r[3] / BOARD_LINE_HEIGHT ) );
	const first = focused ? Math.max( 0, caretLines.length - capacity ) : 0;
	const rows = boardRows( value, textBoardLines( value, r[2], measure ) ).slice( first, first + capacity );
	for ( const [index, row] of rows.entries() ) {
		drawBoardRow( frame, board, row, r[1] + index * BOARD_LINE_HEIGHT, measure );
	}
	if ( !focused || !caretVisible ) return;
	const x = r[0] + measure( caretLines.at( -1 ) ?? "" ),
		y = r[1] + (caretLines.length - 1 - first) * BOARD_LINE_HEIGHT;
	rect( frame, { r: [ x, y, BOARD_CARET_WIDTH, BOARD_LINE_HEIGHT ], color: frame.white, clip: r } );
}

/*
================
publishEdit

A native edit's editor keeps the authored insets and alignment, so its text
starts where the drawing does.
================
*/
function publishEdit( frame: UiAuthoredFrame, edit: TextEdit, r: UiRect ) {
	const { node, id, value, maxLength, native, keepFocusOnAltPress } = edit;
	frame.controls.push( {
		id,
		label: node.name,
		kind: "text",
		value,
		rect: r,
		maxLength,
		...(keepFocusOnAltPress ? { keepFocusOnAltPress } : {}),
		...(native ? { textInsets: node.client, textAlign: authoredEditAlign( node.hAlign ) } : {})
	} );
}

/*
================
caretLine

The one line sits in the client rect by authored VAlign and the caret covers
that line box alone, never the whole control height (inference, see
EDIT_CARET_WIDTH). Returns its top and height.
================
*/
function caretLine( frame: UiAuthoredFrame, ink: UiRect, vAlign: number ): readonly [number, number] {
	const height = Math.min( frame.text.boardHeight() || ink[3], ink[3] );
	const room = (ink[3] - height) * (ALIGN_SHARE[vAlign] ?? 0);
	return [ Math.round( ink[1] ) + Math.floor( room ), height ];
}

/*
================
shownPart

What an edit draws for value[start..end). display names item links by
counting them from the start of the value, so a later part is what the
value up to its end shows past what the value up to its start shows.
================
*/
function shownPart( { value, display }: TextEdit, start: number, end: number ) {
	if ( !display ) return value.slice( start, end );
	return display( value.slice( 0, end ) ).slice( display( value.slice( 0, start ) ).length );
}

/*
================
drawWrappedRow

One line of a wrapped edit: the part of the selection on it, then its text.
================
*/
function drawWrappedRow( frame: UiAuthoredFrame, edit: TextEdit, row: WrappedRow, box: UiRect, clip: UiRect ) {
	const { value, focused } = edit, [start, end] = selectionRange( value, edit );
	const last = row.start + row.line.length, from = Math.max( start, row.start ), to = Math.min( end, last );
	const text = shownPart( edit, row.start, last );
	if ( focused && to > from ) {
		const left = frame.text.run( shownPart( edit, row.start, from ) ).width,
			right = frame.text.run( shownPart( edit, row.start, to ) ).width;
		rect( frame, { r: [ box[0] + left, box[1], right - left, box[3] ], color: SELECTION_COLOR, clip } );
	}
	frame.quads.push(
		...frame.text.quads( text, box, clip, frame.white, { overflow: "clip", hAlign: 0, vAlign: 0 } )
	);
}

/*
================
wrappedEdit

The value on as many lines as it needs, broken at the letter that does not
fit, as CIFEdit_SetWidth (client 520620) has the font do. Port-only: more
lines than the control holds scroll to the caret's. The original lets them
run out of the box.
================
*/
function wrappedEdit( frame: UiAuthoredFrame, edit: TextEdit, r: UiRect ) {
	const { value, focused, selection, caretVisible } = edit;
	const width = ( from: number, to: number ) => frame.text.run( shownPart( edit, from, to ) ).width;
	const measure = ( glyph: string, at: number ) => width( at, at + glyph.length );
	const [start, end] = selectionRange( value, edit ), caret = selection[2] === selection[0] ? start : end;
	const rows = boardRows( value, textBoardLines( value, r[2] - EDIT_CARET_WIDTH, measure ) );
	const at = Math.max( 0, rows.filter( row => row.start <= caret ).length - 1 );
	const height = frame.text.boardHeight() || r[3], capacity = Math.max( 1, Math.floor( r[3] / height ) );
	const first = focused ? Math.max( 0, at - capacity + 1 ) : 0;
	for ( const [index, row] of rows.slice( first, first + capacity ).entries() ) {
		drawWrappedRow( frame, edit, row, [ r[0], r[1] + index * height, r[2], height ], r );
	}
	if ( !focused || !caretVisible ) return;
	const x = r[0] + width( rows[at]!.start, caret ), y = Math.round( r[1] ) + (at - first) * height;
	rect( frame, { r: [ x, y, EDIT_CARET_WIDTH, height ], color: frame.white, clip: r } );
}

/*
================
textEdit

One line, or several in a wrapped one. Fitting text keeps its authored alignment; a wider one scrolls so
the caret stays in view, as the chat box does.
================
*/
export function textEdit( frame: UiAuthoredFrame, edit: TextEdit ) {
	const { node, ox, oy, value, native, focused, selection, caretVisible, display = value => value } = edit;
	const r = authoredRect( node, ox, oy );
	if ( edit.wrap ) {
		publishEdit( frame, edit, r );
		return wrappedEdit( frame, edit, r );
	}
	const ink = native ? authoredClientRect( node, ox, oy ) : r;
	const hAlign = native ? node.hAlign : 0, vAlign = node.vAlign;
	const shownWidth = ( part: string ) => frame.text.run( display( part ) ).width;
	const [start, end] = selectionRange( value, edit ), width = shownWidth( value );
	const before = shownWidth( value.slice( 0, start ) ), through = shownWidth( value.slice( 0, end ) );
	const caret = selection[2] === selection[0] ? before : through;
	const scroll = focused && width > ink[2] ? Math.max( 0, caret - ink[2] + EDIT_CARET_WIDTH ) : 0;
	const left = ink[0] + Math.max( 0, ink[2] - width ) * (ALIGN_SHARE[hAlign] ?? 0);
	publishEdit( frame, edit, r );
	if ( focused && end > start ) {
		rect( frame, {
			r: [ left + before - scroll, ink[1], through - before, ink[3] ],
			color: SELECTION_COLOR,
			clip: ink
		} );
	}
	const box: UiRect = [ ink[0] - scroll, ink[1], Math.max( ink[2], width ), ink[3] ];
	frame.quads.push(
		...frame.text.quads( display( value ), box, ink, frame.white, { overflow: "clip", hAlign, vAlign } )
	);
	if ( !focused || !caretVisible ) return;
	// A right-aligned empty edit puts the caret on the clip's right edge,
	// which the clip excludes; keep the native-looking caret one caret width
	// inside so a focused price edit stays visible.
	const last = ink[0] + ink[2] - EDIT_CARET_WIDTH, x = Math.min( last, Math.max( ink[0], left + caret - scroll ) );
	const [top, height] = caretLine( frame, ink, vAlign );
	rect( frame, { r: [ x, top, EDIT_CARET_WIDTH, height ], color: frame.white, clip: ink } );
}
