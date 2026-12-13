/*
===========================================================================

sro-macro-potion-window.ts - the opt-in Auto-Potion gauges for both skins

The fixed shell has room for four gauge lines and a utility band. Vigor
shares one binding and check between its two independent gauge lines.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { potionRowOn, potionSlot } from "@/engine/foundation/gameplay/sro-macro";
import { MACRO_ROW_VIGOR } from "@/engine/foundation/gameplay/sro-macro-potion";
import { MACRO_PERCENT_DEFAULT, MACRO_POTION_ROWS } from "./sro-macro-hud";
import type { MacroWindowView, penOf } from "./sro-macro-window";

// Fit the 32px item wells and 25px buttons inside the potion page.
const WELL = 32, BUTTON = 26, INSET = 8, GAP = 6, TAB_WIDTH = 110;
const CAPTION = 88, GAUGE_X = 160, FIGURE = 46, MAX_PITCH = 44;
const CHARACTER_LINES = 5, PET_LINES = 4;
type Pen = ReturnType<typeof penOf>;

/*
================
gauge
================
*/
function gauge( pen: Pen, rect: UiRect, key: number | string, percent: number, on: boolean ) {
	const [x, y, width] = rect;
	const right = x + width - BUTTON;
	pen.button( `percent:${key}:-1`, "-", x, y, BUTTON, !on );
	pen.potionRange( key, [ x + BUTTON + GAP, y, width - BUTTON * 2 - FIGURE - GAP * 2, BUTTON ], percent, on );
	pen.text( `${percent}%`, [ right - FIGURE, y, FIGURE, BUTTON ], undefined, 1 );
	pen.button( `percent:${key}:1`, "+", right, y, BUTTON, !on );
}

/*
================
drawPotionSliders
================
*/
export function drawPotionSliders( pen: Pen, view: MacroWindowView, body: UiRect ) {
	const { draft, vigor, potionPage } = view.hud;
	if ( !draft || !vigor ) return;
	const character = potionPage === "character";
	const [left, top, width, height] = body;
	const x = left + INSET, checkX = x + WELL + GAP;
	const gaugeX = left + GAUGE_X, gaugeWidth = width - GAUGE_X - INSET;
	const start = top + INSET + BUTTON + GAP;
	const pitch = Math.min(
		MAX_PITCH,
		Math.floor( (top + height - start) / (character ? CHARACTER_LINES : PET_LINES) )
	);
	pen.button( "page:character", "Character", x, top + INSET, TAB_WIDTH, false, character );
	pen.button( "page:pet", "Pet", x + TAB_WIDTH + GAP, top + INSET, TAB_WIDTH, false, !character );
	const rows = MACRO_POTION_ROWS[potionPage];
	let y = start;
	for ( const row of rows ) {
		if ( !row.gauge ) continue;
		const slot = potionSlot( draft.potion, row.slot ), on = potionRowOn( draft.potion, row.slot );
		pen.itemSlot( `item:${row.slot}`, [ x, y, WELL, WELL ], slot.item, view.potionStock );
		pen.check( `check:${row.slot}`, row.caption, [ checkX, y, CAPTION, WELL ], on );
		gauge(
			pen,
			[ gaugeX, y + (WELL - BUTTON) / 2, gaugeWidth, BUTTON ],
			row.slot,
			slot.a || MACRO_PERCENT_DEFAULT,
			on
		);
		y += pitch;
	}
	if ( character ) {
		const center = y + Math.floor( pitch / 2 );
		pen.itemSlot( `item:${MACRO_ROW_VIGOR}`, [ x, center, WELL, WELL ], vigor.item, view.potionStock );
		pen.check( `check:${MACRO_ROW_VIGOR}`, "Vigor", [ checkX, center, CAPTION, WELL ], vigor.on );
		for ( const stat of [ "hp", "mp" ] as const ) {
			pen.text( stat.toUpperCase(), [ gaugeX - BUTTON, y, BUTTON, WELL ] );
			gauge( pen, [ gaugeX, y + (WELL - BUTTON) / 2, gaugeWidth, BUTTON ], stat, vigor[stat], vigor.on );
			y += pitch;
		}
	}
	const utility = rows.filter( row => !row.gauge );
	const column = Math.floor( (width - INSET * 2) / utility.length );
	utility.forEach( ( row, index ) => {
		const cell = x + column * index;
		const slot = potionSlot( draft.potion, row.slot );
		pen.itemSlot( `item:${row.slot}`, [ cell, y, WELL, WELL ], slot.item, view.potionStock );
		const label: UiRect = character ?
			[ cell + WELL + GAP, y, column - WELL - GAP, WELL ] :
			[ cell, y + WELL, column, BUTTON ];
		pen.check( `check:${row.slot}`, row.caption, label, potionRowOn( draft.potion, row.slot ) );
	} );
}
