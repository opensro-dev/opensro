/*
===========================================================================

item-box.ts - the body and item cells of the port's own item windows

Port-only. The windows v1.150 has no page for (the hire list, the reward
chest, the Magic Cube) fill their frame with the client's message tile and
draw their items in the same bronze-edged cells.

===========================================================================
*/

import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { portWindowTile } from "@/engine/foundation/ui/window-box";
import type { UiFrame } from "../frame/frame-contract";

// A cell and the step from one to the next.
export const ITEM_CELL = 32;
export const ITEM_CELL_STEP = 36;
const EDGE = 1;
const EDGE_COLOR: UiQuad["color"] = [ 0.38, 0.34, 0.25, 1 ];
const WELL_COLOR: UiQuad["color"] = [ 0.035, 0.04, 0.035, 1 ];

/*
================
drawMessageTile

The message tile over r, asked for before it is drawn.
================
*/
export function drawMessageTile( frame: UiFrame, r: UiRect ) {
	const tile = portWindowTile();
	frame.paths.push( tile );
	frame.quads.push( ...normalTile( r, tile, frame.resources.size( tile ), frame.full ) );
}

/*
================
itemCell

Where the index-th cell sits in a grid of columns starting at (x, y).
================
*/
export function itemCell( x: number, y: number, index: number, columns: number ): UiRect {
	return [
		x + (index % columns) * ITEM_CELL_STEP,
		y + Math.floor( index / columns ) * ITEM_CELL_STEP,
		ITEM_CELL,
		ITEM_CELL
	];
}

/*
================
drawItemCell

An empty cell; the item, if any, is drawn over it.
================
*/
export function drawItemCell(
	frame: UiFrame,
	draw: { rect( frame: UiFrame, spec: { r: UiRect; color: UiQuad["color"]; } ): void; },
	r: UiRect
) {
	draw.rect( frame, {
		r: [ r[0] - EDGE, r[1] - EDGE, r[2] + 2 * EDGE, r[3] + 2 * EDGE ],
		color: EDGE_COLOR
	} );
	draw.rect( frame, { r, color: WELL_COLOR } );
}
