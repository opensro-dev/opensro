/*
===========================================================================

option-step.ts - the later skin's Options window step

Places the window, hands its state to the window module and adds the close
button. The option state stays in ui.ts.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";
import type { OptionWindowInput } from "./option-window-v1696";

const PANEL = "Option";
// optionwnd's root, and the close button from its top right corner.
const WINDOW_WIDTH = 700, WINDOW_HEIGHT = 500, CLOSE_RIGHT = 26, CLOSE_TOP = 10;
// v1.150's camera tab. This window has none, so it opens on the first.
const CAMERA_TAB = 2, FIRST_TAB = 0;

type WindowMark = readonly [number, number, number, number];

export interface OptionStepPaint {
	beginWindow( frame: UiAuthoredFrame ): WindowMark;
	windowOrigin( frame: UiAuthoredFrame, spec: { name: string; initial: UiRect; id: string; } ): UiRect;
	closeButton( frame: UiAuthoredFrame, x: number, y: number, id: CloseControlId ): void;
	endWindow( frame: UiAuthoredFrame, mark: WindowMark ): void;
}

export interface OptionStepWindow {
	draw( frame: UiAuthoredFrame, input: OptionWindowInput ): void;
}

/*
================
OptionStepView

What the window shows; the step adds where it stands.
================
*/
export type OptionStepView = Omit<OptionWindowInput, "x" | "y">;

/*
================
drawOptionStep

Returns the tab that was drawn, for the caller to keep.
================
*/
export function drawOptionStep(
	frame: UiAuthoredFrame,
	paint: OptionStepPaint,
	window: OptionStepWindow,
	view: OptionStepView
): number {
	const tab = view.tab === CAMERA_TAB ? FIRST_TAB : view.tab;
	const admission = paint.beginWindow( frame );
	const [x, y] = paint.windowOrigin( frame, {
		name: PANEL,
		initial: [
			Math.max( 0, Math.floor( (frame.w - WINDOW_WIDTH) / 2 ) ),
			Math.max( 0, Math.floor( (frame.h - WINDOW_HEIGHT) / 2 ) ),
			WINDOW_WIDTH,
			WINDOW_HEIGHT
		],
		id: "window-drag:Option"
	} );
	window.draw( frame, { ...view, x, y, tab } );
	paint.closeButton( frame, x + WINDOW_WIDTH - CLOSE_RIGHT, y + CLOSE_TOP, panelCloseId( PANEL ) );
	paint.endWindow( frame, admission );
	return tab;
}
