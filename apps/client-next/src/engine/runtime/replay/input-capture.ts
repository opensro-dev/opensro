/*
===========================================================================

input-capture.ts - the player's input and window size while a replay records

Port-only, custom (Experimental "Replay recorder", #6049). Listens on the
window only between a recording's start and its stop, in the capture
phase so a handler that stops propagation cannot hide an event. Each
event keeps what tools/perf/replay/input-replay.mjs feeds back as trusted
CDP input, timed in ms after the recording's start on the epoch clock
(performance.timeOrigin + event.timeStamp), the stream's clock.

===========================================================================
*/

// Modifier bits, as the player reads them: alt 1, ctrl 2, meta 4, shift 8.
const MOD_ALT = 1, MOD_CTRL = 2, MOD_META = 4, MOD_SHIFT = 8;
const POINTER_EVENTS = [ "mousemove", "mousedown", "mouseup" ] as const;
const KEY_EVENTS = [ "keydown", "keyup" ] as const;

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
own control, whose Stop press is not the game's input.
================
*/
export function createInputCapture( startedAt: number, ignore: Element ) {
	const input: ReplayInput[] = [], views: ReplayView[] = [];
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

	for ( const type of POINTER_EVENTS ) addEventListener( type, pointer, options );
	for ( const type of KEY_EVENTS ) addEventListener( type, key, options );
	addEventListener( "wheel", wheel, options );
	addEventListener( "resize", event => view( at( event ) ), options );
	view( 0 );

	return {
		/*
		================
		stop

		Removes every listener and hands over what was captured.
		================
		*/
		stop() {
			lifetime.abort();
			return { input, views };
		}
	};
}
