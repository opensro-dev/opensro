/*
===========================================================================

disconnect-dialog.ts - the layout of the connection-lost box

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import { messageBox } from "./message-box";
import { textLines } from "./text-lines";

const WIDTH = 308;
const HEIGHT = 148;
// MsgBoxINIF's first message, control 1: (0,52) 300 x 12.
const MESSAGE_TOP = 52;
const MESSAGE_WIDTH = 300;
// Text wider than this wraps, clear of the frame.
const MESSAGE_MARGIN = 8;
const LINE_HEIGHT = 14;
// Port-only: the server's reason and its reference take more lines than the
// original's one. They stand around its place, below the title band.
const LINES_TOP = 38;
// More lines than this make the box taller.
const LINES_FIT = 4;

/*
================
disconnectLines
================
*/
export function disconnectLines( message: string, measure: ( value: string ) => number ) {
	return textLines( message, MESSAGE_WIDTH - 2 * MESSAGE_MARGIN, measure );
}

/*
================
disconnectDialog

75DE10 -> 5C82D0 creates 308x148 at (screen/2 -154, screen/2 -74).
528230 loads MsgBoxINIF. 52F4F7 writes NETOFF into control 1, hides IDs
200/201, and retains ID 202. 525D60 supplies title and background extents.
================
*/
export function disconnectDialog(
	width: number,
	height: number,
	lineCount: number,
	position: readonly [number, number] | null = null
) {
	const more = Math.max( 0, lineCount - LINES_FIT ) * LINE_HEIGHT;
	const top = Math.max( LINES_TOP, MESSAGE_TOP - (lineCount - 1) * LINE_HEIGHT / 2 );
	const box = messageBox( width, height, WIDTH, HEIGHT + more, position ), [x, y] = box.frame;
	const at = ( dx: number, dy: number, w: number, h: number ): UiRect => [ x + dx, y + dy, w, h ];
	const lines = Array.from(
		{ length: lineCount },
		( _, i ) => at( 0, top + i * LINE_HEIGHT, MESSAGE_WIDTH, LINE_HEIGHT )
	);
	return { ...box, lines, confirm: at( 112, 99 + more, 76, 24 ) };
}
