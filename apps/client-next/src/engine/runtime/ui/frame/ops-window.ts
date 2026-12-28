/*
===========================================================================

ops-window.ts - one admitted window whose content is draw operations

The board windows this port lays out itself (the calendars, the Styria Clash,
the fortress cave and introduction) describe their content as a list of
shapes (foundation/ui/window-ops.ts). Around it stand the same steps every
time: admission, the remembered place, the chrome and the close button. They
live here, so ui.ts names only what each window shows.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { OpsWindow, UiFrame, WindowOpsPaint } from "./frame-contract";

// The close button's place, from the window's top right corner.
const CLOSE_RIGHT = 26, CLOSE_TOP = 10;

/*
================
drawOpsWindow

Opens at its place, then wherever the player left it. The close button comes
last: a frame among the shapes is solid and would cover it.
================
*/
export function drawOpsWindow( frame: UiFrame, draw: WindowOpsPaint, window: OpsWindow ) {
	const { name, size, title, closeId, view } = window, [width, height] = size;
	const mark = draw.beginWindow( frame );
	const [left, top] = window.place ?? [ (frame.w - width) / 2, (frame.h - height) / 2 ];
	const initial: UiRect = [ left, top, width, height ];
	const [x, y] = draw.windowOrigin( frame, { name, initial } );
	if ( title !== undefined ) draw.windowBox( frame, { title, x, y, width, height } );
	draw.paintWindowOps( frame, view( [ x, y ] ) );
	draw.closeButton( frame, x + width - CLOSE_RIGHT, y + CLOSE_TOP, closeId );
	draw.endWindow( frame, mark );
}
