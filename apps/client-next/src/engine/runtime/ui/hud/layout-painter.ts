/*
===========================================================================

layout-painter.ts - draw operations from a later client's res_ui layout

The Title window's two pages (hud/title-window-view.ts, the title page;
hud/achievement-page-view.ts, the achievement page) both draw the
v1.696 title_main.2dt controls the same way: a control by its key, its
rect below the window's origin, its own picture, a caption fitted to
its box, and its authored button faces. This module owns those steps
so both pages share one reading of the layout.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { imageFace } from "@/engine/foundation/assets/native-image-path";
import {
	RES_LAYOUT_TYPE_STRETCH,
	STRETCH_DEFAULT_FRAME,
	resLayoutImagePath,
	type ResLayout,
	type ResLayoutControl
} from "@/engine/foundation/ui/res-layout";
import type { WindowOp } from "@/engine/foundation/ui/window-ops";

export type Color = readonly [number, number, number, number];

// The archive root the layout's frame stems sit under (interface/...).
const ARCHIVE_ROOT = "Media/";
export const WHITE: Color = [ 1, 1, 1, 1 ];
export const GREY: Color = [ 150 / 255, 150 / 255, 150 / 255, 1 ];
// The captions over the lists and the descriptions, and a picked name.
export const GOLD: Color = [ 1, 222 / 255, 0, 1 ];
// The face a held button draws: a chosen category and a picked slot
// stay lit (_focus), so the choice reads at a glance.
export const HELD_FACE = "_focus";
// The faces a caption may take, widest first: the HUD's face 0, then
// the retail narrow face (ui-glyphs.ts NARROW_FONT_INDEX).
const WIDE_FACE = 0;
const NARROW_FACE = 1;
// The clear margin a caption keeps inside its control on each side: the
// tab and button art draw their own bevel there.
const CAPTION_PAD = 3;

/*
================
LayoutOp

One draw operation, in screen pixels: the later windows' shapes
(pictures, rings, text, buttons) and a list's scrollbar, a hit area
as well as pixels.
================
*/
export type LayoutOp =
	| WindowOp
	| {
		readonly kind: "scrollbar";
		readonly id: string;
		readonly rect: UiRect;
		readonly total: number;
		readonly page: number;
		readonly value: number;
	};

/*
================
LayoutPainter

The drawing steps over one layout, appending to one op list.
================
*/
export interface LayoutPainter {
	readonly ops: LayoutOp[];
	node( key: string ): ResLayoutControl;
	at( control: ResLayoutControl ): UiRect;
	art( stem: string ): string;
	picture( key: string ): void;
	caption( value: string, rect: UiRect, color: Color, hAlign: number ): void;
	label( key: string, value: string, color?: Color, hAlign?: number ): void;
	button( key: string, id: string, text: string, enabled: boolean, held?: boolean ): void;
}

/*
================
createLayoutPainter

layout is the loaded title_main layout, origin where its root stands,
measure a string's width in one face.
================
*/
export function createLayoutPainter(
	layout: ResLayout,
	origin: readonly [number, number],
	measure: ( value: string, fontIndex: number ) => number
): LayoutPainter {
	const ops: LayoutOp[] = [];
	const [ox, oy] = origin;

	/*
	================
	node

	One authored control by its key path; a layout missing it is a
	broken import, never a silent gap.
	================
	*/
	function node( key: string ): ResLayoutControl {
		const found = layout.controls[key];
		if ( !found ) throw Error( `Title layout has no control ${key}` );
		return found;
	}

	/*
	================
	at

	A control's rect below the draw origin: the record holds absolute
	layout coordinates, the root stands at `origin`.
	================
	*/
	function at( control: ResLayoutControl ): UiRect {
		return [
			ox + control.rect[0] - layout.root.rect[0],
			oy + control.rect[1] - layout.root.rect[1],
			control.rect[2],
			control.rect[3]
		];
	}

	/*
	================
	art
	================
	*/
	function art( stem: string ): string {
		return resLayoutImagePath( stem, layout.images );
	}

	/*
	================
	picture

	A stretch border reuses its side strips for top and bottom.
	Ordinary frames have separate strips and tiles repeat.
	================
	*/
	function picture( key: string ) {
		const control = node( key ), rect = at( control );
		if ( control.frame.endsWith( ".ddj" ) ) ops.push( { kind: "tile", path: art( control.frame ), rect } );
		else if ( control.type === RES_LAYOUT_TYPE_STRETCH ) {
			ops.push( { kind: "stretch", prefix: ARCHIVE_ROOT + (control.frame || STRETCH_DEFAULT_FRAME), rect } );
		} else if ( control.frame ) ops.push( { kind: "frame", prefix: ARCHIVE_ROOT + control.frame, rect } );
		if ( control.texture ) ops.push( { kind: "image", path: art( control.texture ), rect } );
	}

	/*
	================
	caption

	One line of text fitted to its box: face 0 when it fits, the narrow
	face when that fits, else the narrow face cut with an ellipsis. The
	authored boxes were sized for the retail client's smaller glyphs, so
	a caption never spills out of, nor is silently cut by, its control.
	================
	*/
	function caption( value: string, rect: UiRect, color: Color, hAlign: number ) {
		if ( !value ) return;
		const base = { kind: "text", value, rect, color, hAlign, vAlign: 1, clip: rect } as const;
		const room = rect[2] - 2 * CAPTION_PAD;
		if ( measure( value, WIDE_FACE ) <= room ) {
			ops.push( base );
			return;
		}
		const narrow = measure( value, NARROW_FACE ) <= room;
		ops.push(
			narrow ? { ...base, fontIndex: NARROW_FACE } : { ...base, fontIndex: NARROW_FACE, overflow: "ellipsis" }
		);
	}

	/*
	================
	label
	================
	*/
	function label( key: string, value: string, color: Color = WHITE, hAlign = 0 ) {
		caption( value, at( node( key ) ), color, hAlign );
	}

	/*
	================
	button

	An authored button: live with its focus and press faces, or its
	_disable face and greyed caption with no hit area. `held` draws it
	pressed (a chosen category, a picked slot).
	================
	*/
	function button( key: string, id: string, text: string, enabled: boolean, held = false ) {
		const control = node( key ), rect = at( control ), texture = art( control.texture );
		if ( !enabled ) {
			ops.push( { kind: "image", path: imageFace( texture, "_disable" ), rect } );
			caption( text, rect, GREY, 1 );
			return;
		}
		ops.push( {
			kind: "button",
			id,
			label: text,
			rect,
			texture: held ? imageFace( texture, HELD_FACE ) : texture,
			color: WHITE,
			selected: held
		} );
		caption( text, rect, WHITE, 1 );
	}

	return { ops, node, at, art, picture, caption, label, button };
}
