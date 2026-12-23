/*
===========================================================================

attenuation.ts - how loud a positional sound is at its distance

The native mixer works in hundredths of a decibel. A88FF0 gives full volume
up to 100 units, -30 dB at 300 and a straight line in decibels between
them; A89190 then squeezes that range by the effects level, so the quietest
sound is always 30 dB below full volume, and rejects anything at the floor.

===========================================================================
*/
import { nativeAudioDecibels } from "./options";

// 720090 passes these two distances to the sound listener.
const FULL_VOLUME_DISTANCE = 100;
export const SILENT_DISTANCE = 300;
// CCompoundModelManager_Construct (A2EF68) stores -3000 hundredths.
const FLOOR_DECIBELS = -30;
const AMPLITUDE_DECIBELS = 20;
// The port's quiet levels lie below the native slider (options.ts).
const LOWEST_NATIVE_LEVEL = 1;

/*
================
distanceAmplitude

The gain of a positional sound relative to the effects volume, for a sound
that starts this far from the listener at this effects level.
================
*/
export function distanceAmplitude( distance: number, level: number ): number {
	if ( distance >= SILENT_DISTANCE ) return 0;
	if ( distance <= FULL_VOLUME_DISTANCE ) return 1;
	const faded = (distance - FULL_VOLUME_DISTANCE) / (SILENT_DISTANCE - FULL_VOLUME_DISTANCE);
	const master = nativeAudioDecibels( Math.max( LOWEST_NATIVE_LEVEL, level ) );
	const range = (master - FLOOR_DECIBELS) / -FLOOR_DECIBELS;
	return Math.pow( 10, faded * FLOOR_DECIBELS * range / AMPLITUDE_DECIBELS );
}
