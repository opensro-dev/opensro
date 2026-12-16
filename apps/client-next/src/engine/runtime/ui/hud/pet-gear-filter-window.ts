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
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { CloseControlId } from "../frame/frame-contract";
import {
	defaultPetGearFilter,
	PET_GEAR_DEGREE_ALL,
	PET_GEAR_RARITY_HIGH_RARE,
	PET_GEAR_RARITY_RARE,
	PET_GEAR_SEAL_MOON,
	PET_GEAR_SEAL_STAR,
	PET_GEAR_SEAL_SUN,
	petGearFilterSummary,
	type PetGearFilter
} from "@/engine/foundation/gameplay/pet-gear-filter";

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

const SLOT_ITEMS = [
	{ index: 0, label: "Collar" },
	{ index: 1, label: "Harness" },
	{ index: 2, label: "Charm" }
] as const;

const SEAL_ITEMS = [
	{ index: 0, label: "Normal", color: WHITE },
	{ index: 1, label: "Seal of Star", color: RARE_GOLD },
	{ index: 2, label: "Seal of Moon", color: RARE_GOLD },
	{ index: 3, label: "Seal of Sun", color: RARE_GOLD }
] as const;

const RARITY_ITEMS = [
	{ index: 0, label: "No Blues (0)", color: WHITE },
	{ index: 1, label: "Magic (1-2)", color: MAGIC_BLUE },
	{ index: 2, label: "Rare (3-4)", color: RARE_GOLD },
	{ index: 3, label: "High Rare (5-6)", color: RARE_GOLD }
] as const;

const CATEGORY_ITEMS = [
	{ index: 0, label: "Offense", hint: "Dmg, Crit" },
	{ index: 1, label: "Defense", hint: "Def, HP" },
	{ index: 2, label: "Speed", hint: "Atk Spd, CD" },
	{ index: 3, label: "Utility", hint: "Drop, Find" },
	{ index: 4, label: "Proc", hint: "Fire, Chain" },
	{ index: 5, label: "Skills", hint: "+Skill Lv" }
] as const;

/*
================
PetGearFilterPaint
================
*/
export interface PetGearFilterPaint {
	readonly width: number;
	readonly height: number;
	readonly full: UiRect;
	readonly hover: string | null;
	readonly quads: UiQuad[];
	readonly controls: UiControl[];
	readonly windowBox: ( title: string, x: number, y: number, w: number, h: number ) => void;
	readonly closeButton: ( x: number, y: number, id: CloseControlId ) => void;
	readonly rect: ( r: UiRect, color: readonly [number, number, number, number] ) => void;
	readonly checkbox: ( r: UiRect, checked: boolean, alpha?: number ) => void;
	readonly radio: ( r: UiRect, selected: boolean, alpha?: number ) => void;
	readonly button: (
		id: string,
		label: string,
		x: number,
		y: number,
		width: number,
		disabled?: boolean,
		selected?: boolean
	) => void;
	readonly label: (
		value: string,
		r: UiRect,
		color: readonly [number, number, number, number],
		options?: { readonly hAlign?: number; readonly vAlign?: number; }
	) => void;
}

/*
================
handlePetGearFilterAction

Applies a single control click inside the Pet Gear Filter modal to a draft
PetGearFilter, returning the updated filter or null if the id is not a filter
mutation control.
================
*/
export function handlePetGearFilterAction( id: string, current: PetGearFilter ): PetGearFilter | null {
	if ( id === "pet-gear-filter-reset" || id === "pet-gear-filter-preset:all" ) {
		return defaultPetGearFilter();
	}
	if ( id === "pet-gear-filter-preset:high" ) {
		return { ...defaultPetGearFilter(), degrees: (1 << 7) | (1 << 8) | (1 << 9) };
	}
	if ( id === "pet-gear-filter-preset:rare" ) {
		return {
			...defaultPetGearFilter(),
			rarities: PET_GEAR_RARITY_RARE | PET_GEAR_RARITY_HIGH_RARE,
			alwaysPickSealed: true
		};
	}
	if ( id === "pet-gear-filter-preset:sealed" ) {
		return {
			...defaultPetGearFilter(),
			seals: PET_GEAR_SEAL_STAR | PET_GEAR_SEAL_MOON | PET_GEAR_SEAL_SUN
		};
	}
	if ( id === "pet-gear-filter-deg-all" ) return { ...current, degrees: PET_GEAR_DEGREE_ALL };
	if ( id === "pet-gear-filter-deg-none" ) return { ...current, degrees: 0 };
	if ( id.startsWith( "pet-gear-filter-deg:" ) ) {
		const degree = Number( id.slice( "pet-gear-filter-deg:".length ) );
		if ( !Number.isInteger( degree ) || degree < 1 || degree > 10 ) return null;
		return { ...current, degrees: current.degrees ^ (1 << (degree - 1)) };
	}
	if ( id.startsWith( "pet-gear-filter-slot:" ) ) {
		const index = Number( id.slice( "pet-gear-filter-slot:".length ) );
		if ( !Number.isInteger( index ) || index < 0 || index > 2 ) return null;
		return { ...current, slots: current.slots ^ (1 << index) };
	}
	if ( id.startsWith( "pet-gear-filter-seal:" ) ) {
		const index = Number( id.slice( "pet-gear-filter-seal:".length ) );
		if ( !Number.isInteger( index ) || index < 0 || index > 3 ) return null;
		return { ...current, seals: current.seals ^ (1 << index) };
	}
	if ( id.startsWith( "pet-gear-filter-rarity:" ) ) {
		const index = Number( id.slice( "pet-gear-filter-rarity:".length ) );
		if ( !Number.isInteger( index ) || index < 0 || index > 3 ) return null;
		return { ...current, rarities: current.rarities ^ (1 << index) };
	}
	if ( id === "pet-gear-filter-cat-clear" ) return { ...current, affixCategories: 0 };
	if ( id.startsWith( "pet-gear-filter-cat:" ) ) {
		const index = Number( id.slice( "pet-gear-filter-cat:".length ) );
		if ( !Number.isInteger( index ) || index < 0 || index > 5 ) return null;
		return { ...current, affixCategories: current.affixCategories ^ (1 << index) };
	}
	if ( id === "pet-gear-filter-match:any" ) return { ...current, affixMatchMode: "any" };
	if ( id === "pet-gear-filter-match:all" ) return { ...current, affixMatchMode: "all" };
	if ( id === "pet-gear-filter-match" ) {
		return { ...current, affixMatchMode: current.affixMatchMode === "all" ? "any" : "all" };
	}
	if ( id === "pet-gear-filter-always-sealed" ) {
		return { ...current, alwaysPickSealed: !current.alwaysPickSealed };
	}
	return null;
}

