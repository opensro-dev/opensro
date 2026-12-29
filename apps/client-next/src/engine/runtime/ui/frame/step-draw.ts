/*
===========================================================================

step-draw.ts - the frame's draw steps, bound to one step's frame

ui.ts still draws some windows itself, with positional calls. This binds
the frame owner's functions to the step's frame once, so
those calls stay short and ui.ts keeps no wrapper of its own. A window in
its own module draws through its paint interface instead.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { WindowOp } from "@/engine/foundation/ui/window-ops";
import type { AuthoredFormPaint, UiAuthoredFrame, UiWindowMark, WindowOpsPaint } from "./frame-contract";
import type { HudDrawPrimitives } from "../hud/hud-draw";

type Color = UiQuad["color"];

/*
================
StepPaint

The frame owner's functions this binds. frame.ts is ui.ts's own module, so
ui.ts lends it, as it does to the HUD (hud-draw.ts).
================
*/
export interface StepPaint extends HudDrawPrimitives {
	windowOrigin(
		frame: UiAuthoredFrame,
		spec: {
			name: string;
			initial: UiRect;
			id: string;
			options: { drag?: UiRect; nativeExtent?: readonly [number, number]; };
		}
	): UiRect;
	endWindow( frame: UiAuthoredFrame, mark: UiWindowMark, owner: string, source: UiRect | undefined ): void;
	paintWindowOps: WindowOpsPaint["paintWindowOps"];
	nativePage: AuthoredFormPaint["nativePage"];
	label( frame: UiAuthoredFrame, spec: { value: string; x: number; y: number; color: Color; clip: UiRect; } ): void;
}

/*
================
createStepDraw
================
*/
export function createStepDraw( frame: UiAuthoredFrame, draw: StepPaint ) {
	/*
	================
	windowOrigin
	================
	*/
	function windowOrigin(
		name: string,
		initial: UiRect,
		id = "window-drag:" + name,
		options: { drag?: UiRect; nativeExtent?: readonly [number, number]; } = {}
	) {
		return draw.windowOrigin( frame, { name, initial, id, options } );
	}

	/*
	================
	rect
	================
	*/
	function rect(
		r: UiRect,
		color: Color,
		textureId = "",
		uv: UiRect = [ 0, 0, 1, 1 ],
		clip: UiRect = frame.full
	) {
		return draw.rect( frame, { r, color, textureId, uv, clip } );
	}

	/*
	================
	image
	================
	*/
	function image(
		r: UiRect,
		path: string,
		color: Color = frame.white,
		uv: UiRect = [ 0, 0, 1, 1 ],
		clip: UiRect = frame.full
	) {
		return draw.image( frame, { r, path, color, uv, clip } );
	}

	/*
	================
	paintWindowOps
	================
	*/
	function paintWindowOps( ops: readonly WindowOp[] ) {
		return draw.paintWindowOps( frame, ops );
	}

	/*
	================
	label
	================
	*/
	function label(
		value: string,
		x: number,
		y: number,
		color: Color = frame.white,
		clip: UiRect = frame.full
	) {
		return draw.label( frame, { value, x, y, color, clip } );
	}

	/*
	================
	beginWindow
	================
	*/
	function beginWindow() {
		return draw.beginWindow( frame );
	}

	/*
	================
	endWindow
	================
	*/
	function endWindow(
		mark: UiWindowMark,
		owner = "primary",
		source?: UiRect
	) {
		return draw.endWindow( frame, mark, owner, source );
	}

	/*
	================
	button
	================
	*/
	function button(
		id: string,
		value: string,
		x: number,
		y: number,
		width = 120,
		disabled = false,
		selected = false,
		clientTop?: number
	) {
		return draw.button( frame, { id, value, x, y, width, disabled, selected, clientTop } );
	}

	/*
	================
	authoredLabeledButton
	================
	*/
	function authoredLabeledButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		caption: string,
		disabled = false
	) {
		return draw.authoredLabeledButton( frame, { node, ox, oy, id, caption, disabled } );
	}

	/*
	================
	nativePage
	================
	*/
	function nativePage( layout: AuthoredLayout, px: number, py: number, exclude: readonly number[] = [] ) {
		return draw.nativePage( frame, { layout, px, py, exclude } );
	}

	return {
		authoredLabeledButton,
		beginWindow,
		button,
		endWindow,
		image,
		label,
		nativePage,
		paintWindowOps,
		rect,
		windowOrigin
	};
}
