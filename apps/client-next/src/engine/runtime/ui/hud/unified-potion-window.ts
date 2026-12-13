/*
===========================================================================

unified-potion-window.ts - the shared recovery draft in the T window

Both skins use the same frame primitives. The panel owns its placement
and close action; macro item bindings and thresholds retain their ids.

===========================================================================
*/
import type { UiQuad } from "@/engine/contracts/ui";
import { MACRO_ROW_PET_HP, potionRowOn, potionSlot } from "@/engine/foundation/gameplay/sro-macro";
import { MACRO_ROW_VIGOR } from "@/engine/foundation/gameplay/sro-macro-potion";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { gauge } from "./sro-macro-potion-window";
import {
	MACRO_PERCENT_DEFAULT,
	MACRO_POTION_ROWS,
	type MacroPaint,
	type MacroWindowView,
	penOf
} from "./sro-macro-window";

const WIDTH = 412, HEIGHT = 670, WELL = 32;
const GOLD: UiQuad["color"] = [ .98, .82, .39, 1 ];
const RULE: UiQuad["color"] = [ .72, .58, .28, .55 ];

export interface UnifiedPotionView extends MacroWindowView {
	readonly enabled: boolean;
	readonly transportEnabled: boolean;
	readonly transportPercent: number;
}

/*
================
drawUnifiedPotion
================
*/
export function drawUnifiedPotion( frame: UiAuthoredFrame, view: UnifiedPotionView, paint: MacroPaint ) {
	const { draft, vigor, potionPage } = view.hud;
	if ( !draft ) return;
	const mark = paint.beginWindow( frame );
	const [left, top] = paint.windowOrigin( frame, {
		name: "Auto Potion",
		id: "window-drag:Auto Potion",
		initial: [ Math.max( 0, (frame.w - WIDTH) / 2 ), Math.max( 0, (frame.h - HEIGHT) / 2 ), WIDTH, HEIGHT ]
	} );
	const x = Math.round( left ), y = Math.round( top );
	paint.windowBox( frame, { title: "Auto potion recovery", x, y, width: WIDTH, height: HEIGHT } );
	paint.closeButton( frame, x + WIDTH - 25, y + 10, panelCloseId( "Auto Potion" ) );
	const pen = penOf( frame, paint ), character = potionPage === "character";
	pen.button( "page:character", "Character", x + 24, y + 40, 178, false, character );
	pen.button( "page:pet", "Companion", x + 210, y + 40, 178, false, !character );
	paint.rect( frame, { r: [ x + 20, y + 72, WIDTH - 40, 540 ], color: [ .02, .03, .025, .86 ] } );
	const start = x + 32, itemX = x + WIDTH - 32 - WELL;
	pen.checkControl( "recovery-enable", "Enable auto potion recovery", [ start, y + 78, 340, 26 ], view.enabled );
	pen.text( "Drop an item from your inventory into its slot.", [ start, y + 104, 348, 20 ] );
	pen.text( "Item", [ itemX - 6, y + 124, WELL + 12, 20 ], GOLD, 1 );
	const rule = ( at: number ) => paint.rect( frame, { r: [ x + 24, at, WIDTH - 48, 1 ], color: RULE } );
	const rows = MACRO_POTION_ROWS[potionPage];
	let rowY = y + 148;
	for ( const row of rows ) {
		if ( !row.gauge ) continue;
		rule( rowY );
		const slot = potionSlot( draft.potion, row.slot ), on = potionRowOn( draft.potion, row.slot );
		const caption = row.slot === MACRO_ROW_PET_HP ? "Attack pet HP" : row.caption;
		pen.check( `check:${row.slot}`, caption, [ start, rowY + 9, 280, 24 ], on );
		pen.itemSlot( `item:${row.slot}`, [ itemX, rowY + 29, WELL, WELL ], slot.item, view.potionStock );
		gauge( pen, [ start, rowY + 41, 296, 32 ], row.slot, slot.a || MACRO_PERCENT_DEFAULT, on );
		rowY += 90;
	}
	if ( character && vigor ) {
		rule( rowY );
		pen.check( `check:${MACRO_ROW_VIGOR}`, "Vigor", [ start, rowY + 8, 280, 24 ], vigor.on );
		pen.itemSlot( `item:${MACRO_ROW_VIGOR}`, [ itemX, rowY + 56, WELL, WELL ], vigor.item, view.potionStock );
		for ( const stat of [ "hp", "mp" ] as const ) {
			const at = rowY + (stat === "hp" ? 38 : 80);
			pen.text( stat.toUpperCase(), [ start, at, 30, 32 ], GOLD );
			gauge( pen, [ start + 32, at, 264, 32 ], stat, vigor[stat], vigor.on );
		}
		rowY += 128;
	} else if ( !character ) {
		rule( rowY );
		// Transport shares the pet item but keeps its own threshold.
		const on = view.transportEnabled, percent = Math.max( 1, Math.min( 100, view.transportPercent ) );
		pen.checkControl( "companion-potion-enable:transport", "Transport HP", [ start, rowY + 9, 280, 24 ], on );
		gauge( pen, [ start, rowY + 41, 296, 32 ], "transport", percent, on, ( delta, x, y, width ) => {
			paint.button( frame, {
				id: `companion-potion-step:transport:${delta}`,
				value: delta < 0 ? "-" : "+",
				x,
				y,
				width,
				disabled: !on || (delta < 0 ? percent <= 1 : percent >= 100)
			} );
		} );
		rowY += 90;
	}
	const pitch = character ? 76 : 64;
	for ( const row of rows ) {
		if ( row.gauge ) continue;
		rule( rowY );
		const at = rowY + (pitch - WELL) / 2;
		pen.check( `check:${row.slot}`, row.caption, [ start, at, 296, WELL ], potionRowOn( draft.potion, row.slot ) );
		pen.itemSlot(
			`item:${row.slot}`,
			[ itemX, at, WELL, WELL ],
			potionSlot( draft.potion, row.slot ).item,
			view.potionStock
		);
		rowY += pitch;
	}
	rule( y + 612 );
	pen.button( "save", "Confirm", x + 88, y + 624, 112 );
	pen.button( "cancel", "Cancel", x + 212, y + 624, 112 );
	paint.endWindow( frame, mark, "Auto Potion" );
}
