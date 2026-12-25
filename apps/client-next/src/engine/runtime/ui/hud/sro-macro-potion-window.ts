/*
===========================================================================

sro-macro-potion-window.ts - the opt-in Auto-Potion gauges for both skins

The fixed shell has room for four gauge lines and a utility band. Vigor
shares one binding and check between its two independent gauge lines.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { potionRowOn, potionSlot } from "@/engine/foundation/gameplay/sro-macro";
import { portCopy } from "@/engine/foundation/ui/port-copy";
import { MACRO_ROW_VIGOR } from "@/engine/foundation/gameplay/sro-macro-potion";
import {
	DIM,
	GOLD,
	ITEM_SLOT,
	MACRO_PERCENT_DEFAULT,
	MACRO_POTION_ROWS,
	PET_UTIL_GAP,
	POTION_GAUGE_CAPTION,
	POTION_GAUGE_STEP_GAP,
	penOf,
	ROW,
	ROW_GAP,
	STEP_WIDTH,
	BUTTON_HEIGHT as MACRO_BUTTON_HEIGHT,
	type MacroWindowView
} from "./sro-macro-window";
import type { MacroSettings } from "@/engine/foundation/gameplay/sro-macro";
import type { MacroPotionRow } from "./sro-macro-hud";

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
	pen.tab(
		"page:character",
		portCopy( "UIIT_PORT_MACRO_V150_CHARACTER" ),
		x,
		top + INSET,
		pageWidth,
		false,
		character
	);
	pen.tab(
		"page:pet",
		portCopy( "UIIT_PORT_MACRO_V150_COMPANION" ),
		x + pageWidth + GAP,
		top + INSET,
		pageWidth,
		false,
		!character
	);
	const rows = MACRO_POTION_ROWS[potionPage];
	let y = start;
	for ( const row of rows ) {
		if ( !row.gauge ) continue;
		const slot = potionSlot( draft.potion, row.slot ), on = potionRowOn( draft.potion, row.slot );
		pen.itemSlot( `item:${row.slot}`, [ x, y, WELL, WELL ], slot.item, view.potionStock );
		pen.check( `check:${row.slot}`, portCopy( row.caption ), [ checkX, y, CAPTION, WELL ], on );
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
		pen.check(
			`check:${MACRO_ROW_VIGOR}`,
			portCopy( "UIIT_PORT_MACRO_V150_VIGOR_CHECK" ),
			[ checkX, center, CAPTION, WELL ],
			vigor.on
		);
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
		pen.check( `check:${row.slot}`, portCopy( row.caption ), label, potionRowOn( draft.potion, row.slot ) );
	} );
}

/*
================
potionGaugeRow

One HP / MP / Hunger row: item slot, check, percent with - and +.
================
*/
function potionGaugeRow(
	pen: Pen,
	view: MacroWindowView,
	draft: MacroSettings,
	row: MacroPotionRow,
	x: number,
	top: number,
	width: number
) {
	const slot = potionSlot( draft.potion, row.slot ), on = potionRowOn( draft.potion, row.slot );
	pen.itemSlot( `item:${row.slot}`, [ x + 12, top, ITEM_SLOT, ITEM_SLOT ], slot.item, view.potionStock );
	const checkX = x + 12 + ITEM_SLOT + 8;
	const labelTop = top + (ITEM_SLOT - ROW) / 2;
	pen.check(
		`check:${row.slot}`,
		portCopy( row.caption ),
		[ checkX, labelTop, POTION_GAUGE_CAPTION, ROW ],
		on
	);
	// Reserve a consistent right column for threshold adjustments.
	const stepX = x + width - 116;
	const barX = checkX + POTION_GAUGE_CAPTION;
	pen.threshold(
		barX,
		top + 13,
		stepX - barX - POTION_GAUGE_STEP_GAP,
		slot.a || MACRO_PERCENT_DEFAULT,
		row.caption === "UIIT_PORT_MACRO_POTION_MP",
		on
	);
	pen.button( `percent:${row.slot}:-1`, "-", stepX, labelTop, STEP_WIDTH, !on );
	pen.text(
		`${slot.a || MACRO_PERCENT_DEFAULT}%`,
		[ stepX + STEP_WIDTH, labelTop, 48, ROW ],
		on ? GOLD : DIM,
		1
	);
	pen.button( `percent:${row.slot}:1`, "+", stepX + STEP_WIDTH + 48, labelTop, STEP_WIDTH, !on );
}

