/*
===========================================================================

window-ops.ts - the shapes a later-client or board window draws

A view in runtime/ui/hud returns a list of these, in screen pixels, and
runtime/ui/frame/window-ops.ts draws them. The view stays a plain function
its tests can read, and every such window's buttons light the same way.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { imageFace } from "@/engine/foundation/assets/native-image-path";

type Color = readonly [number, number, number, number];

// A button's faces: the authored art, then under the cursor and held.
const FOCUS_FACE = "_focus";
const PRESS_FACE = "_press";

/*
================
WindowButtonOp

A hit area with its art, if it has any. `flat` art is one picture with no
focus or press face.
================
*/
export interface WindowButtonOp {
	readonly kind: "button";
	readonly id: string;
	readonly label: string;
	readonly rect: UiRect;
	readonly texture: string;
	readonly color: Color;
	readonly selected: boolean;
	readonly disabled?: boolean;
	readonly flat?: boolean;
}

/*
================
WindowTextOp

`clip` is the control's text board: glyphs outside it are cut, as a
CNIFStatic/CNIFEdit draws into a board its own size (CNIFTextBoard).
`fontIndex` 1 is the retail narrow face, for a caption fitted to a tight
box; `overflow` ends one that is still too wide with an ellipsis.
================
*/
export interface WindowTextOp {
	readonly kind: "text";
	readonly value: string;
	readonly rect: UiRect;
	readonly color: Color;
	readonly hAlign: number;
	readonly vAlign: number;
	readonly clip?: UiRect;
	readonly fontIndex?: number;
	readonly overflow?: "ellipsis";
}

/*
================
WindowOp

`frame` is a ring of eight pieces and `stretch` one of six, both named by
their shared prefix. `hover` is an area with a tooltip and no click.
================
*/
export type WindowOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "image"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "frame"; readonly prefix: string; readonly rect: UiRect; }
	| { readonly kind: "stretch"; readonly prefix: string; readonly rect: UiRect; }
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
	| { readonly kind: "hover"; readonly id: string; readonly label: string; readonly rect: UiRect; }
	| WindowTextOp
	| WindowButtonOp;

/*
================
windowButtonFace

Pressed while the press that started on the button is still over it, focus
while only hovered, else its authored art.
================
*/
export function windowButtonFace( op: WindowButtonOp, hover: string | null, pressed: string | null ): string {
	if ( !op.texture || op.flat || op.disabled || hover !== op.id ) return op.texture;
	return imageFace( op.texture, pressed === op.id ? PRESS_FACE : FOCUS_FACE );
}

/*
================
windowOpPictures

Every picture the ops may draw, for resource admission: all of a button's
faces, so a hover never blanks it. The renderer names a ring's pieces.
================
*/
export function windowOpPictures( ops: readonly WindowOp[] ): string[] {
	const out = new Set<string>();
	for ( const op of ops ) {
		if ( op.kind === "tile" || op.kind === "image" ) out.add( op.path );
		if ( op.kind !== "button" || !op.texture ) continue;
		out.add( op.texture );
		if ( op.flat ) continue;
		out.add( imageFace( op.texture, FOCUS_FACE ) );
		out.add( imageFace( op.texture, PRESS_FACE ) );
	}
	return [ ...out ];
}
