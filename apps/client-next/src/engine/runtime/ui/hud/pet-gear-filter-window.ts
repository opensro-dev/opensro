/*
===========================================================================

pet-gear-filter-window.ts - modal dialog for attack-pet gear pickup filters

Port-only, not native (SRO_ATTACK_PET_EXPANSION). Opened from the
Experimental Options -> Pets -> Pickup pet section when the shard runs the
attack-pet expansion. Uses native checkboxes, radio buttons, color-coded
degree chips, one-click presets and a live summary bar so basic (D1-D10,
slots, seals) and advanced (blue rarity, affix categories, match mode,
sealed safety bypass) rules are immediately clear.

===========================================================================
*/
import { tiledWindow, type WindowBoxSpec } from "@/engine/foundation/ui/window-box";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { CloseControlId, TickBox, UiFrame } from "../frame/frame-contract";
import {
	applyPetGearFilterAction,
	petGearFilterSummary,
	type PetGearFilter
} from "@/engine/foundation/gameplay/pet-gear-filter";
export { applyPetGearFilterAction as handlePetGearFilterAction };

const WINDOW_WIDTH = 560;
const WINDOW_HEIGHT = 486;

const SCRIM = [ 0, 0, 0, 0.58 ] as const;
const CARD_BG = [ 0.07, 0.08, 0.1, 0.92 ] as const;
const CARD_BORDER = [ 0.22, 0.26, 0.3, 0.85 ] as const;
const HEADER_BG = [ 0.1, 0.12, 0.15, 0.96 ] as const;
const JADE = [ 0.49, 0.85, 0.72, 1 ] as const;
const JADE_BG = [ 0.14, 0.34, 0.28, 0.95 ] as const;
const JADE_HOVER = [ 0.18, 0.42, 0.35, 0.95 ] as const;
const CHIP_OFF_BG = [ 0.12, 0.13, 0.16, 0.9 ] as const;
const CHIP_OFF_HOVER = [ 0.18, 0.2, 0.24, 0.95 ] as const;
const WHITE = [ 1, 1, 1, 1 ] as const;
const MAGIC_BLUE = [ 114 / 255, 191 / 255, 1, 1 ] as const;
const RARE_GOLD = [ 1, 215 / 255, 80 / 255, 1 ] as const;
const MUTED = [ 0.68, 0.71, 0.76, 1 ] as const;
const DIM = [ 0.48, 0.5, 0.54, 1 ] as const;
const ROW_HOVER = [ 1, 1, 1, 0.08 ] as const;
const INACTIVE_TINT = [ 1, 1, 1, 0.45 ] as const;
// The boxes and captions keep this far off their hover band's sides.
const TICK_INSET = 2;

const SLOT_ITEMS = [
	{ index: 0, label: "UIIT_PORT_PET_FILTER_COLLAR" },
	{ index: 1, label: "UIIT_PORT_PET_FILTER_HARNESS" },
	{ index: 2, label: "UIIT_PORT_PET_FILTER_CHARM" }
] as const;

const SEAL_ITEMS = [
	{ index: 0, label: "UIIT_PORT_PET_FILTER_NORMAL", color: WHITE },
	{ index: 1, label: "UIIT_PORT_PET_FILTER_SEAL_OF_STAR", color: RARE_GOLD },
	{ index: 2, label: "UIIT_PORT_PET_FILTER_SEAL_OF_MOON", color: RARE_GOLD },
	{ index: 3, label: "UIIT_PORT_PET_FILTER_SEAL_OF_SUN", color: RARE_GOLD }
] as const;

const RARITY_ITEMS = [
	{ index: 0, label: "UIIT_PORT_PET_FILTER_NO_BLUES", color: WHITE },
	{ index: 1, label: "UIIT_PORT_PET_FILTER_MAGIC", color: MAGIC_BLUE },
	{ index: 2, label: "UIIT_PORT_PET_FILTER_RARE", color: RARE_GOLD },
	{ index: 3, label: "UIIT_PORT_PET_FILTER_HIGH_RARE", color: RARE_GOLD }
] as const;

