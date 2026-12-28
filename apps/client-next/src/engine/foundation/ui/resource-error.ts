/*
===========================================================================

resource-error.ts - the load failure's box: wraps a resource error so that no
part of the file name is lost, and places its lines and button

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { messageBox } from "./message-box";
import { textLines } from "./text-lines";

const MAX_WIDTH = 600;
const SCREEN_MARGIN = 20;
// The box without its lines of detail.
const HEIGHT = 122;
const LINE_HEIGHT = 14;
const HEADING_MARGIN = 16;
const HEADING_TOP = 48;
const DETAIL_MARGIN = 24;
const DETAIL_TOP = 74;
const RETRY_WIDTH = 76;
const RETRY_HEIGHT = 24;
const RETRY_BOTTOM = 38;

/*
================
resourceErrorLines

Diagnostic text uses the native glyph metrics; long filenames wrap without
truncating their directory or basename to the text owner's 256-char run cap.
================
*/
export function resourceErrorLines( message: string, width: number, measure: ( value: string ) => number ) {
	const lines: string[] = [];
	let line = "";
	for ( const ch of message.slice( 0, 2048 ) ) {
		if ( ch === "\n" ) {
			lines.push( line );
			line = "";
			continue;
		}
		if ( line && (line.length >= 240 || measure( line + ch ) > width) ) {
			lines.push( line );
			line = "";
		}
		line += ch;
	}
	if ( line ) lines.push( line );
	return lines;
}

/*
================
loadFailureLayout

What the box says, line by line with its place. A heading that needs more
than one line moves the detail down and makes the box taller.
================
*/
export function loadFailureLayout(
	width: number,
	height: number,
	{ heading, detail }: { heading: string; detail: string; },
	measure: ( value: string ) => number
) {
	const w = Math.min( MAX_WIDTH, width - SCREEN_MARGIN );
	const head = textLines( heading, w - 2 * HEADING_MARGIN, measure );
	const lines = resourceErrorLines( detail, w - 2 * DETAIL_MARGIN, measure );
	const more = (head.length - 1) * LINE_HEIGHT;
	const box = messageBox( width, height, w, HEIGHT + more + lines.length * LINE_HEIGHT ), [x, y, , h] = box.frame;
	const place = ( margin: number, top: number ) => ( line: string, i: number ) => ({
		line,
		rect: [ x + margin, y + top + i * LINE_HEIGHT, w - 2 * margin, LINE_HEIGHT ] as UiRect
	});
	const retry: UiRect = [ x + (w - RETRY_WIDTH) / 2, y + h - RETRY_BOTTOM, RETRY_WIDTH, RETRY_HEIGHT ];
	return {
		...box,
		heading: head.map( place( HEADING_MARGIN, HEADING_TOP ) ),
		detail: lines.map( place( DETAIL_MARGIN, DETAIL_TOP + more ) ),
		retry
	};
}
