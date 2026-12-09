/*
===========================================================================

one-shot-layers.ts - a one-shot clip over the timed lane beneath it

CRTAniOneShot: adf310 binds enter and exit separately; ae07e0 holds the
end cursor during exit. The timed lane continues beneath the event lane.
oneShotPlays describes the same two layers as montage plays (actor-clock.ts
MontagePlay), so a bound one-shot carries one line per section.

===========================================================================
*/
import type { CharacterLayer } from "@/engine/contracts/character";
import type { MontagePlay } from "./actor-clock";
import { NO_CLOCK_END } from "./gpu-pose-layers";

/*
================
oneShotLayers

The event layer (full weight until duration, then out over exitSeconds)
and the timed loop beneath it, at elapsed seconds.
================
*/
export function oneShotLayers(
	event: string,
	timed: string,
	elapsed: number,
	duration: number,
	exitSeconds: number
): readonly CharacterLayer[] {
	const weight = elapsed < duration ?
		1 :
		exitSeconds > 0 ?
		Math.max( 0, 1 - (elapsed - duration) / exitSeconds ) :
		0;
	const timedLayer: CharacterLayer = { clip: timed, time: elapsed, loop: true, weight: 1, lane: "timed" };
	if ( weight <= 0 ) return [ timedLayer ];
	return [ { clip: event, time: Math.min( elapsed, duration ), loop: false, weight, lane: "event" }, timedLayer ];
}

/*
================
oneShotPlays

oneShotLayers' two layers as plays from started: the event clip clamped
to duration and out over exitSeconds after it, entering over blendIn; the
timed loop at full weight for as long as it is bound.
================
*/
export function oneShotPlays(
	started: number,
	duration: number,
	exitSeconds: number,
	blendIn = 0
): { event: MontagePlay; timed: MontagePlay; } {
	return {
		event: { started, hold: 0, rate: 1, end: duration, blendIn, outAt: started + duration, blendOut: exitSeconds },
		timed: { started, hold: 0, rate: 1, end: NO_CLOCK_END, blendIn: 0, outAt: Infinity, blendOut: 0 }
	};
}
