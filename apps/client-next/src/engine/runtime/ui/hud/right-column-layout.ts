/*
===========================================================================

right-column-layout.ts - the HUD's right column under the minimap

Port-only placement (owner, 2026-12-11): the members under the minimap
stack right-aligned, top to bottom, never overlapping:

  1. the Server Mission gauge's slot (server-event-hud.ts), reserved
     whether the gauge shows or not, so nothing jumps when a mission
     starts (owner, 2026-11-28);
  2. the icon row: the SRO Macro icon at the right, the duel icon left
     of it, then the guide icons (the academy, the event guide and the
     level-up quest notice) left of those, every icon centred on one
     band (owner, 2026-12-12: "those icons should always be on same
     row"). The band keeps the guides' height whether one shows or not,
     so nothing under it jumps when one appears;
  3. the quest tracker, while a quest is tracked, on its authored line
     (y 267) under the row (owner, 2026-12-12: gauge, icons, tracker,
     then the bar);
  4. the extended quickslot bar, while it sits at its default spot: under
     the tracker, or under the row with no quest tracked (a bar the
     player dragged keeps the spot they chose).

With the icon row empty (no macro or duel icon) the bar keeps its native
spot, the guides make a row of their own under it rather than on it
(owner, 2026-12-11: whatever the settings, nothing in the column
overlaps), and the tracker steps below every member it would cover
(questTrackerPlacement), as it does below any window.

The v1.696 skin stacks its guide icons in rows (guide-icons-hud.ts
slot()); that stack starts under the gauges that stand, and under the
bar when the bar stands in its band (stackTop). The bar's default spot
hangs under those gauges too, so its second bar never covers them.

Every function here is pure: the caller hands in the gauge slot's bottom
(serverEventLayout under the minimap) and the members' sizes, so the
column is known before any member draws (the bar draws before the
minimap does).

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { QUEST_TRACKER_Y } from "@/engine/foundation/ui/quest-list";
import { MACRO_GUIDE_ICON_EDGE_INSET, MACRO_GUIDE_ICON_GAUGE_GAP } from "./sro-macro-hud";

// The column's distance from the screen's right edge: the gauge's and the
// macro icon's own inset, so every member shares one right edge.
export const COLUMN_RIGHT_INSET = MACRO_GUIDE_ICON_EDGE_INSET;
// The gap between two stacked members, and between two icons on a row:
// the macro icon's gap under the gauge.
export const COLUMN_GAP = MACRO_GUIDE_ICON_GAUGE_GAP;
// The icon row's band: the guide icons' 40x40 art (guide-icons-hud.ts
// GUIDE_ICON_SIZE), the tallest icon the row holds.
export const ROW_HEIGHT = 40;
// UiRect components.
const RECT_X = 0, RECT_Y = 1, RECT_WIDTH = 2, RECT_HEIGHT = 3;

/*
================
GuideColumn

The HUD's right column this frame: the bottom of the gauge slot, the
icon row's icons (iconRow) and the extended bar as drawn. ui.ts names it
on the desktop v1.150 layout only.
================
*/
export interface GuideColumn {
	readonly above: number;
	readonly row: readonly (UiRect | undefined)[];
	readonly bar: UiRect | null;
}

/*
================
iconRow

The icon row under the gauge slot (its bottom at top), laid right to left: sizes[0] (the
macro icon) at the column's right edge, each next present icon left of
the last, all centred on the row's band. An absent icon (undefined)
takes no room.
================
*/
export function iconRow(
	width: number,
	top: number,
	sizes: readonly (readonly [number, number] | undefined)[]
): (UiRect | undefined)[] {
	let right = width - COLUMN_RIGHT_INSET;
	return sizes.map( size => {
		if ( !size ) return undefined;
		const rect = rowSlot( right, top + COLUMN_GAP, size );
		right = nextRowRight( rect );
		return rect;
	} );
}

/*
================
rowBottom

The icon row's bottom - its whole band, whatever its icons' heights - or
the gauge slot's when the row is empty.
================
*/
export function rowBottom( top: number, row: readonly (UiRect | undefined)[] ): number {
	let bottom = top;
	for ( const rect of row ) {
		if ( rect ) bottom = Math.max( bottom, top + COLUMN_GAP + ROW_HEIGHT, rect[RECT_Y] + rect[RECT_HEIGHT] );
	}
	return bottom;
}

/*
================
rowSlot

An icon on a row whose band starts at top: its right edge at right,
centred on the band (an icon taller than the band hangs from its top).
================
*/
export function rowSlot( right: number, top: number, size: readonly [number, number] ): UiRect {
	return [ right - size[0], top + Math.max( 0, Math.floor( (ROW_HEIGHT - size[1]) / 2 ) ), size[0], size[1] ];
}

/*
================
nextRowRight

Where the icon left of rect ends on its row.
================
*/
export function nextRowRight( rect: UiRect ): number {
	return rect[RECT_X] - COLUMN_GAP;
}

/*
================
guideRowStart

Where the guide icons' row starts, as [right edge, band top]: on the
icon row, left of its icons, while it holds one; else a row of their
own at the column's right edge, under the bar when the bar stands in
the column (guideTop). guideWidth is the first guide's width.
================
*/
export function guideRowStart( width: number, column: GuideColumn, guideWidth: number ): readonly [number, number] {
	let right = width - COLUMN_RIGHT_INSET, icons = 0;
	for ( const rect of column.row ) {
		if ( !rect ) continue;
		right = Math.min( right, nextRowRight( rect ) );
		icons++;
	}
	if ( icons > 0 ) return [ right, column.above + COLUMN_GAP ];
	return [ right, guideTop( width, column.above, column.bar, guideWidth ) ];
}

/*
================
trackerBottom

The bottom of the quest tracker under the icon row (its bottom at
above): the tracker stands on its authored line, or a gap under the row
should the row reach past it, as questTrackerPlacement steps it; above
itself while the column holds no tracker (height 0).
================
*/
export function trackerBottom( above: number, height: number ): number {
	if ( height <= 0 ) return above;
	return (above > QUEST_TRACKER_Y ? above + COLUMN_GAP : QUEST_TRACKER_Y) + height;
}

/*
================
barOrigin

The extended quickslot bar's default origin: right-aligned under above,
the column's last member before it (the tracker, else the icon row).
================
*/
export function barOrigin( width: number, above: number, barWidth: number ): readonly [number, number] {
	return [ Math.max( 0, width - COLUMN_RIGHT_INSET - barWidth ), above + COLUMN_GAP ];
}

/*
================
guideTop

Where the guides' own row starts while the icon row is empty: under the
gauge slot (above), and under the bar when the bar stands in the guides'
column (its right part covers the column's right edge band of
guideWidth). A bar dragged elsewhere leaves the guides under the slot.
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
stackTop

Where a stack of icons whose first row is band starts: at top, or under
the bar when the bar covers any of the band.
================
*/
export function stackTop( top: number, band: UiRect, bar: UiRect | null ): number {
	if ( !bar || !overlaps( band, bar ) ) return top;
	return Math.max( top, bar[RECT_Y] + bar[RECT_HEIGHT] + COLUMN_GAP );
}

/*
================
overlaps
================
*/
function overlaps( a: UiRect, b: UiRect ): boolean {
	return a[RECT_X] < b[RECT_X] + b[RECT_WIDTH] && b[RECT_X] < a[RECT_X] + a[RECT_WIDTH] &&
		a[RECT_Y] < b[RECT_Y] + b[RECT_HEIGHT] && b[RECT_Y] < a[RECT_Y] + a[RECT_HEIGHT];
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
