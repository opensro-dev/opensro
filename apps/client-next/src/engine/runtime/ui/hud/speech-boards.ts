/*
===========================================================================

speech-boards.ts - what players say, on a board over their heads

speech.ts keeps the lines that are still up; overhead-layout.ts says how high
each speaker's board stands.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { OverheadLayout } from "@/engine/foundation/ui/overhead-layout";
import { textLines } from "@/engine/foundation/ui/text-lines";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { overheadPlate, overheadWords } from "./overhead-parts";

// The speech board's wrap width over a speaker.
const BOARD_WIDTH = 200;
const BOARD_GAP = 10;
const GM_CHANNEL = 3;
const GLOBAL_CHANNEL = 6;
const LATER_CHANNEL = 13;
const GM_COLOR = [ 1, 174 / 255, 195 / 255, 1 ] as const;
const GLOBAL_COLOR = [ 1, 1, 0, 1 ] as const;
const LATER_COLOR = [ 219 / 255, 173 / 255, 248 / 255, 1 ] as const;

interface SpokenLine {
	readonly text: string;
	readonly channel: number;
}

/*
================
drawSpeechBoards
================
*/
export function drawSpeechBoards(
	frame: UiAuthoredFrame,
	spoken: ReadonlyMap<number, SpokenLine>,
	overheads: ReadonlyMap<number, OverheadLayout>
) {
	for ( const [gid, line] of spoken ) drawBoard( frame, gid, line, overheads.get( gid )?.speechY ?? 0 );
}

/*
================
drawBoard

Port-only, not native (owner 2026-11-21: the default, no row): the board
breaks between words. Retail breaks at whichever glyph passes the width
(CGFontTexture_UpdateExtent 7824F0), splitting words ("human r" / "eview").
================
*/
function drawBoard( frame: UiAuthoredFrame, gid: number, spoken: SpokenLine, bottom: number ) {
	const measure = ( value: string ) => frame.text.run( value ).width;
	const lines = textLines( spoken.text, BOARD_WIDTH, measure ), lineHeight = frame.text.boardHeight();
	const height = lines.length * lineHeight, width = Math.max( 0, ...lines.map( measure ) );
	const left = -(width >> 1), top = bottom - height - BOARD_GAP, color = channelColor( spoken.channel, frame.white );
	if ( lineHeight ) overheadPlate( frame, gid, [ left, top, width, height ] );
	for ( const [i, value] of lines.entries() ) {
		const rect: UiRect = [ left, top + i * lineHeight, width, lineHeight ];
		overheadWords( frame, gid, { value, rect, color } );
	}
}

/*
================
channelColor
================
*/
function channelColor( channel: number, plain: UiQuad["color"] ): UiQuad["color"] {
	if ( channel === GM_CHANNEL ) return GM_COLOR;
	if ( channel === GLOBAL_CHANNEL ) return GLOBAL_COLOR;
	return channel === LATER_CHANNEL ? LATER_COLOR : plain;
}