const CATEGORY_ITEMS = [
	{ index: 0, label: "UIIT_PORT_PET_FILTER_OFFENSE", hint: "UIIT_PORT_PET_FILTER_OFFENSE_HINT" },
	{ index: 1, label: "UIIT_PORT_PET_FILTER_DEFENSE", hint: "UIIT_PORT_PET_FILTER_DEFENSE_HINT" },
	{ index: 2, label: "UIIT_PORT_PET_FILTER_SPEED", hint: "UIIT_PORT_PET_FILTER_SPEED_HINT" },
	{ index: 3, label: "UIIT_PORT_PET_FILTER_UTILITY", hint: "UIIT_PORT_PET_FILTER_UTILITY_HINT" },
	{ index: 4, label: "UIIT_PORT_PET_FILTER_PROC", hint: "UIIT_PORT_PET_FILTER_PROC_HINT" },
	{ index: 5, label: "UIIT_PORT_PET_FILTER_SKILLS", hint: "UIIT_PORT_PET_FILTER_SKILLS_HINT" }
] as const;

/*
================
PetGearFilterPaint
================
*/
export interface PetGearFilterPaint {
	readonly beginWindow: ( frame: UiFrame ) => readonly [number, number, number, number];
	readonly endWindow: ( frame: UiFrame, mark: readonly [number, number, number, number], owner?: string ) => void;
	readonly windowBox: (
		frame: UiFrame,
		spec: WindowBoxSpec
	) => void;
	readonly closeButton: ( frame: UiFrame, x: number, y: number, id: CloseControlId ) => void;
	readonly rect: ( frame: UiFrame, spec: { r: UiRect; color: UiQuad["color"]; } ) => void;
	readonly tickBox: ( frame: UiFrame, line: TickBox ) => void;
	readonly button: (
		frame: UiFrame,
		spec: {
			id: string;
			value: string;
			x: number;
			y: number;
			width: number;
			disabled?: boolean;
			selected?: boolean;
		}
	) => void;
}

