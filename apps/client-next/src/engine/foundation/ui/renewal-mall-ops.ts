/*
===========================================================================

renewal-mall-ops.ts - the renewal Item Mall's draw operations

The renewal window is drawn as a flat list of draw operations that the
renderer (ui.ts) paints with its ordinary primitives: the window owner
(runtime/ui/hud/renewal-mall-view.ts) and its my-info panel
(runtime/ui/hud/renewal-mall-wallet-view.ts) both emit them. This module
is that list's one contract - the op type and the window's text colours -
and the builders every part draws an authored control, a text line and
a button through, so the parts cannot draw one differently.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import type { RenewalMallControl } from "./renewal-mall";

export type RenewalMallColor = readonly [number, number, number, number];

export const RENEWAL_WHITE: RenewalMallColor = [ 1, 1, 1, 1 ] as const;
export const RENEWAL_GOLD: RenewalMallColor = [ 1, 0.86, 0.45, 1 ] as const;
export const RENEWAL_MUTED: RenewalMallColor = [ 0.62, 0.6, 0.55, 1 ] as const;
// The selected rail sub-category's title, bold (255,255,0 and twice the
// stroke in the owner's capture of the v1.696 window, 2026-12-09).
export const RENEWAL_YELLOW: RenewalMallColor = [ 1, 1, 0, 1 ] as const;

// The tiled backgrounds (the com_bg_tile_* fills) repeat their picture.
const TILE_PATH = "/bg_tile/";

/*
================
RenewalMallOp

One draw operation, in screen pixels. "frame" is an eight-part ring
under prefix, a published part prefix like the authored controls carry;
"tile" repeats its picture over rect; "button" and "edit" are hit areas
as well as pixels; "icon" is an item icon by its catalogue name; "doll"
is the try-on mannequin.
================
*/
export type RenewalMallOp =
	| { readonly kind: "frame"; readonly prefix: string; readonly rect: UiRect; }
	// uv: the part of the picture drawn, [u, v, width, height] (0 to 1); the
	// whole picture when absent (the wallet box's bands use a part).
	| { readonly kind: "image"; readonly path: string; readonly rect: UiRect; readonly uv?: UiRect; }
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "icon"; readonly icon: string; readonly rect: UiRect; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: RenewalMallColor;
		readonly hAlign: number;
		readonly vAlign: number;
		// Word-wrapped from the rect's top (a card's name); otherwise one
		// line, aligned in the rect and cut with "..." when too long.
		readonly wrap: boolean;
		// The bold face (the selected rail sub-category's title).
		readonly bold?: boolean;
	}
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly texture: string;
		readonly disabled: boolean;
		readonly selected: boolean;
	}
	| {
		readonly kind: "edit";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly value: string;
		readonly maxLength: number;
		// Where the value's text is drawn; the renderer puts the blinking
		// caret after it while the field has focus.
		readonly textRect: UiRect;
	}
	| { readonly kind: "doll"; readonly rect: UiRect; }
	// A hover region whose help the HUD shows as a tooltip (port-only).
	| { readonly kind: "help"; readonly id: string; readonly text: string; readonly rect: UiRect; };

/*
================
renewalAuthoredOp

One authored picture control at its own rect moved by (dx, dy): a frame
ring, a tiled background (the com_bg_tile_* fills) or a plain picture;
undefined for a control with no picture.
================
*/
export function renewalAuthoredOp( c: RenewalMallControl, dx: number, dy: number ): RenewalMallOp | undefined {
	if ( !c.texture ) return undefined;
	const rect: UiRect = [ dx + c.rect[0], dy + c.rect[1], c.rect[2], c.rect[3] ];
	if ( c.frame ) return { kind: "frame", prefix: c.texture, rect };
	if ( c.texture.includes( TILE_PATH ) ) return { kind: "tile", path: c.texture, rect };
	return { kind: "image", path: c.texture, rect };
}

/*
================
renewalTextOp

One line of text, centred vertically in rect and aligned across it by
hAlign (0 left, 1 centre, 2 right).
================
*/
export function renewalTextOp( value: string, rect: UiRect, color: RenewalMallColor, hAlign: number ): RenewalMallOp {
	return { kind: "text", value, rect, color, hAlign, vAlign: 1, wrap: false };
}

/*
================
renewalButtonOp

An authored button in a section drawn at origin: its picture, under
label (the caption its text key reads).
================
*/
export function renewalButtonOp(
	c: RenewalMallControl,
	id: string,
	label: string,
	disabled: boolean,
	origin: readonly [number, number]
): RenewalMallOp {
	return {
		kind: "button",
		id,
		label,
		rect: [ origin[0] + c.rect[0], origin[1] + c.rect[1], c.rect[2], c.rect[3] ],
		texture: c.texture,
		disabled,
		selected: false
	};
}
