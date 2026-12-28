/*
===========================================================================

timer-plate.ts - draws the match clock beside the minimap

CIFTimerWnd (ginterface GDR_TIMER_WND, the iftimerwnd statics): the minutes
and seconds a flag war, an arena match or a duel has left.
flagwar-timer-plate.ts reads the time and says where the plate stands; ui.ts
says which clock runs.

===========================================================================
*/
import { type AuthoredControl, type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import {
	flagWarTimerDigitTexture,
	flagWarTimerReading,
	timerPlateOrigin
} from "@/engine/foundation/ui/flagwar-timer-plate";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

/*
================
TimerPlateView

The plate's window and its statics, and the time left.
================
*/
export interface TimerPlateView {
	readonly window: AuthoredControl;
	readonly statics: AuthoredLayout;
	readonly remainingMs: number;
}

/*
================
drawTimerPlate

The native red tint under a minute is mode 2 only, which no match arms, so
the digits stay plain at every remainder. The viewport layout moves the plate
beside the minimap; the statics keep their places inside it. Their pictures
overlap, so they are drawn from left to right.
================
*/
export function drawTimerPlate(
	frame: UiAuthoredFrame,
	draw: Pick<AuthoredArtPaint, "authoredImage">,
	{ window, statics, remainingMs }: TimerPlateView
) {
	const [ox, oy] = timerPlateOrigin( frame.w, authoredRect( window, 0, 0 )[2] ),
		reading = flagWarTimerReading( remainingMs );
	const parts = [
		[ "GDR_TIMER_MIN_0_STA", reading.minTens ],
		[ "GDR_TIMER_MIN_1_STA", reading.minOnes ],
		[ "GDR_TIMER_CENTER_STA", null ],
		[ "GDR_TIMER_SEC_0_STA", reading.secTens ],
		[ "GDR_TIMER_SEC_1_STA", reading.secOnes ]
	] as const;
	for ( const [name, digit] of parts ) {
		const node = statics[name]!, path = digit === null ? node.texture : flagWarTimerDigitTexture( digit );
		draw.authoredImage( frame, { node, ox, oy, path } );
	}
}