/*
================
drawPetGearFilterWindow
================
*/
export function drawPetGearFilterWindow(
	frame: UiFrame,
	paint: PetGearFilterPaint,
	view: { readonly hover: string | null; readonly filter: PetGearFilter | null; },
	copy: ( key: string ) => string
): UiControl[] {
	const { hover, filter } = view;
	if ( !filter ) return frame.controls;
	// Flexible windows keep the parent's control indices until publication.
	if ( !frame.gameWindows ) frame.controls = [];
	const mark = paint.beginWindow( frame );
	const px = Math.round( (frame.w - WINDOW_WIDTH) / 2 );
	const py = Math.round( (frame.h - WINDOW_HEIGHT) / 2 );
	const rect = ( r: UiRect, color: UiQuad["color"] ) => paint.rect( frame, { r, color } );
	const button = (
		id: string,
		value: string,
		x: number,
		y: number,
		width: number,
		disabled = false,
		selected = false
	) => paint.button( frame, { id, value, x, y, width, disabled, selected } );
	const label = (
		value: string,
		r: UiRect,
		color: UiQuad["color"],
		options?: { readonly hAlign?: number; readonly vAlign?: number; }
	) => {
		frame.quads.push( ...frame.text.quads( value, r, frame.full, color, options ) );
	};

	if ( !frame.gameWindows ) rect( frame.full, SCRIM );
	paint.windowBox( frame, tiledWindow( copy( "UIIT_PORT_PET_FILTER_TITLE" ), px, py, WINDOW_WIDTH, WINDOW_HEIGHT ) );
	paint.closeButton( frame, px + WINDOW_WIDTH - 26, py + 10, "pet-gear-filter-close" );

	const left = px + 20;
	const innerW = WINDOW_WIDTH - 40;

	const card = ( y: number, h: number, title: string ) => {
		rect( [ left, y, innerW, h ], CARD_BG );
		rect( [ left, y, innerW, 22 ], HEADER_BG );
		rect( [ left, y, 3, 22 ], JADE );
		rect( [ left, y + h - 1, innerW, 1 ], CARD_BORDER );
		label( title, [ left + 10, y, innerW - 14, 22 ], JADE, { vAlign: 1 } );
	};

	const checkItem = (
		id: string,
		x: number,
		y: number,
		w: number,
		checked: boolean,
		text: string,
		color: readonly [number, number, number, number] = WHITE,
		hint?: string
	) => {
		const h = 22;
		if ( hover === id ) rect( [ x, y, w, h ], ROW_HOVER );
		paint.tickBox( frame, {
			id,
			caption: text,
			r: [ x, y, w, h ],
			selected: checked,
			inset: TICK_INSET,
			whole: true,
			color: checked ? color : DIM
		} );
		if ( hint ) {
			label( hint, [ x + 78, y, w - 80, h ], checked ? MUTED : DIM, { vAlign: 1 } );
		}
	};

	const radioItem = (
		id: string,
		x: number,
		y: number,
		w: number,
		selected: boolean,
		text: string,
		active: boolean
	) => {
		const h = 20;
		if ( active && hover === id ) rect( [ x, y, w, h ], ROW_HOVER );
		paint.tickBox( frame, {
			id,
			caption: text,
			r: [ x, y, w, h ],
			selected,
			kind: "radio",
			inset: TICK_INSET,
			whole: true,
			color: active ? (selected ? WHITE : MUTED) : DIM,
			tint: active ? WHITE : INACTIVE_TINT
		} );
	};

	// Quick Presets bar
	let y = py + 38;
	label( copy( "UIIT_PORT_PET_FILTER_PRESETS" ), [ left, y + 3, 94, 18 ], MUTED );
	button( "pet-gear-filter-preset:all", copy( "UIIT_PORT_PET_FILTER_PRESET_ALL" ), left + 96, y, 76, false, false );
	button(
		"pet-gear-filter-preset:high",
		copy( "UIIT_PORT_PET_FILTER_PRESET_HIGH" ),
		left + 178,
		y,
		76,
		false,
		false
	);
	button(
		"pet-gear-filter-preset:rare",
		copy( "UIIT_PORT_PET_FILTER_PRESET_RARE" ),
		left + 260,
		y,
		96,
		false,
		false
	);
	button(
		"pet-gear-filter-preset:sealed",
		copy( "UIIT_PORT_PET_FILTER_PRESET_SEALED" ),
		left + 362,
		y,
		96,
		false,
		false
	);

	// Card 1: Basic Filters (Degrees, Slots, Seals)
	y += 30;
	card( y, 128, copy( "UIIT_PORT_PET_FILTER_BASIC" ) );
	const bodyX = left + 12;

	// Degrees D1-D10 color-coded chips
	let rowY = y + 30;
	label( copy( "UIIT_PORT_PET_FILTER_DEGREES" ), [ bodyX, rowY + 3, 58, 18 ], MUTED );
	const chipW = 32, chipGap = 3, chipStart = bodyX + 60;
	for ( let d = 1; d <= 10; d++ ) {
		const id = "pet-gear-filter-deg:" + d;
		const active = (filter.degrees & (1 << (d - 1))) !== 0;
		const cx = chipStart + (d - 1) * (chipW + chipGap);
		const hovered = hover === id;
		rect(
			[ cx, rowY, chipW, 22 ],
			active ? (hovered ? JADE_HOVER : JADE_BG) : (hovered ? CHIP_OFF_HOVER : CHIP_OFF_BG)
		);
		if ( active ) rect( [ cx, rowY + 20, chipW, 2 ], JADE );
		label( "D" + d, [ cx, rowY, chipW, 22 ], active ? WHITE : DIM, { hAlign: 1, vAlign: 1 } );
		frame.controls.push( {
			id,
			label: tooltipFormat( copy( "UIIT_PORT_PET_FILTER_DEGREE_N" ), d ),
			kind: "button",
			rect: [ cx, rowY, chipW, 22 ],
			selected: active
		} );
	}
	button(
		"pet-gear-filter-deg-all",
		copy( "UIIT_CTL_PARTYMATCH_PSEARCH_OBJECTALL" ),
		chipStart + 354,
		rowY,
		36,
		false,
		false
	);
	button( "pet-gear-filter-deg-none", copy( "UIIT_PORT_PET_FILTER_NONE" ), chipStart + 394, rowY, 44, false, false );

	// Slots checkboxes
	rowY += 32;
	label( copy( "UIIT_PORT_PET_FILTER_SLOTS" ), [ bodyX, rowY + 3, 58, 18 ], MUTED );
	for ( const item of SLOT_ITEMS ) {
		checkItem(
			"pet-gear-filter-slot:" + item.index,
			bodyX + 60 + item.index * 110,
			rowY,
			104,
			(filter.slots & (1 << item.index)) !== 0,
			copy( item.label )
		);
	}

	// Seals checkboxes
	rowY += 28;
	label( copy( "UIIT_PORT_PET_FILTER_SEALS" ), [ bodyX, rowY + 3, 58, 18 ], MUTED );
	for ( const item of SEAL_ITEMS ) {
		checkItem(
			"pet-gear-filter-seal:" + item.index,
			bodyX + 60 + item.index * 110,
			rowY,
			106,
			(filter.seals & (1 << item.index)) !== 0,
			copy( item.label ),
			item.color
		);
	}

	// Card 2: Advanced - Blues Filter
	y += 136;
	card( y, 198, copy( "UIIT_PORT_PET_FILTER_ADVANCED" ) );

	// Blue rarity checkboxes
	rowY = y + 30;
	label( copy( "UIIT_PORT_PET_FILTER_BLUE_COUNT" ), [ bodyX, rowY + 3, 72, 18 ], MUTED );
	for ( const item of RARITY_ITEMS ) {
		checkItem(
			"pet-gear-filter-rarity:" + item.index,
			bodyX + 74 + item.index * 106,
			rowY,
			104,
			(filter.rarities & (1 << item.index)) !== 0,
			copy( item.label ),
			item.color
		);
	}

	// Blue categories header + Any/All radios + Clear
	rowY += 32;
	const hasCategories = filter.affixCategories !== 0;
	label(
		copy( hasCategories ? "UIIT_PORT_PET_FILTER_REQUIRE_STATS" : "UIIT_PORT_PET_FILTER_BLUE_STATS" ),
		[ bodyX, rowY + 2, 232, 18 ],
		MUTED
	);
	radioItem(
		"pet-gear-filter-match:any",
		bodyX + 236,
		rowY,
		86,
		filter.affixMatchMode === "any",
		copy( "UIIT_PORT_PET_FILTER_MATCH_ANY" ),
		hasCategories
	);
	radioItem(
		"pet-gear-filter-match:all",
		bodyX + 324,
		rowY,
		84,
		filter.affixMatchMode === "all",
		copy( "UIIT_PORT_PET_FILTER_MATCH_ALL" ),
		hasCategories
	);
	button(
		"pet-gear-filter-cat-clear",
		copy( "UIIT_PORT_PET_FILTER_CLEAR" ),
		bodyX + 444,
		rowY - 1,
		52,
		!hasCategories,
		false
	);

	// Blue categories 2x3 grid with stat hints
	rowY += 28;
	const colW = 164;
	for ( let i = 0; i < CATEGORY_ITEMS.length; i++ ) {
		const item = CATEGORY_ITEMS[i]!;
		const col = i % 3;
		const row = Math.floor( i / 3 );
		checkItem(
			"pet-gear-filter-cat:" + item.index,
			bodyX + col * colW,
			rowY + row * 26,
			colW - 4,
			(filter.affixCategories & (1 << item.index)) !== 0,
			copy( item.label ),
			MAGIC_BLUE,
			copy( item.hint )
		);
	}

	// Sealed safety override checkbox
	rowY += 62;
	rect( [ bodyX, rowY - 4, innerW - 24, 1 ], CARD_BORDER );
	checkItem(
		"pet-gear-filter-always-sealed",
		bodyX,
		rowY + 2,
		innerW - 24,
		filter.alwaysPickSealed,
		copy( "UIIT_PORT_PET_FILTER_ALWAYS_SEALED" ),
		RARE_GOLD
	);

	// Live preview summary bar
	const summaryY = y + 206;
	rect( [ left, summaryY, innerW, 26 ], CARD_BG );
	rect( [ left, summaryY, 3, 26 ], JADE );
	label(
		tooltipFormat( copy( "UIIT_PORT_PET_FILTER_ACTIVE" ), petGearFilterSummary( filter ) ),
		[ left + 10, summaryY, innerW - 16, 26 ],
		WHITE,
		{ vAlign: 1 }
	);

	// Footer
	const footerY = py + WINDOW_HEIGHT - 36;
	button( "pet-gear-filter-reset", copy( "UIIT_PORT_PET_FILTER_RESET" ), left, footerY, 78, false, false );
	button(
		"pet-gear-filter-done",
		copy( "UIIT_PORT_PET_FILTER_DONE" ),
		px + WINDOW_WIDTH - 178,
		footerY,
		76,
		false,
		false
	);
	button(
		"pet-gear-filter-cancel",
		copy( "UIIT_CTL_CANCEL" ),
		px + WINDOW_WIDTH - 96,
		footerY,
		76,
		false,
		false
	);
	paint.endWindow( frame, mark, "pet-gear-filter" );
	return frame.controls;
}