/*
================
potionCheckRow

One full-width check-only row (Character Abnormal status / Moving speed).
================
*/
function potionCheckRow(
	pen: Pen,
	view: MacroWindowView,
	draft: MacroSettings,
	row: MacroPotionRow,
	x: number,
	top: number,
	width: number
) {
	const slot = potionSlot( draft.potion, row.slot ), on = potionRowOn( draft.potion, row.slot );
	pen.itemSlot( `item:${row.slot}`, [ x + 12, top, ITEM_SLOT, ITEM_SLOT ], slot.item, view.potionStock );
	const checkX = x + 12 + ITEM_SLOT + 8;
	const labelTop = top + (ITEM_SLOT - ROW) / 2;
	pen.check(
		`check:${row.slot}`,
		portCopy( row.caption ),
		[ checkX, labelTop, x + width - 12 - checkX, ROW ],
		on
	);
}

/*
================
potionUtilityCell

One cell of the Pet Cure / Resurrect / Summon Trigger band: left-aligned
slot, then check + caption under it so the long labels are not clipped
beside a narrow column.
================
*/
function potionUtilityCell(
	pen: Pen,
	view: MacroWindowView,
	draft: MacroSettings,
	row: MacroPotionRow,
	x: number,
	top: number,
	width: number
) {
	const slot = potionSlot( draft.potion, row.slot ), on = potionRowOn( draft.potion, row.slot );
	pen.itemSlot( `item:${row.slot}`, [ x, top, ITEM_SLOT, ITEM_SLOT ], slot.item, view.potionStock );
	pen.check( `check:${row.slot}`, portCopy( row.caption ), [ x, top + ITEM_SLOT + 4, width, ROW ], on );
}

/*
================
potionTab

CNIFMacroAutoPotionWnd: Character and Pet pages. Character stacks its
rows; Pet puts Cure / Resurrect / Summon Trigger in one row of three
(official Auto-Potion Pet page). Each control is an item slot
(CNIFMacroAutoPotionSlot: drop a bag item on it, click to clear), a
check box and, on a gauge row, its percent with - and +.
================
*/
export function potionTab( pen: Pen, view: MacroWindowView, draft: MacroSettings, body: UiRect ) {
	if ( view.hud.vigor ) return drawPotionSliders( pen, view, body );
	const [x, y, width] = body;
	const page = view.hud.potionPage;
	const pitch = Math.max( ROW, ITEM_SLOT ) + ROW_GAP;
	const rowsTop = y + 8 + MACRO_BUTTON_HEIGHT + 12;
	const half = Math.floor( (width - 20) / 2 );
	pen.tab(
		"page:character",
		portCopy( "UIIT_PORT_MACRO_V150_CHARACTER" ),
		x + 8,
		y + 8,
		half,
		false,
		page === "character"
	);
	pen.tab(
		"page:pet",
		portCopy( "UIIT_PORT_MACRO_V150_COMPANION" ),
		x + 12 + half,
		y + 8,
		half,
		false,
		page === "pet"
	);
	if ( page === "pet" ) {
		const gauges = MACRO_POTION_ROWS.pet.filter( row => row.gauge );
		const utilities = MACRO_POTION_ROWS.pet.filter( row => !row.gauge );
		gauges.forEach( ( row, i ) => potionGaugeRow( pen, view, draft, row, x, rowsTop + i * pitch, width ) );
		const utilTop = rowsTop + gauges.length * pitch + PET_UTIL_GAP;
		const colW = Math.floor( (width - 24) / utilities.length );
		utilities.forEach( ( row, i ) => {
			potionUtilityCell( pen, view, draft, row, x + 12 + i * colW, utilTop, colW - 4 );
		} );
		return;
	}
	MACRO_POTION_ROWS.character.forEach( ( row, i ) => {
		const top = rowsTop + i * pitch;
		if ( row.gauge ) potionGaugeRow( pen, view, draft, row, x, top, width );
		else potionCheckRow( pen, view, draft, row, x, top, width );
	} );
}
