/*
===========================================================================

party-summon.ts - the party summon window's geometry and the member's question

The v1.696 party summon window (interface 214) is an authored CIF
window in the later client; this client holds no authored layout for
it, so hud/party-summon-window.ts draws it in the message box's frame,
sized from its roster. The native row shape is the window's:
one row per member, the name, and the eligibility line (Possible /
Impossible, native bytes 2 / 3). The header lines are the native ones:
Number of Players Allowed: 1-%d, Current summoned number: %d, Time
Limit for Entry, Entry Remaining.

The member is asked UIIT_STT_PARTY_SUMMON_CONFIRM_BOX, naming the
leader, in the simple message box (hud/consent-box.ts).

Inferred, not read (#4403): the v1.696 client (sha256 8af7afc2...)
never names that row: a byte scan finds no UTF-16 or ASCII copy of
the key, and every PARTY_SUMMON string it does hold belongs to the
leader's window (title 0xB88F36, controls 0xE251F4 / 0xE2525B) or its
error router (0xBEE21C..0xBEE2AF). The row itself is native textdata
("[%s] invites you to the world unknown. Would you like to comply?"),
so the member is asked with it, in the box the other system questions
use; the original's own box for it is unread.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { messageBox } from "./message-box";

// Window geometry (port-drawn; the authored native layout is unread). The rows
// start below the message box's title bar.
export const PARTY_SUMMON_WIDTH = 320;
const WINDOW_PAD = 12;
const BODY_TOP = 44;
const HEADER_LINES = 4;
const LINE_HEIGHT = 14;
const ROW_HEIGHT = 16;
const STATE_WIDTH = 100;
const SUMMON_WIDTH = 96;
const CLOSE_WIDTH = 76;
const BUTTON_HEIGHT = 24;

// The native status-cell bytes (social-roster.ts summon rows).
export const PARTY_SUMMON_POSSIBLE = 2;
export const PARTY_SUMMON_IMPOSSIBLE = 3;

/*
================
partySummonQuestion

The box's one question line and its leader-name argument.
================
*/
export function partySummonQuestion( name: string ): { key: string; arg: string; } {
	return { key: "UIIT_STT_PARTY_SUMMON_CONFIRM_BOX", arg: name };
}

/*
================
rowsTop

Below the header lines and the line of column captions.
================
*/
function rowsTop(): number {
	return BODY_TOP + (HEADER_LINES + 1) * LINE_HEIGHT;
}

/*
================
partySummonWindowHeight
================
*/
export function partySummonWindowHeight( rowCount: number ): number {
	return rowsTop() + rowCount * ROW_HEIGHT + WINDOW_PAD + BUTTON_HEIGHT + WINDOW_PAD;
}

/*
================
partySummonWindowLayout

The window's parts for a roster of rowCount members, standing at rect: the
message box, the four header lines, the two column captions, one row per member (name left,
eligibility right), and the Summon and Close buttons along the bottom.
================
*/
export function partySummonWindowLayout( [x, y, width, height]: UiRect, rowCount: number ) {
	const at = ( dx: number, dy: number, w: number, h: number ): UiRect => [ x + dx, y + dy, w, h ];
	const inner = width - 2 * WINDOW_PAD, stateX = WINDOW_PAD + inner - STATE_WIDTH;
	const cells = ( top: number, h: number ) => ({
		name: at( WINDOW_PAD, top, inner - STATE_WIDTH, h ),
		state: at( stateX, top, STATE_WIDTH, h )
	});
	const captions = cells( rowsTop() - LINE_HEIGHT, LINE_HEIGHT );
	const buttonY = height - WINDOW_PAD - BUTTON_HEIGHT;
	return {
		...messageBox( Infinity, Infinity, width, height, [ x, y ] ),
		headers: Array.from(
			{ length: HEADER_LINES },
			( _, i ) => at( WINDOW_PAD, BODY_TOP + i * LINE_HEIGHT, inner, LINE_HEIGHT )
		),
		columns: [ captions.name, captions.state ] as const,
		rows: Array.from( { length: rowCount }, ( _, i ) => cells( rowsTop() + i * ROW_HEIGHT, ROW_HEIGHT ) ),
		summon: at( WINDOW_PAD, buttonY, SUMMON_WIDTH, BUTTON_HEIGHT ),
		close: at( width - WINDOW_PAD - CLOSE_WIDTH, buttonY, CLOSE_WIDTH, BUTTON_HEIGHT )
	};
}
