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
import type { WindowOp } from "@/engine/foundation/ui/window-ops";
import type { CloseControlId, UiFrame, WindowOpsPaint } from "./frame-contract";

// The close button's place, from the window's top right corner.
const CLOSE_RIGHT = 26, CLOSE_TOP = 10;

/*
================
OpsWindow

name keys the remembered place and size is the window's own. A title asks for
the HUD's window chrome; a window without one brings its frame in its shapes.
view lists the shapes for the window's top left corner.
================
*/
export interface OpsWindow {
	readonly name: string;
	readonly size: readonly [number, number];
	readonly title?: string;
	readonly closeId: CloseControlId;
	readonly view: ( origin: readonly [number, number] ) => readonly WindowOp[];
}

/*
================
drawOpsWindow

Opens centred, then wherever the player left it.
================
*/
export function drawOpsWindow( frame: UiFrame, draw: WindowOpsPaint, window: OpsWindow ) {
	const { name, size, title, closeId, view } = window, [width, height] = size;
	const mark = draw.beginWindow( frame );
	const initial: UiRect = [ (frame.w - width) / 2, (frame.h - height) / 2, width, height ];
	const [x, y] = draw.windowOrigin( frame, { name, initial } );
	if ( title !== undefined ) draw.windowBox( frame, { title, x, y, width, height } );
	draw.closeButton( frame, x + width - CLOSE_RIGHT, y + CLOSE_TOP, closeId );
	draw.paintWindowOps( frame, view( [ x, y ] ) );
	draw.endWindow( frame, mark );
}
