/*
===========================================================================

pose-lod.ts - the native crowd gate on optional skeleton evaluation

A8FB70 -> ADC040 -> ADDA10: in a crowd, an actor whose LOD fraction is at
least three quarters evaluates its skeleton every other frame. Dispatch
advances independently of this gate.

The native client counted its own frames, about 60 a second, so the gate
means "30 evaluations a second". Counting rendered frames instead made it
refresh-rate dependent (120 a second on a 240 Hz display, 180 on 360 Hz).
The gate therefore counts native frames of the presentation clock
(scheduled as native-cadence.ts schedules its work), and a throttled actor evaluates once in each native
frame the gate accepts, whatever the display rate. At 60 Hz this is the
native schedule exactly. Each actor's counter starts where its fraction
last changed, as in native, so a crowd does not evaluate in lockstep.

===========================================================================
*/
import { NATIVE_FRAME_MS } from "@/engine/foundation/rendering/native-cadence";

// The LOD fraction scale: Math.trunc( fraction * FRACTION_STEPS ) is the
// native LOD step.
const FRACTION_STEPS = 4;
// The first native LOD step that skips frames in a crowd.
const THROTTLED_STEP = 3;
// Milliseconds in a presentation-clock second.
const MS_PER_SECOND = 1000;
// How early a rendered frame may start the next native frame: a quarter
// of one, so vsync jitter neither skips nor repeats a native frame.
const TICK_TOLERANCE_MS = 4.166666666666667; // NATIVE_FRAME_MS / 4
// Past this many native frames without a tick (a stall, a hidden tab), the
// schedule restarts at now instead of catching up.
const MAX_CATCH_UP_FRAMES = 2;

/*
================
PoseLod
================
*/
export interface PoseLod {
	// Whether the actor evaluates its skeleton at seconds (the presentation
	// clock): fraction is its LOD fraction, crowded whether it is in a crowd.
	sample( fraction: number, crowded: boolean, seconds: number ): boolean;
}

/*
================
createPoseLod
================
*/
export function createPoseLod(): PoseLod {
	let fraction = 0, counter = 0, rate = 0, accepted = true, taken = false;
	let tick = -Infinity, lastSeconds: number | undefined, lastAnswer = true;
	/*
	================
	gate

	The native gate, run once a native frame.
	================
	*/
	function gate( next: number, crowded: boolean ) {
		if ( next !== fraction ) {
			fraction = next;
			rate = Math.trunc( next * FRACTION_STEPS ) >= THROTTLED_STEP ? 1 : 0;
			counter = rate;
		}
		if ( crowded && counter < rate ) {
			counter++;
			accepted = false;
			return;
		}
		if ( crowded ) counter = 0;
		accepted = true;
	}
	/*
	================
	nativeTick

	Whether a native frame starts at now (ms). Whole intervals keep the
	average at the native rate (native-cadence.ts); after a stall, or a
	clock that stepped back, the schedule restarts at now.
	================
	*/
	function nativeTick( now: number ): boolean {
		// A tick may fire early (TICK_TOLERANCE_MS), leaving the schedule just
		// ahead of now: only a step back of a whole native frame is the clock's.
		const elapsed = now - tick, steppedBack = elapsed <= -NATIVE_FRAME_MS;
		if ( !steppedBack && elapsed < NATIVE_FRAME_MS - TICK_TOLERANCE_MS ) return false;
		const steady = !steppedBack && elapsed < MAX_CATCH_UP_FRAMES * NATIVE_FRAME_MS;
		tick = steady ? tick + NATIVE_FRAME_MS : now;
		return true;
	}
	/*
	================
	decide

	The answer for a rendered frame at seconds.
	================
	*/
	function decide( next: number, crowded: boolean, seconds: number ): boolean {
		if ( nativeTick( seconds * MS_PER_SECOND ) ) {
			taken = false;
			gate( next, crowded );
		}
		// An unthrottled actor evaluates every rendered frame; a throttled
		// one once in each accepted native frame.
		if ( !accepted ) return false;
		if ( !crowded || !rate ) return true;
		if ( taken ) return false;
		taken = true;
		return true;
	}
	return {
		sample( next, crowded, seconds ) {
			// A second ask in the same rendered frame gets the same answer.
			if ( seconds === lastSeconds ) return lastAnswer;
			lastSeconds = seconds;
			lastAnswer = decide( next, crowded, seconds );
			return lastAnswer;
		}
	};
}
