/*
===========================================================================

viewer-input.ts - the interactive viewer's pointer and wheel

Port-only, not native (docs/guides/VIEWER.md). viewer.ts owns the view
state it draws from (ViewerView); this module turns the picture canvas's
input into changes of it: a left drag (or one finger) turns the model, a
right drag moves the camera across the view (viewer-camera.ts
pannedCamera), the wheel zooms. The page's context menu never opens, so a
right click is a camera drag on every page that embeds the viewer. Each
change calls the viewer's change, which wakes its loop; nothing draws
while the pointer rests.

===========================================================================
*/

// Radians of turn per dragged pixel.
const YAW_PER_PIXEL = 0.01;
// The zoom factor per wheel pixel, and the zoom range around the framed
// distance.
const ZOOM_PER_WHEEL_PIXEL = 0.001;
const MIN_ZOOM = 0.4, MAX_ZOOM = 2.5;
// MouseEvent.button: the primary button (and a touch) turns, the
// secondary (right) button moves the camera.
const TURN_BUTTON = 0;
const PAN_BUTTON = 2;
// Half-heights of the view per picture height dragged: the model follows
// the pointer across the picture.
const PAN_PER_HEIGHT = 2;
// The pan's range each way in half-heights: the model's centre never
// leaves the picture.
const MAX_PAN = 1;
// The cursor while the camera moves; the page's own (grab) otherwise.
const PAN_CURSOR = "move";

/*
================
ViewerView

What the interactive picture is drawn from: the model's turn, the
camera's zoom around its framing, and its pan in half-heights (x right,
y up).
================
*/
export interface ViewerView {
	yaw: number;
	zoom: number;
	pan: [number, number];
}

/*
================
ViewerInputPorts

ready: whether the model is framed (input before it changes nothing).
change: the view changed; draw it.
================
*/
export interface ViewerInputPorts {
	ready: () => boolean;
	change: () => void;
}

interface Drag {
	kind: "turn" | "pan";
	x: number;
	y: number;
}

/*
================
clampPan
================
*/
function clampPan( value: number ): number {
	return Math.min( MAX_PAN, Math.max( -MAX_PAN, value ) );
}

/*
================
dragView

One pointer step of a drag: the turn follows x, the pan follows both
axes in the picture's height (screen y runs down, the pan's y up).
================
*/
function dragView( view: ViewerView, drag: Drag, dx: number, dy: number, height: number ): void {
	if ( drag.kind === "turn" ) {
		view.yaw += dx * YAW_PER_PIXEL;
		return;
	}
	const scale = PAN_PER_HEIGHT / Math.max( height, 1 );
	view.pan = [ clampPan( view.pan[0] + dx * scale ), clampPan( view.pan[1] - dy * scale ) ];
}

/*
================
attachViewerInput

Listens on the picture canvas for the view's whole life (the interactive
page never detaches it).
================
*/
export function attachViewerInput( picture: HTMLCanvasElement, view: ViewerView, ports: ViewerInputPorts ): void {
	let drag: Drag | null = null;
	// The picture fills the page (viewer.html), so no right click opens a menu.
	picture.addEventListener( "contextmenu", event => event.preventDefault() );
	picture.addEventListener( "pointerdown", event => {
		if ( event.button !== TURN_BUTTON && event.button !== PAN_BUTTON ) return;
		drag = { kind: event.button === PAN_BUTTON ? "pan" : "turn", x: event.clientX, y: event.clientY };
		if ( drag.kind === "pan" ) picture.style.cursor = PAN_CURSOR;
		picture.setPointerCapture( event.pointerId );
	} );
	picture.addEventListener( "pointermove", event => {
		if ( drag === null || !ports.ready() ) return;
		dragView( view, drag, event.clientX - drag.x, event.clientY - drag.y, picture.clientHeight );
		drag.x = event.clientX;
		drag.y = event.clientY;
		ports.change();
	} );
	// A cancelled touch or a lost capture ends the drag as a release does,
	// so the next move neither turns nor moves anything.
	for ( const end of [ "pointerup", "pointercancel", "lostpointercapture" ] as const ) {
		picture.addEventListener( end, () => {
			drag = null;
			picture.style.cursor = "";
		} );
	}
	picture.addEventListener( "wheel", event => {
		if ( !ports.ready() ) return;
		event.preventDefault();
		view.zoom = Math.min(
			MAX_ZOOM,
			Math.max( MIN_ZOOM, view.zoom * Math.exp( event.deltaY * ZOOM_PER_WHEEL_PIXEL ) )
		);
		ports.change();
	}, { passive: false } );
}
