/*
===========================================================================

button.ts - a title button: its three faces, its caption and its control

Every title button draws its normal, focus or press face, its authored
caption, and, while the screen takes input, the control the overlay hit
tests. All three faces are demanded with the button, so hovering never
starts a load.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { imageFace } from "@/engine/foundation/assets/native-image-path";
import { buttonAccess, buttonTextColor } from "@/engine/foundation/ui/button-state";
import { image, nodeTextColor, text, type TitleFrame } from "./frame";

const FOCUS_FACE = "_focus";
const PRESS_FACE = "_press";
// A pressed caption sits one pixel right and down.
const PRESSED_SHIFT = 1;
// The label a captionless button reads to assistive technology.
const BUTTON_LABELS: Readonly<Record<string, string>> = {
	"native:server-prev": "Previous servers",
	"native:server-next": "Next servers"
};
const DEFAULT_BUTTON_LABEL = "Select server";
// The bottom row's buttons: their size, their row below the bottom bar's
// top and their left edges counted from the window's right edge.
const BOTTOM_BUTTON_WIDTH = 92;
const BOTTOM_BUTTON_HEIGHT = 41;
const BOTTOM_BUTTON_ROW = 27;
export const RIGHT_SLOT = 105;
export const MIDDLE_SLOT = 209;
export const LEFT_SLOT = 313;

/*
================
ButtonSpec

One button: its node, control id and place. inhibited and unavailable
are button-state.ts's two disabled reasons.
================
*/
export interface ButtonSpec {
	readonly name: string;
	readonly id: string;
	readonly rect: UiRect;
	readonly alpha: number;
	readonly interactive: boolean;
	readonly inhibited?: boolean;
	readonly unavailable?: boolean;
}

/*
================
button
================
*/
export function button( frame: TitleFrame, spec: ButtonSpec ) {
	const node = frame.nodes![spec.name]!,
		path = node.ddj!.publicPath,
		access = buttonAccess( spec.inhibited ?? false, spec.unavailable ?? false ),
		disabled = access !== "enabled",
		input = frame.view.input;
	const focused = input.hover === spec.id || input.focus === spec.id,
		pressed = input.pressed === spec.id && !disabled;
	const focusPath = imageFace( path, FOCUS_FACE ), pressPath = imageFace( path, PRESS_FACE );
	frame.paths.push( path, focusPath, pressPath );
	image( frame, pressed ? pressPath : !disabled && focused ? focusPath : path, spec.rect, spec.alpha );
	const caption = node.text ? frame.data!.text[node.text] ?? node.text : "";
	if ( caption ) {
		const shift = pressed ? PRESSED_SHIFT : 0, r = spec.rect;
		text( frame, caption, [ r[0] + shift, r[1] + shift, r[2], r[3] ], {
			alpha: spec.alpha,
			hAlign: node.hAlign ?? 0,
			color: buttonTextColor( nodeTextColor( node ), access ),
			node
		} );
	}
	if ( !spec.interactive ) return;
	frame.controls.push( {
		id: spec.id,
		kind: "button",
		label: caption || (BUTTON_LABELS[spec.id] ?? DEFAULT_BUTTON_LABEL),
		rect: spec.rect,
		disabled
	} );
}

/*
================
demandFaces

A button's focus and press faces, demanded beside its normal face.
================
*/
export function demandFaces( paths: string[], path: string ) {
	paths.push( imageFace( path, FOCUS_FACE ), imageFace( path, PRESS_FACE ) );
}

/*
================
faceOf

The face a dialog button shows: pressed, hovered or normal.
================
*/
export function faceOf( frame: TitleFrame, path: string, id: string ) {
	const input = frame.view.input;
	if ( input.pressed === id ) return imageFace( path, PRESS_FACE );
	return input.hover === id ? imageFace( path, FOCUS_FACE ) : path;
}

/*
================
bottomButtonRect

A bottom-row button's rectangle, its left edge slot pixels from the
window's right edge.
================
*/
export function bottomButtonRect( frame: TitleFrame, slot: number ): UiRect {
	return [ frame.w - slot, frame.bottom + BOTTOM_BUTTON_ROW, BOTTOM_BUTTON_WIDTH, BOTTOM_BUTTON_HEIGHT ];
}
