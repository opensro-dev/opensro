/*
===========================================================================

camera-track.mjs - the recorded camera, held during a replay

A version 3 recording (the client's Replay recorder, input-capture.ts)
carries the orbit camera (yaw, pitch, distance): at the start, at each
change the input made (a drag, the wheel; at most one per its
CAMERA_SAMPLE_MS), and once a second. The replayed input moves the
camera as it did live; at each sample (at most one per CHECK_MS) the
player reads the live camera, notes how far it drifted, and puts it back
where the recording had it through the runtime's own control
(RuntimeControl placeCamera, the input owner's placeCamera), so a
replayed ground click lands where the recorded one did. A recording
without cameras (versions 1 and 2) plays as before.

===========================================================================
*/

// The live camera is held no more often than this during a replay.
const CHECK_MS = 100;
// A zoom difference under this is float noise: recorded and live agree.
const DISTANCE_EPSILON = 1e-6;
// The report's drift, in radians and world units, to this many places.
const DRIFT_PLACES = 4;

/*
================
camerasOf

The recorded camera samples from the hello on, as offsets (the hello is 0
in version 3, whose times already count from the recording's start).
================
*/
export function camerasOf( recording, hello ) {
	return (recording.cameras ?? []).filter( sample => sample.t >= hello ).map( sample => ({
		type: "camera",
		at: sample.t - hello,
		yaw: sample.yaw,
		pitch: sample.pitch,
		distance: sample.distance
	}) );
}

/*
================
cameraTimeline

input and the camera samples on one timeline, in time order (input first
at a tie: the sample is what that input left); samples closer than
CHECK_MS to the last kept one are dropped.
================
*/
export function cameraTimeline( input, cameras ) {
	const timeline = [];
	let index = 0, lastCheck = -Infinity;
	for ( const sample of cameras ) {
		for ( ; index < input.length && input[index].at <= sample.at; index++ ) timeline.push( input[index] );
		if ( sample.at - lastCheck < CHECK_MS ) continue;
		lastCheck = sample.at;
		timeline.push( sample );
	}
	for ( ; index < input.length; index++ ) timeline.push( input[index] );
	return timeline;
}

/*
================
noteDrift

Keeps in stats the largest yaw, pitch and zoom drift seen so far.
================
*/
function noteDrift( stats, live, recorded ) {
	stats.yaw = Math.max( stats.yaw, Math.abs( recorded.yaw - live.yaw ) );
	stats.pitch = Math.max( stats.pitch, Math.abs( recorded.pitch - live.pitch ) );
	const zoom = Math.abs( recorded.distance - live.distance );
	if ( zoom > DISTANCE_EPSILON ) stats.distance = Math.max( stats.distance, zoom );
}

/*
================
createCameraTrack

The replay's camera keeper: check runs at each timeline sample, report
gives the drift it measured before holding and how often it held. With
free, it measures and never holds.
================
*/
export function createCameraTrack( { page, free } ) {
	const stats = { samples: 0, checked: 0, held: 0, yaw: 0, pitch: 0, distance: 0 };
	const read = () => page.evaluate( () => globalThis.__playableRuntime?.camera?.() ?? null );
	const place = view => page.evaluate( next => globalThis.__playableRuntime.placeCamera( next ), view );
	return {
		async check( sample ) {
			stats.samples++;
			const live = await read();
			if ( !live ) return;
			stats.checked++;
			noteDrift( stats, live, sample );
			if ( free ) return;
			await place( { yaw: sample.yaw, pitch: sample.pitch, distance: sample.distance } );
			stats.held++;
		},
		report() {
			return {
				samples: stats.samples,
				checked: stats.checked,
				held: stats.held,
				maxDrift: {
					yaw: +stats.yaw.toFixed( DRIFT_PLACES ),
					pitch: +stats.pitch.toFixed( DRIFT_PLACES ),
					distance: +stats.distance.toFixed( DRIFT_PLACES )
				}
			};
		}
	};
}
