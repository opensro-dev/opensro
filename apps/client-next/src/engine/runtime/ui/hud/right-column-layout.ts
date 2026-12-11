/*
===========================================================================

right-column-layout.ts - the HUD's right column under the minimap

Port-only placement (owner, 2026-12-11): the members under the minimap
stack right-aligned, top to bottom, never overlapping:

  1. the Server Mission gauge's slot (server-event-hud.ts), reserved
     whether the gauge shows or not, so nothing jumps when a mission
     starts (owner, 2026-11-28);
  2. the icon row: the SRO Macro icon at the right, later icons to its
     left on the same row;
  3. the extended quickslot bar, while it sits at its default spot (a
     bar the player dragged keeps the spot they chose);
  4. the guide icons (the academy and the event guide), one under the
     other, under whatever of the above stands in their column.

Every function here is pure: the caller hands in the gauge slot's bottom
(serverEventLayout under the minimap) and the members' sizes, so the
column is known before any member draws (the bar draws before the
minimap does).

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { MACRO_GUIDE_ICON_EDGE_INSET, MACRO_GUIDE_ICON_GAUGE_GAP } from "./sro-macro-hud";

// The column's distance from the screen's right edge: the gauge's and the
// macro icon's own inset, so every member shares one right edge.
export const COLUMN_RIGHT_INSET = MACRO_GUIDE_ICON_EDGE_INSET;
// The gap between two stacked members, and between two icons on a row:
// the macro icon's gap under the gauge.
export const COLUMN_GAP = MACRO_GUIDE_ICON_GAUGE_GAP;
// UiRect components.
const RECT_X = 0, RECT_Y = 1, RECT_WIDTH = 2, RECT_HEIGHT = 3;

/*
================
iconRow

The icon row under the gauge slot (its bottom at top), laid right to left: sizes[0] (the
macro icon) at the column's right edge, each next present icon left of
the last. An absent icon (undefined) takes no room.
================
*/
export function iconRow(
	width: number,
	top: number,
	sizes: readonly (readonly [number, number] | undefined)[]
): (UiRect | undefined)[] {
	const y = top + COLUMN_GAP;
	let right = width - COLUMN_RIGHT_INSET;
	return sizes.map( size => {
		if ( !size ) return undefined;
		const rect: UiRect = [ right - size[0], y, size[0], size[1] ];
		right = rect[RECT_X] - COLUMN_GAP;
		return rect;
	} );
}

/*
================
rowBottom

The icon row's bottom, or the gauge slot's when the row is empty.
================
*/
export function rowBottom( top: number, row: readonly (UiRect | undefined)[] ): number {
	let bottom = top;
	for ( const rect of row ) {
		if ( rect ) bottom = Math.max( bottom, rect[RECT_Y] + rect[RECT_HEIGHT] );
	}
	return bottom;
}

/*
================
barOrigin

The extended quickslot bar's default origin: right-aligned under the
icon row.
================
*/
export function barOrigin( width: number, above: number, barWidth: number ): readonly [number, number] {
	return [ Math.max( 0, width - COLUMN_RIGHT_INSET - barWidth ), above + COLUMN_GAP ];
}

/*
================
guideTop

Where the guide icons start: under the icon row, and under the bar when
the bar stands in the guides' column (its right part covers the column's
right edge band of guideWidth). A bar dragged elsewhere leaves the
guides under the row.
================
*/
export function guideTop( width: number, above: number, bar: UiRect | null, guideWidth: number ): number {
	const left = width - COLUMN_RIGHT_INSET - guideWidth;
	if ( !bar || bar[RECT_X] + bar[RECT_WIDTH] <= left || bar[RECT_Y] > above + guideWidth ) {
		return above + COLUMN_GAP;
	}
	return Math.max( above, bar[RECT_Y] + bar[RECT_HEIGHT] ) + COLUMN_GAP;
}

/*
================
guideRect

The index-th guide icon of the column, each size x size, one under the
other from top.
================
*/
export function guideRect( width: number, top: number, index: number, size: number ): UiRect {
	return [ width - COLUMN_RIGHT_INSET - size, top + index * (size + COLUMN_GAP), size, size ];
}

/*
================
guideBubbleAnchor

The beginner guide label opens left of its icon. Use the whole guide
row as the anchor so its label clears neighboring buttons on that row.
================
*/
export function guideBubbleAnchor( icon: UiRect, neighbors: readonly UiRect[] ): UiRect {
	const [x, y, width, height] = icon;
	let left = x;
	for ( const [nx, ny, , nh] of neighbors ) {
		if ( ny < y + height && y < ny + nh ) left = Math.min( left, nx );
	}
	return [ left, y, width + x - left, height ];
}
