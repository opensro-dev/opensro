/*
===========================================================================

flagwar-timer-plate.ts - the Capture the Flag mission timer's digits

The native plate is CIFTimerWnd (ginterface GDR_TIMER_WND, id 410, at
(624, 7) in the 1600x1200 authored space), a CGInterface child created
from the ginterface layout. Its loader (CIFTimerWnd_LoadTimerLayout
0x5181B0) binds the iftimerwnd statics by id: 1/2 the minute digits,
3 the colon, 4/5 the second digits, and hides the countdown statics
(11/12/13 - a second mode of the same window the flag war never arms).
The flag war handler (0x4B2530) arms the control through
CIFEventTimer_SetDurationAndDelay (0x517F30) and CIFEventTimer_Start
(0x518660); CIFEventTimer_UpdateDigitTextures (0x5182C0) then paints
the remaining time as MM:SS, one "interface\timer\timer_<d>.ddj"
texture per digit. The painter's red urgent tint and countdown cue
live behind the timer's mode byte (the block at 0x5184DD runs only
when +0x37D == 2), and the flag war never arms that mode: the byte
keeps its constructor default of 1 (0x517E99), and only other timed
events call the mode setter (0x517FA0) with 2. So the flag-war
plate is plain digits at every remainder. This module owns the
reading: the digits and their textures. The runtime draws them
with the authored layout rects; the worker owns the clock.

===========================================================================
*/

import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { cosStatusDesktopTop, cosStatusRowBottom } from "./cos-command";

/*
================
FlagWarTimerReading

The four plate digits for one remainder.
================
*/
export interface FlagWarTimerReading {
	readonly minTens: number;
	readonly minOnes: number;
	readonly secTens: number;
	readonly secOnes: number;
}

/*
================
flagWarTimerReading

The painter's arithmetic: the remainder in whole seconds, minutes
and seconds out of that, one digit per static; minutes clamp at 99
because the plate has two minute statics (the native match duration
is 20 minutes). Negative remainders floor to zero.
================
*/
export function flagWarTimerReading( remainingMs: number ): FlagWarTimerReading {
	const remaining = Math.max( 0, Math.floor( remainingMs ) ),
		totalSeconds = Math.floor( remaining / 1000 ),
		minutes = Math.min( 99, Math.floor( totalSeconds / 60 ) ),
		seconds = totalSeconds % 60;
	return {
		minTens: Math.floor( minutes / 10 ),
		minOnes: minutes % 10,
		secTens: Math.floor( seconds / 10 ),
		secOnes: seconds % 10
	};
}

/*
================
flagWarTimerDigitTexture

One digit's texture. The painter snprintf's the DDJ path
"interface/timer/timer_%d.ddj" per digit; the published form is the
extracted PNG.
================
*/
export function flagWarTimerDigitTexture( digit: number ): string {
	return nativeImage( "Media/interface/timer/timer_" + digit + ".ddj" );
}

// The viewport layout's right inset for the minimap and the plate's top
// (CGInterface_LayoutWindowsForViewport 6A0BC0: the minimap, control 10,
// goes to screen width - 0x81; the plate, control 410, to screen width
// - 0x81 - its own width, 0x44 down).
export const VIEWPORT_MINIMAP_INSET = 0x81;
export const TIMER_PLATE_TOP = 0x44;
// Port-only: the plate's gap under the companion status row, which the
// port lowered under its HUD tool strip (cos-command.ts
// cosStatusDesktopTop, BUG-087) onto the plate's native spot.
const TIMER_PLATE_ROW_GAP = 4;

/*
================
timerPlateOrigin

Where the viewport layout puts the timer plate (CIFTimerWnd, ginterface
GDR_TIMER_WND): its right edge against the minimap's left edge, 68 down.
6A0BC0 reads the plate's own size (CGWndBase_GetSize 9FCCF0) and moves
it there on every layout, so the ginterface rect's (624, 7) is only the
creation point; the flag war, the arena and a ranked duel all show the
plate here.

Port-only: the plate stands under the companion status row whenever the
row reaches its native top. The row moved down under the HUD tool strip
and drew over the digits (owner, 2026-12-12: "the countdown big yellow is
hidden behind the COS icons").
================
*/
export function timerPlateOrigin( screenWidth: number, plateWidth: number ): readonly [number, number] {
	const underRow = cosStatusRowBottom( cosStatusDesktopTop() ) + TIMER_PLATE_ROW_GAP;
	return [ screenWidth - VIEWPORT_MINIMAP_INSET - plateWidth, Math.max( TIMER_PLATE_TOP, underRow ) ];
}
