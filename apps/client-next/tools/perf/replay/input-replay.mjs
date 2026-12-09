/*
===========================================================================

input-replay.mjs - the recorded input, replayed as trusted browser input

Each recorded mouse, wheel and key event is dispatched through CDP
(Input.*) at its offset from the stream's start: the canvas captures its
pointer, which a synthetic DOM event cannot. The scheduler sleeps until
SPIN_MS before an event, then spins, so input lands within a millisecond.

===========================================================================
*/
// The input scheduler sleeps until this close to an event, then spins.
const SPIN_MS = 2;
// CDP's mouse buttons by DOM button index, and its modifier bits by ours
// (runtime/replay/input-capture.ts: alt 1, ctrl 2, meta 4, shift 8 - CDP's own order).
const BUTTONS = [ "left", "middle", "right", "back", "forward" ];
const COMMAND_MODIFIERS = 1 | 2 | 4;
// A wheel recorded in lines (deltaMode 1) or pages (2), in CDP's pixels.
const WHEEL_PIXELS = [ 1, 40, 800 ];

/*
================
epochNow
================
*/
export function epochNow() {
	return performance.timeOrigin + performance.now();
}

/*
================
waitUntil

Sleeps to SPIN_MS before at, then spins: input lands within a millisecond.
================
*/
async function waitUntil( at ) {
	const sleep = at - epochNow() - SPIN_MS;
	if ( sleep > 0 ) await new Promise( resolve => setTimeout( resolve, sleep ) );
	while ( epochNow() < at ) {}
}

/*
================
cdpInput

The CDP command and parameters that replay one recorded event.
================
*/
function cdpInput( event ) {
	const pointer = { x: event.x, y: event.y, modifiers: event.mods, buttons: event.buttons };
	if ( event.type === "mousemove" ) {
		return [ "Input.dispatchMouseEvent", { type: "mouseMoved", button: "none", ...pointer } ];
	}
	if ( event.type === "mousedown" || event.type === "mouseup" ) {
		const type = event.type === "mousedown" ? "mousePressed" : "mouseReleased";
		return [ "Input.dispatchMouseEvent", {
			type,
			button: BUTTONS[event.button] ?? "none",
			clickCount: 1,
			...pointer
		} ];
	}
	if ( event.type === "wheel" ) {
		const scale = WHEEL_PIXELS[event.deltaMode] ?? 1;
		return [ "Input.dispatchMouseEvent", {
			type: "mouseWheel",
			deltaX: event.dx * scale,
			deltaY: event.dy * scale,
			...pointer
		} ];
	}
	const printable = event.key.length === 1 && !(event.mods & COMMAND_MODIFIERS);
	const key = {
		key: event.key,
		code: event.code,
		windowsVirtualKeyCode: event.keyCode,
		nativeVirtualKeyCode: event.keyCode,
		modifiers: event.mods,
		autoRepeat: event.repeat,
		location: event.location
	};
	if ( event.type === "keyup" ) return [ "Input.dispatchKeyEvent", { type: "keyUp", ...key } ];
	return [
		"Input.dispatchKeyEvent",
		printable ?
			{ type: "keyDown", text: event.key, unmodifiedText: event.key, ...key } :
			{ type: "rawKeyDown", ...key }
	];
}

/*
================
playInput

Dispatches each recorded event at t0 plus its offset, and hands each
camera sample (camera-track.mjs) to track; answers how late the latest
input ran.
================
*/
export async function playInput( cdp, timeline, t0, track ) {
	let late = 0;
	for ( const event of timeline ) {
		await waitUntil( t0 + event.at );
		if ( event.type === "camera" ) {
			await track.check( event );
			continue;
		}
		late = Math.max( late, epochNow() - t0 - event.at );
		const [method, params] = cdpInput( event );
		await cdp.send( method, params );
	}
	return late;
}
