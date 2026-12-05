/*
===========================================================================

waypoint-player.ts - the interface camera track's playback (#1716)

The interface track's port copy (CGInterface +0x3FC) and its play byte
(+0x3CD): the console owns the store and forwards both; this player owns
the track clock (+0xE8) it advances while the play byte stands, and the
last step's timestamp it diffs against. While it plays,
CGInterface_UpdatePointerTracking (68FE50) advances the clock by the
frame delta and applies the sampled pose, and the follow stays frozen.

===========================================================================
*/
import { type CameraWaypoint, sampleCameraWaypoints } from "@/engine/foundation/ui/camera-waypoints";

const MS_PER_SECOND = 1000;

// A pose sampled from the track.
export type CameraWaypointSample = NonNullable<ReturnType<typeof sampleCameraWaypoints>>;

/*
================
createWaypointPlayer
================
*/
export function createWaypointPlayer() {
	let keyframes: readonly CameraWaypoint[] = [];
	let playing = false;
	let clockSeconds = 0;
	let lastStepMs: number | null = null;

	/*
	================
	stop

	The play byte clears; the next playing step starts from a zero delta.
	================
	*/
	function stop() {
		playing = false;
		lastStepMs = null;
	}

	/*
	================
	setKeyframes

	The console's waypoint store forwarded whole (load and /cwclear).
	/cwclear empties the track, whose reset also wipes the clock.
	================
	*/
	function setKeyframes( track: readonly CameraWaypoint[] ) {
		keyframes = track;
		if ( track.length ) return;
		stop();
		clockSeconds = 0;
	}

	/*
	================
	setPlaying

	690C40 ids 131-133 write the play byte. /cwgo zeroes the track clock
	as it writes the byte; either write drops the last step's timestamp,
	so the next playing step starts from a zero delta again.
	================
	*/
	function setPlaying( value: boolean ) {
		playing = value;
		clockSeconds = 0;
		lastStepMs = null;
	}

	/*
	================
	advanceClock

	TimedValue_Advance clamps the clock to the last record's time. The
	native delta is a smoothed frame delta times a rate the trimmed binary
	does not resolve to a constant; the port steps by the step's own
	timestamp delta, never backwards.
	================
	*/
	function advanceClock( nowMs: number, endSeconds: number ) {
		if ( lastStepMs !== null ) {
			const deltaSeconds = Math.max( 0, (nowMs - lastStepMs) / MS_PER_SECOND );
			clockSeconds = Math.min( endSeconds, clockSeconds + deltaSeconds );
		}
		lastStepMs = nowMs;
	}

	/*
	================
	step

	This step's sampled pose while the track plays, or null. The 6900F8
	tail clears the play byte once the clock reaches the last record, the
	final pose staying applied. An empty track cannot be playing through
	the console gates; if it happens the byte just clears.
	================
	*/
	function step( nowMs: number ): CameraWaypointSample | null {
		if ( !playing ) return null;
		if ( !keyframes.length ) {
			stop();
			return null;
		}
		const endSeconds = keyframes[keyframes.length - 1]!.timeSeconds;
		advanceClock( nowMs, endSeconds );
		const sample = sampleCameraWaypoints( keyframes, clockSeconds );
		if ( sample && clockSeconds >= endSeconds ) stop();
		return sample;
	}

	return { setKeyframes, setPlaying, step };
}
