/*
===========================================================================

scene.ts - when and how strongly a show takes over a player's scene

Port-only, custom (SRO_FIREWORKS). The evening falls first, then the first
shell goes up; at the end the last sparks burn out before the day returns.
Farther from the show the night is thinner and its sound softer, and past
its range nothing of it is left.

===========================================================================
*/

import { SHOW_SECONDS } from "./show";

// The dusk before the first cue and the dawn after the last, seconds.
const DUSK_SECONDS = 3.5;
const LEAD_SECONDS = 3;
const REST_SECONDS = 2;
const DAWN_SECONDS = 4;
// All four together.
const WHOLE_SECONDS = 309;
export const FIREWORK_SHOW_MS = 309_000;
// Distances from the middle, world units (ten to a metre): the full night
// inside, none beyond; and how far off its shells are still drawn. The
// server keeps two shows 3000 apart.
const FULL_RANGE = 1200;
const NIGHT_RANGE = 2800;
export const FIREWORK_DRAWN_RANGE = 5000;
// Who reads that a show began: everybody whose sky it darkens.
export const FIREWORK_NOTICE_RANGE = 2800;

/*
================
ramp

0 at from, 1 at to, softly.
================
*/
function ramp( value: number, from: number, to: number ): number {
	const share = Math.max( 0, Math.min( 1, (value - from) / (to - from) ) );
	return share * share * (3 - 2 * share);
}

/*
================
showSeconds

The show's own clock so many seconds after it was lit; negative in the
dusk before its first cue.
================
*/
export function showSeconds( elapsed: number ): number {
	return elapsed - LEAD_SECONDS;
}

/*
================
showNearness

How much of the show a player at this distance is in, 0 to 1.
================
*/
export function showNearness( distance: number ): number {
	return 1 - ramp( distance, FULL_RANGE, NIGHT_RANGE );
}

/*
================
showNight

How far the scene is darkened, at every hour alike: the game's own midnight
is nearly as bright as its day.
================
*/
export function showNight( elapsed: number, nearness: number ): number {
	const evening = ramp( elapsed, 0, DUSK_SECONDS ) *
		(1 - ramp( elapsed, WHOLE_SECONDS - DAWN_SECONDS, WHOLE_SECONDS ));
	return evening * nearness;
}
