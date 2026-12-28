/*
===========================================================================

magic-cube-window.ts - the Magic Cube's linked storage, drawn

Port-only, not native (#3906). Client-local after the use confirm; the
contents are the linkedStorage on the cube's bag row. magic-cube-hud.ts
owns which cube is open; this file lays it out and owns nothing.

===========================================================================
*/

import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { isMagicCube } from "@/engine/foundation/gameplay/magic-cube";
import type { UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";
import { drawItemCell, drawMessageTile, ITEM_CELL_STEP, itemCell } from "./item-box";

const NAME = "Magic Cube";
const CLOSE_KEY = "UIIT_CTL_LETTER_WINDOWSCLOSE";
const COLUMNS = 5;
const SIDE_MARGIN = 56;
const ROWS_MARGIN = 118;
// Left of the centre, so the bag beside it stays in view.
const CENTRE_SHIFT = 120;
const TITLE_HEIGHT = 34;
const GRID_X = 18;
const GRID_Y = 68;
const CLOSE_WIDTH = 62;

/*
================
MagicCubePaint
================
*/
export interface MagicCubePaint extends WindowButtonPaint, Pick<ItemCellPaint, "nativeItem"> {
	endWindow( frame: UiAuthoredFrame, mark: readonly [number, number, number, number], owner?: string ): void;
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; } ): void;
}

/*
================
drawMagicCube

busy greys the items out while a bag change is on its way.
================
*/
export function drawMagicCube(
	frame: UiAuthoredFrame,
	draw: MagicCubePaint,
	view: {
		readonly cube: InventoryItem | undefined;
		readonly busy: boolean;
		readonly itemSlots: HudItemSlotContext;
	}
) {
	const { cube, busy, itemSlots } = view;
	const capacity = cube?.linkedStorage?.capacity ?? cube?.nativeFields?.itemParam9_2bc ?? 0;
	if ( !cube || !isMagicCube( cube.typeFlags ) || capacity <= 0 ) return;
	const title = cube.name ?? NAME;
	const width = SIDE_MARGIN + COLUMNS * ITEM_CELL_STEP;
	const height = ROWS_MARGIN + Math.ceil( capacity / COLUMNS ) * ITEM_CELL_STEP;
	const mark = draw.beginWindow( frame );
	const [x, y] = draw.windowOrigin( frame, {
		name: NAME,
		initial: [
			Math.max( 0, Math.floor( (frame.w - width) / 2 ) - CENTRE_SHIFT ),
			Math.floor( (frame.h - height) / 2 ),
			width,
			height
		]
	} );
	frame.controls.push( {
		id: "magic-cube-body",
		label: title,
		kind: "region",
		rect: [ x, y + TITLE_HEIGHT, width, height - TITLE_HEIGHT ]
	} );
	draw.windowBox( frame, { title, x, y, width, height } );
	drawMessageTile( frame, [ x + 12, y + 40, width - 24, height - 56 ] );
	frame.quads.push(
		...frame.text.quads(
			`${cube.quantity} / ${capacity}`,
			[ x + 16, y + 44, width - 32, 18 ],
			frame.full,
			frame.white,
			{ hAlign: 1 }
		)
	);
	for ( let slot = 0; slot < capacity; slot++ ) {
		const r = itemCell( x + GRID_X, y + GRID_Y, slot, COLUMNS );
		drawItemCell( frame, draw, r );
		const item = cube.linkedStorage?.rows.find( row => row.slot === slot );
		draw.nativeItem( frame, itemSlots, { id: `magic-cube-slot:${slot}`, item, r, disabled: busy } );
	}
	draw.button( frame, {
		id: "magic-cube-close",
		value: frame.copy( CLOSE_KEY ),
		x: x + width - 74,
		y: y + 5,
		width: CLOSE_WIDTH
	} );
	draw.endWindow( frame, mark, "magic-cube" );
}
