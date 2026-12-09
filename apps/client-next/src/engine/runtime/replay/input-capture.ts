/*
===========================================================================

input-capture.ts - the player's input and window size while a replay records

Port-only, custom (Experimental "Replay recorder", #6049). Listens on the
window only between a recording's start and its stop, in the capture
phase so a handler that stops propagation cannot hide an event. Each
event keeps what tools/perf/replay/input-replay.mjs feeds back as trusted
CDP input, timed in ms after the recording's start on the epoch clock
(performance.timeOrigin + event.timeStamp), the stream's clock.

The orbit camera (yaw, pitch, distance) is sampled too, for the player,
which holds its camera there (tools/perf/replay/camera-track.mjs): at
the start, when the input owner reports a change (InputOwner
observeCamera: a drag or the wheel), at most one per CAMERA_SAMPLE_MS,
and when the recorder asks (once a second), which also keeps the last
change of a gesture. No timer and no frame are taken.

===========================================================================
*/

import type { CameraInput } from "@/engine/contracts/input";

// Modifier bits, as the player reads them: alt 1, ctrl 2, meta 4, shift 8.
const MOD_ALT = 1, MOD_CTRL = 2, MOD_META = 4, MOD_SHIFT = 8;
const POINTER_EVENTS = [ "mousemove", "mousedown", "mouseup" ] as const;
const KEY_EVENTS = [ "keydown", "keyup" ] as const;
// Camera changes closer than this to the last sample are not kept: the
// player checks its camera no more often (camera-track.mjs CHECK_MS).
const CAMERA_SAMPLE_MS = 100;

/*
================
ReplayInput

One input record; mouse events carry x..buttons, the wheel adds dx..
deltaMode, keys carry key..location.
================
*/
export type ReplayInput = { readonly t: number; readonly type: string; readonly [field: string]: unknown; };

/*
================
ReplayView
================
*/
export interface ReplayView {
	readonly t: number;
	readonly width: number;
	readonly height: number;
	readonly dpr: number;
}

/*
================
ReplayCamera
================
*/
export interface ReplayCamera {
	readonly t: number;
	readonly yaw: number;
	readonly pitch: number;
	readonly distance: number;
}

/*
================
CameraPort

The input owner's orbit camera: read now, and observe its changes
(InputOwner camera, observeCamera).
================
*/
export interface CameraPort {
	read(): CameraInput;
	observe( observer: (( view: CameraInput ) => void) | null ): void;
}

/*
================
mods
================
*/
function mods( event: MouseEvent | KeyboardEvent ): number {
	return (event.altKey ? MOD_ALT : 0) | (event.ctrlKey ? MOD_CTRL : 0) | (event.metaKey ? MOD_META : 0) |
		(event.shiftKey ? MOD_SHIFT : 0);
}

/*
================
createInputCapture

startedAt is the recording's time 0 (epoch ms); ignore is the replay's
own control, whose Stop press is not the game's input; camera is the
input owner's orbit camera.
================
*/
export function createInputCapture( startedAt: number, ignore: Element, camera: CameraPort ) {
	const input: ReplayInput[] = [], views: ReplayView[] = [], cameras: ReplayCamera[] = [];
	const lifetime = new AbortController();
	const options = { capture: true, passive: true, signal: lifetime.signal };
	const at = ( event: Event ) => performance.timeOrigin + event.timeStamp - startedAt;
	const ours = ( event: Event ) => event.target instanceof Node && ignore.contains( event.target );

	/*
	================
	pointer
	================
	*/
	function pointer( event: MouseEvent ) {
		if ( ours( event ) ) return;
		input.push( {
			t: at( event ),
			type: event.type,
			x: event.clientX,
			y: event.clientY,
			button: event.button,
			buttons: event.buttons,
			mods: mods( event )
		} );
	}

	/*
	================
	wheel
	================
	*/
	function wheel( event: WheelEvent ) {
		if ( ours( event ) ) return;
		input.push( {
			t: at( event ),
			type: "wheel",
			x: event.clientX,
			y: event.clientY,
			dx: event.deltaX,
			dy: event.deltaY,
			deltaMode: event.deltaMode,
			mods: mods( event )
		} );
	}

	/*
	================
	key
	================
	*/
	function key( event: KeyboardEvent ) {
		input.push( {
			t: at( event ),
			type: event.type,
			key: event.key,
			code: event.code,
			keyCode: event.keyCode,
			mods: mods( event ),
			repeat: event.repeat,
			location: event.location
		} );
	}

	/*
	================
	view
	================
	*/
	function view( t: number ) {
		views.push( { t, width: innerWidth, height: innerHeight, dpr: devicePixelRatio } );
	}

	/*
	================
	sample

	view at t; a change closer than CAMERA_SAMPLE_MS to the last sample
	is not kept unless forced.
	================
	*/
	function sample( t: number, view: CameraInput, forced: boolean ) {
		const last = cameras.at( -1 );
		if ( !forced && last && t - last.t < CAMERA_SAMPLE_MS ) return;
		cameras.push( { t, yaw: view.yaw, pitch: view.pitch, distance: view.distance } );
	}
	const now = () => performance.timeOrigin + performance.now() - startedAt;

	for ( const type of POINTER_EVENTS ) addEventListener( type, pointer, options );
	for ( const type of KEY_EVENTS ) addEventListener( type, key, options );
	addEventListener( "wheel", wheel, options );
	addEventListener( "resize", event => view( at( event ) ), options );
	camera.observe( change => sample( now(), change, false ) );
	view( 0 );
	sample( 0, camera.read(), true );

	return {
		/*
		================
		stop

		Removes every listener and hands over what was captured.
		================
		*/
		stop() {
			lifetime.abort();
			camera.observe( null );
			return { input, views, cameras };
		},
		/*
		================
		checkpoint

		A camera sample now (the recorder's once-a-second progress), so the
		player has a mark to hold the camera to while nothing moves it.
		================
		*/
		checkpoint() {
			sample( now(), camera.read(), true );
		}
	};
}
