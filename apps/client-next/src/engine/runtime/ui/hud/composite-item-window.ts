/*
===========================================================================

composite-item-window.ts - a premium package's limited uses, drawn

One button per limited item of the package, off when none is left, then a
cancel button; the window grows to their count. composite-item-hud.ts owns
which package is open and tells what the window is; this file owns nothing.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { AuthoredControlPaint, UiAuthoredFrame, WindowPaint } from "../frame/frame-contract";

const BUTTON_IMAGE = "Media/interface/system/sys_button.ddj";
// The common close button's place from the window's right and top edges.
const CLOSE_RIGHT = 26;
const CLOSE_TOP = 10;
// 6AF780: buttons at bounds + (0x1F, 0x3A), 150 x 25, 0x22 apart.
const BUTTON_LEFT = 0x1f;
const BUTTON_TOP = 0x3a;
const BUTTON_WIDTH = 0x96;
const BUTTON_HEIGHT = 0x19;
const BUTTON_PITCH = 0x22;
// Per button, the background tile grows 0x14, the frame 0x22 and the
// window 0x24, from 0, 0x0F and 0x46.
const TILE_STEP = 0x14;
const FRAME_BASE = 0x0f;
const FRAME_STEP = 0x22;
const WINDOW_BASE = 0x46;
const WINDOW_STEP = 0x24;

/*
================
CompositeItemLayout

Rects relative to the window's top left. width and the frame and tile
x/width come from the authored layout; 6AF780 changes only heights.
================
*/
export interface CompositeItemLayout {
	readonly height: number;
	readonly frameHeight: number;
	readonly tileHeight: number;
	readonly buttons: readonly UiRect[];
}

/*
================
compositeItemLayout

The geometry for a package with rows limited items (rows + 1 buttons).
================
*/
export function compositeItemLayout( rows: number ): CompositeItemLayout {
	const count = rows + 1;
	return {
		height: WINDOW_BASE + WINDOW_STEP * count,
		frameHeight: FRAME_BASE + FRAME_STEP * count,
		tileHeight: TILE_STEP * count,
		buttons: Array.from(
			{ length: count },
			( _, i ) => [ BUTTON_LEFT, BUTTON_TOP + i * BUTTON_PITCH, BUTTON_WIDTH, BUTTON_HEIGHT ] as UiRect
		)
	};
}

/*
================
compositeItemCaption

6AF780's "%s(%d)": the item name and its uses left.
================
*/
export function compositeItemCaption( name: string, uses: number ): string {
	return name + "(" + uses + ")";
}

/*
================
CompositeItemPaint
================
*/
export interface CompositeItemPaint
	extends
		Pick<WindowPaint, "windowBox" | "closeButton">,
		Pick<AuthoredControlPaint, "beginWindow" | "endWindow" | "authoredChrome" | "authoredLabeledButton"> {}

/*
================
CompositeItemRow

One limited item of the open package and its uses left.
================
*/
export interface CompositeItemRow {
	readonly itemRefObjId: number;
	readonly itemName?: string;
	readonly uses: number;
}

/*
================
CompositeItemView

window is the root layout's entry for the box, page its own controls.
================
*/
export interface CompositeItemView {
	readonly window: AuthoredControl;
	readonly page: AuthoredLayout;
	readonly rows: readonly CompositeItemRow[];
}

/*
================
withHeight
================
*/
function withHeight( node: AuthoredControl, height: number ): AuthoredControl {
	const [x, y, width] = node.rect;
	return { ...node, rect: [ x, y, width, height ] };
}

/*
================
drawCompositeItem

Centred on the screen, as 69F0F0 opens it.
================
*/
export function drawCompositeItem( frame: UiAuthoredFrame, draw: CompositeItemPaint, view: CompositeItemView ) {
	const { page, rows } = view, box = compositeItemLayout( rows.length ), width = view.window.rect[2];
	const ox = Math.max( 0, Math.floor( (frame.w - width) / 2 ) );
	const oy = Math.max( 0, Math.floor( (frame.h - box.height) / 2 ) );
	const tile = page.GDR_COMPOSITE_BGTILE!, border = page.GDR_COMPOSITE_FRAME!;
	const mark = draw.beginWindow( frame );
	draw.windowBox( frame, { title: frame.copy( view.window.text ), x: ox, y: oy, width, height: box.height } );
	draw.closeButton( frame, ox + width - CLOSE_RIGHT, oy + CLOSE_TOP, "composite-item-close" );
	draw.authoredChrome( frame, { node: withHeight( tile, box.tileHeight ), ox, oy } );
	draw.authoredChrome( frame, { node: withHeight( border, box.frameHeight ), ox, oy } );
	const button = ( rect: UiRect, id: string, caption: string, disabled = false ) => {
		const node: AuthoredControl = {
			...border,
			type: "CIFButton",
			texture: nativeImage( BUTTON_IMAGE ),
			rect,
			client: [ 0, 0, 0, 0 ],
			text: "",
			color: frame.white,
			hAlign: 1,
			vAlign: 1
		};
		draw.authoredLabeledButton( frame, { node, ox, oy, id, caption, disabled } );
	};
	for ( const [i, row] of rows.entries() ) {
		const caption = compositeItemCaption( row.itemName ?? "", row.uses );
		button( box.buttons[i]!, "composite-item:" + row.itemRefObjId, caption, row.uses === 0 );
	}
	button( box.buttons[rows.length]!, "composite-item-cancel", frame.copy( "UIIT_CTL_CANCEL" ) );
	draw.endWindow( frame, mark, "composite-item" );
}