/*
================
drawPetGearFilterWindow
================
*/
export function drawPetGearFilterWindow( paint: PetGearFilterPaint, filter: PetGearFilter ): void {
	const px = Math.round( (paint.width - WINDOW_WIDTH) / 2 );
	const py = Math.round( (paint.height - WINDOW_HEIGHT) / 2 );
	paint.rect( paint.full, SCRIM );
	paint.windowBox( "Pet Gear Filter", px, py, WINDOW_WIDTH, WINDOW_HEIGHT );
	paint.closeButton( px + WINDOW_WIDTH - 26, py + 10, "pet-gear-filter-close" );

	const left = px + 20;
	const innerW = WINDOW_WIDTH - 40;

	const card = ( y: number, h: number, title: string ) => {
		paint.rect( [ left, y, innerW, h ], CARD_BG );
		paint.rect( [ left, y, innerW, 22 ], HEADER_BG );
		paint.rect( [ left, y, 3, 22 ], JADE );
		paint.rect( [ left, y + h - 1, innerW, 1 ], CARD_BORDER );
		paint.label( title, [ left + 10, y, innerW - 14, 22 ], JADE, { vAlign: 1 } );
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
		if ( paint.hover === id ) paint.rect( [ x, y, w, h ], ROW_HOVER );
		paint.checkbox( [ x + 2, y + 3, 16, 16 ], checked, 1 );
		paint.label( text, [ x + 22, y, w - 24, h ], checked ? color : DIM, { vAlign: 1 } );
		if ( hint ) {
			paint.label( hint, [ x + 78, y, w - 80, h ], checked ? MUTED : DIM, { vAlign: 1 } );
		}
		paint.controls.push( {
			id,
			label: text,
			kind: "button",
			rect: [ x, y, w, h ],
			selected: checked
		} );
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
		const alpha = active ? 1 : 0.45;
		if ( active && paint.hover === id ) paint.rect( [ x, y, w, h ], ROW_HOVER );
		paint.radio( [ x + 2, y + 2, 16, 16 ], selected, alpha );
		paint.label(
			text,
			[ x + 22, y, w - 24, h ],
			active ? (selected ? WHITE : MUTED) : DIM,
			{ vAlign: 1 }
		);
		paint.controls.push( {
			id,
			label: text,
			kind: "button",
			rect: [ x, y, w, h ],
			selected
		} );
	};

	// Quick Presets bar
	let y = py + 38;
	paint.label( "Quick presets:", [ left, y + 3, 94, 18 ], MUTED );
	paint.button( "pet-gear-filter-preset:all", "Pick All", left + 96, y, 76, false, false );
	paint.button( "pet-gear-filter-preset:high", "D8-D10", left + 178, y, 76, false, false );
	paint.button( "pet-gear-filter-preset:rare", "Rare+ Only", left + 260, y, 96, false, false );
	paint.button( "pet-gear-filter-preset:sealed", "Sealed Only", left + 362, y, 96, false, false );

	// Card 1: Basic Filters (Degrees, Slots, Seals)
	y += 30;
	card( y, 128, "Basic - Degrees, Slots & Seals" );
	const bodyX = left + 12;

	// Degrees D1-D10 color-coded chips
	let rowY = y + 30;
	paint.label( "Degrees:", [ bodyX, rowY + 3, 58, 18 ], MUTED );
	const chipW = 32, chipGap = 3, chipStart = bodyX + 60;
	for ( let d = 1; d <= 10; d++ ) {
		const id = "pet-gear-filter-deg:" + d;
		const active = (filter.degrees & (1 << (d - 1))) !== 0;
		const cx = chipStart + (d - 1) * (chipW + chipGap);
		const hovered = paint.hover === id;
		paint.rect(
			[ cx, rowY, chipW, 22 ],
			active ? (hovered ? JADE_HOVER : JADE_BG) : (hovered ? CHIP_OFF_HOVER : CHIP_OFF_BG)
		);
		if ( active ) paint.rect( [ cx, rowY + 20, chipW, 2 ], JADE );
		paint.label(
			"D" + d,
			[ cx, rowY, chipW, 22 ],
			active ? WHITE : DIM,
			{ hAlign: 1, vAlign: 1 }
		);
		paint.controls.push( {
			id,
			label: "Degree " + d,
			kind: "button",
			rect: [ cx, rowY, chipW, 22 ],
			selected: active
		} );
	}
	paint.button( "pet-gear-filter-deg-all", "All", chipStart + 354, rowY, 36, false, false );
	paint.button( "pet-gear-filter-deg-none", "None", chipStart + 394, rowY, 44, false, false );

	// Slots checkboxes
	rowY += 32;
	paint.label( "Slots:", [ bodyX, rowY + 3, 58, 18 ], MUTED );
	for ( const item of SLOT_ITEMS ) {
		checkItem(
			"pet-gear-filter-slot:" + item.index,
			bodyX + 60 + item.index * 110,
			rowY,
			104,
			(filter.slots & (1 << item.index)) !== 0,
			item.label
		);
	}

	// Seals checkboxes
	rowY += 28;
	paint.label( "Seals:", [ bodyX, rowY + 3, 58, 18 ], MUTED );
	for ( const item of SEAL_ITEMS ) {
		checkItem(
			"pet-gear-filter-seal:" + item.index,
			bodyX + 60 + item.index * 110,
			rowY,
			106,
			(filter.seals & (1 << item.index)) !== 0,
			item.label,
			item.color
		);
	}

	// Card 2: Advanced - Blues Filter
	y += 136;
	card( y, 198, "Advanced - Blues Filter" );

	// Blue rarity checkboxes
	rowY = y + 30;
	paint.label( "Blue count:", [ bodyX, rowY + 3, 72, 18 ], MUTED );
	for ( const item of RARITY_ITEMS ) {
		checkItem(
			"pet-gear-filter-rarity:" + item.index,
			bodyX + 74 + item.index * 106,
			rowY,
			104,
			(filter.rarities & (1 << item.index)) !== 0,
			item.label,
			item.color
		);
	}

	// Blue categories header + Any/All radios + Clear
	rowY += 32;
	const hasCategories = filter.affixCategories !== 0;
	paint.label(
		hasCategories ? "Require blue stats:" : "Blue stats (leave unchecked for any):",
		[ bodyX, rowY + 2, 232, 18 ],
		MUTED
	);
	radioItem(
		"pet-gear-filter-match:any",
		bodyX + 236,
		rowY,
		86,
		filter.affixMatchMode === "any",
		"Match Any",
		hasCategories
	);
	radioItem(
		"pet-gear-filter-match:all",
		bodyX + 324,
		rowY,
		84,
		filter.affixMatchMode === "all",
		"Match All",
		hasCategories
	);
	paint.button( "pet-gear-filter-cat-clear", "Clear", bodyX + 444, rowY - 1, 52, !hasCategories, false );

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
			item.label,
			MAGIC_BLUE,
			item.hint
		);
	}

	// Sealed safety override checkbox
	rowY += 62;
	paint.rect( [ bodyX, rowY - 4, innerW - 24, 1 ], CARD_BORDER );
	checkItem(
		"pet-gear-filter-always-sealed",
		bodyX,
		rowY + 2,
		innerW - 24,
		filter.alwaysPickSealed,
		"Always pick Sealed (SoS / SoM / SoSun) even if blues do not match",
		RARE_GOLD
	);

	// Live preview summary bar
	const summaryY = y + 206;
	paint.rect( [ left, summaryY, innerW, 26 ], CARD_BG );
	paint.rect( [ left, summaryY, 3, 26 ], JADE );
	paint.label(
		"Active: " + petGearFilterSummary( filter ),
		[ left + 10, summaryY, innerW - 16, 26 ],
		WHITE,
		{ vAlign: 1 }
	);

	// Footer
	const footerY = py + WINDOW_HEIGHT - 36;
	paint.button( "pet-gear-filter-reset", "Reset", left, footerY, 78, false, false );
	paint.button( "pet-gear-filter-done", "Done", px + WINDOW_WIDTH - 178, footerY, 76, false, false );
	paint.button( "pet-gear-filter-cancel", "Cancel", px + WINDOW_WIDTH - 96, footerY, 76, false, false );
}
