/*
===========================================================================

rebirth-dialog.ts - the self-rebirth box's layout

CIFMessageBox kind 3, 52F460. LIFE, not a transient zero-HP delta,
controls admission. 697215 checks level <= 10 for the second wire choice.
During a fortress war (client 52FB1F) the box grows by 0x20 and shows four
text lines instead of one (fortress-revive.ts). Port-only, not native: a
line too long for the box wraps, and rows past the four make the box taller.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { messageBox } from "./message-box";

const REBIRTH_WIDTH = 400;
// The box's height (client 52FA31, 0xD2) and its fortress war height (client 52FB42, 0xF2).
const REBIRTH_HEIGHT = 210;
const REBIRTH_WAR_HEIGHT = 242;
// What a fortress war adds to the buttons' row (client 52FB4E, 0x20).
const REBIRTH_WAR_SHIFT = 32;
// The text lines +0x840..+0x84C: the first at 0x86, each 0x10 lower, 0x14 tall (client 52FAC4-52FBB8).
const REBIRTH_LINE_TOP = 134;
const REBIRTH_LINE_STEP = 16;
const REBIRTH_LINE_HEIGHT = 20;
const REBIRTH_LINES = 4;
// A line longer than this wraps: the native one ran past the box's frame.
export const REBIRTH_TEXT_WIDTH = 352;

/*
================
rebirthDialog
================
*/
export function rebirthDialog(
	width: number,
	height: number,
	position: readonly [number, number] | null = null,
	warRows = 0
) {
	const extra = Math.max( 0, warRows - REBIRTH_LINES ) * REBIRTH_LINE_STEP;
	const tall = warRows > 0 ? REBIRTH_WAR_HEIGHT + extra : REBIRTH_HEIGHT;
	const box = messageBox( width, height, REBIRTH_WIDTH, tall, position ),
		[x, y] = box.frame;
	const at = ( a: number, b: number, w: number, h: number ): UiRect => [ x + a, y + b, w, h ];
	const shift = warRows > 0 ? REBIRTH_WAR_SHIFT + extra : 0;
	const lines = Array.from(
		{ length: Math.max( REBIRTH_LINES, warRows ) },
		( _, i ) => at( 0, REBIRTH_LINE_TOP + i * REBIRTH_LINE_STEP, REBIRTH_WIDTH, REBIRTH_LINE_HEIGHT )
	);
	return {
		...box,
		art: at( 128, 43, 148, 52 ),
		first: at( 0, 117, 400, 16 ),
		lines,
		point: at( 22, 168 + shift, 176, 24 ),
		alternate: at( 202, 168 + shift, 176, 24 )
	};
}
