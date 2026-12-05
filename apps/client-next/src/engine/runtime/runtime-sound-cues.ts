/*
===========================================================================

runtime-sound-cues.ts - the presentation's queued sounds, played

The presentation queues the sounds its events name (interface sounds,
item sounds, a buff's end) stamped on the simulation clock. That clock
starts at zero and can pause independently of the display, so a cue keeps
its age, not its absolute time, across the clock boundary: it plays at
the frame time less how long ago the simulation made it.

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { WorldEvent } from "@/engine/contracts/world";
import { worldAudioPosition } from "@/engine/foundation/world/world-space";

// Audio is scheduled in seconds; both clocks count milliseconds.
const MS_PER_SECOND = 1000;

type SoundCue = Extract<WorldEvent, { kind: "ui-sound" | "item-sound" | "buff-ended"; }>;
type AudioPosition = ReturnType<typeof worldAudioPosition>;

/*
================
SoundCuePorts

The audio owner's three cue lanes; at is on the audio clock (seconds).
================
*/
export type SoundCuePorts = {
	buffEnded( at: number, position: AudioPosition ): void;
	item( cue: Extract<SoundCue, { kind: "item-sound"; }>["cue"], at: number ): void;
	ui(
		handle: Extract<SoundCue, { kind: "ui-sound"; }>["handle"],
		at: number,
		position: AudioPosition | undefined
	): void;
};

/*
================
playCue

A buff's end sounds only where the listener stands.
================
*/
function playCue( ports: SoundCuePorts, cue: SoundCue, at: number, listener: Pose | null | undefined ) {
	if ( cue.kind === "item-sound" ) {
		ports.item( cue.cue, at );
		return;
	}
	if ( cue.kind === "ui-sound" ) {
		ports.ui( cue.handle, at, listener ? worldAudioPosition( listener ) : undefined );
		return;
	}
	if ( listener ) ports.buffEnded( at, worldAudioPosition( listener ) );
}

/*
================
createSoundCues
================
*/
export function createSoundCues( ports: SoundCuePorts ) {
	return {
		/*
		================
		play

		Plays each queued cue at now less its age on the simulation clock.
		================
		*/
		play( cues: readonly SoundCue[], now: number, simulationTimeMs: number, listener: Pose | null | undefined ) {
			for ( const cue of cues ) {
				playCue( ports, cue, (now - Math.max( 0, simulationTimeMs - cue.at )) / MS_PER_SECOND, listener );
			}
		}
	};
}
