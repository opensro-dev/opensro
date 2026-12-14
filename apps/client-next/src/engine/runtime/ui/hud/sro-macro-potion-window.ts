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
import { MACRO_PERCENT_DEFAULT, MACRO_POTION_ROWS, penOf, type MacroWindowView } from "./sro-macro-window";

// Native button hit rectangles are 24px high, independent of their width.
const WELL = 32, BUTTON = 26, BUTTON_HEIGHT = 24, INSET = 8, GAP = 6;
const CAPTION = 88, GAUGE_X = 160, FIGURE = 46, MAX_PITCH = 44;
const CHARACTER_GAUGES = 4, PET_GAUGES = 2;
type Pen = ReturnType<typeof penOf>;

/*
================
gauge
================
*/
export function gauge(
	pen: Pen,
	rect: UiRect,
	key: number | string,
	percent: number,
	on: boolean,
	step = ( delta: number, x: number, y: number, width: number ) =>
		pen.button( `percent:${key}:${delta}`, delta < 0 ? "-" : "+", x, y, width, !on )
) {
	const [x, top, width, height] = rect;
	const y = top + (height - BUTTON_HEIGHT) / 2;
	const right = x + width - BUTTON;
	step( -1, x, y, BUTTON );
	pen.potionRange( key, [ x + BUTTON + GAP, y, width - BUTTON * 2 - FIGURE - GAP * 2, BUTTON_HEIGHT ], percent, on );
	pen.text( `${percent}%`, [ right - FIGURE, y, FIGURE, BUTTON_HEIGHT ], undefined, 1 );
	step( 1, right, y, BUTTON );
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
	const start = top + INSET + BUTTON_HEIGHT + 4;
	// Reserve the whole utility band. An even pitch puts the shared Vigor
	// well exactly halfway between the two track centers on the pixel grid.
	const utilityHeight = character ? WELL : WELL + BUTTON_HEIGHT;
	const available = top + height - start - utilityHeight;
	const pitch = Math.min( MAX_PITCH, 2 * Math.floor( available / (character ? CHARACTER_GAUGES : PET_GAUGES) / 2 ) );
	const pageWidth = Math.floor( (width - INSET * 2 - GAP) / 2 );
	pen.tab( "page:character", "Character", x, top + INSET, pageWidth, false, character );
	pen.tab( "page:pet", "Companion", x + pageWidth + GAP, top + INSET, pageWidth, false, !character );
	const rows = MACRO_POTION_ROWS[potionPage];
	let y = start;
	for ( const row of rows ) {
		if ( !row.gauge ) continue;
		const slot = potionSlot( draft.potion, row.slot ), on = potionRowOn( draft.potion, row.slot );
		pen.itemSlot( `item:${row.slot}`, [ x, y, WELL, WELL ], slot.item, view.potionStock );
		pen.check( `check:${row.slot}`, row.caption, [ checkX, y, CAPTION, WELL ], on );
		gauge(
			pen,
			[ gaugeX, y, gaugeWidth, WELL ],
			row.slot,
			slot.a || MACRO_PERCENT_DEFAULT,
			on
		);
		y += pitch;
	}
	if ( character ) {
		const center = y + pitch / 2;
		pen.itemSlot( `item:${MACRO_ROW_VIGOR}`, [ x, center, WELL, WELL ], vigor.item, view.potionStock );
		pen.check( `check:${MACRO_ROW_VIGOR}`, "Vigor", [ checkX, center, CAPTION, WELL ], vigor.on );
		for ( const stat of [ "hp", "mp" ] as const ) {
			pen.text( stat.toUpperCase(), [ gaugeX - BUTTON + GAP, y, BUTTON - GAP, WELL ] );
			gauge(
				pen,
				[ gaugeX, y, gaugeWidth, WELL ],
				stat,
				vigor[stat],
				vigor.on
			);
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
			[ cell + WELL + GAP, y, column - WELL - GAP * 2, WELL ] :
			[ cell, y + WELL, column, BUTTON_HEIGHT ];
		pen.check( `check:${row.slot}`, row.caption, label, potionRowOn( draft.potion, row.slot ) );
	} );
}
