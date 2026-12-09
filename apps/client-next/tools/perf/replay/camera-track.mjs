/*
===========================================================================

camera-track.mjs - the recorded camera, held during a replay

A recording made by record.mjs carries the orbit camera (yaw, pitch,
distance) each time a frame changed it. The replayed input moves the
camera as it did live; this keeps it there. At each recorded sample
(at most one per CHECK_MS), with no button held in the recorded input,
the live camera is read and, when it has drifted a pixel or more, turned
back with one right-button drag through the shipping input owner (the
camera-scenario.mjs route: no setter, no source patch). The zoom is only
measured: the wheel moves it in steps that cannot land on a recorded
value. A recording without cameras plays as before.

===========================================================================
*/

// input.ts DRAG_RADIANS_PER_PIXEL: yaw and pitch per dragged pixel
// (pitch through Math.fround, as the input owner does).
const YAW_PER_PIXEL = .005, PITCH_PER_PIXEL = Math.fround( .005 );
// The live camera is read no more often than this during a replay.
const CHECK_MS = 100;
// A correction drag stays inside a quarter of the window each way; what
// it leaves is taken at the next check.
const DRAG_FRACTION = .25;
// Where on the window the correction drag starts (camera-scenario.mjs).
const DRAG_X = .5, DRAG_Y = .45;
// A zoom difference under this is float noise: recorded and live agree.
const DISTANCE_EPSILON = 1e-6;

/*
================
camerasOf

The recorded camera samples from the hello on, as offsets.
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
takeInput

Moves state's input cursor through every event at or before until,
appending each to timeline and keeping the recorded pointer and buttons.
================
*/
function takeInput( input, until, timeline, state ) {
	for ( ; state.index < input.length && input[state.index].at <= until; state.index++ ) {
		const event = input[state.index];
		timeline.push( event );
		if ( event.x === undefined ) continue;
		state.pointer = { x: event.x, y: event.y };
		state.buttons = event.buttons;
	}
}

/*
================
cameraTimeline

input and the camera samples on one timeline, in time order (input first
at a tie: the sample is what that input left). Each kept sample names
the recorded pointer and whether a button was held at it; samples closer
than CHECK_MS to the last kept one are dropped.
================
*/
export function cameraTimeline( input, cameras ) {
	const timeline = [], state = { index: 0, pointer: null, buttons: 0 };
	let lastCheck = -Infinity;
	for ( const sample of cameras ) {
		takeInput( input, sample.at, timeline, state );
		if ( sample.at - lastCheck < CHECK_MS ) continue;
		lastCheck = sample.at;
		timeline.push( { ...sample, pointer: state.pointer, held: state.buttons !== 0 } );
	}
	takeInput( input, Infinity, timeline, state );
	return timeline;
}

/*
================
cameraDrag

The drag, in whole pixels, that turns live onto recorded; null when it
is under a pixel each way. Clamped to DRAG_FRACTION of the window.
================
*/
export function cameraDrag( live, recorded, view ) {
	const dx = Math.round( (recorded.yaw - live.yaw) / YAW_PER_PIXEL );
	const dy = Math.round( (recorded.pitch - live.pitch) / PITCH_PER_PIXEL );
	if ( dx === 0 && dy === 0 ) return null;
	const reachX = Math.floor( view.width * DRAG_FRACTION ), reachY = Math.floor( view.height * DRAG_FRACTION );
	return {
		dx: Math.max( -reachX, Math.min( reachX, dx ) ),
		dy: Math.max( -reachY, Math.min( reachY, dy ) )
	};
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
readCamera

The page's live orbit camera, or null before the runtime is bound.
================
*/
function readCamera( page ) {
	return page.evaluate( () => {
		const camera = globalThis.__playableRuntime?.camera?.();
		return camera ? { yaw: camera.yaw, pitch: camera.pitch, distance: camera.distance } : null;
	} );
}

/*
================
createCameraTrack

The replay's camera keeper: check runs at each timeline sample, report
gives the drift it measured before correcting and the drags it made.
With free, it measures and never drags.
================
*/
export function createCameraTrack( { page, cdp, view, free } ) {
	const stats = { samples: 0, checked: 0, drags: 0, yaw: 0, pitch: 0, distance: 0, off: null };

	/*
	================
	drag

	One right-button drag from the window's centre by dx, dy, then the
	pointer back where the recording had it.
	================
	*/
	async function drag( { dx, dy }, pointer ) {
		const x = Math.round( view.width * DRAG_X ), y = Math.round( view.height * DRAG_Y );
		const mouse = params => cdp.send( "Input.dispatchMouseEvent", params );
		await mouse( { type: "mouseMoved", x, y, button: "none", buttons: 0 } );
		await mouse( { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 } );
		await mouse( { type: "mouseMoved", x: x + dx, y: y + dy, button: "right", buttons: 2 } );
		await mouse( { type: "mouseReleased", x: x + dx, y: y + dy, button: "right", buttons: 0, clickCount: 1 } );
		if ( pointer ) await mouse( { type: "mouseMoved", ...pointer, button: "none", buttons: 0 } );
	}

	return {
		async check( sample ) {
			stats.samples++;
			const live = await readCamera( page );
			if ( !live ) return;
			stats.checked++;
			noteDrift( stats, live, sample );
			if ( free || sample.held || stats.off ) return;
			const move = cameraDrag( live, sample, view );
			if ( !move ) return;
			await drag( move, sample.pointer );
			stats.drags++;
			const after = await readCamera( page );
			// The page's mouse mode may orbit on another button: stop rather
			// than keep pressing a button that does something else.
			if ( after && after.yaw === live.yaw && after.pitch === live.pitch ) {
				stats.off = "a right drag did not turn the camera";
			}
		},
		report() {
			return {
				samples: stats.samples,
				checked: stats.checked,
				drags: stats.drags,
				maxDrift: {
					yaw: +stats.yaw.toFixed( 4 ),
					pitch: +stats.pitch.toFixed( 4 ),
					distance: +stats.distance.toFixed( 3 )
				},
				off: stats.off
			};
		}
	};
}
