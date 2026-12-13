/*
===========================================================================

sro-macro-window.ts - the SRO Macro windows, drawn (port-only, not native)

Port-only, not native (#3907): the v1.696 menu (macro_start.2dt) and
options window (macro_1.2dt, macro_2.2dt, macro_3.2dt) are not in the
v1.150 data, so both are built from the client's own chrome: the framed
window, the native buttons and com_checkbutton. Sizes are this port's
own. sro-macro-hud.ts owns every value shown and every click.

	menu     one row per section: its name, ON/OFF and Options
	options  Auto-Potion / Auto-Skills / Auto-Hunt tabs over the draft;
	         Save and Cancel

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import {
	MACRO_HUNT,
	MACRO_POTION,
	MACRO_SKILL,
	macroAvailable,
	type MacroGearKind,
	type MacroKind,
	macroOn,
	type MacroSettings,
	type MacroSkillPage,
	potionRowOn,
	potionSlot
} from "@/engine/foundation/gameplay/sro-macro";
import { macroGearItem } from "@/engine/foundation/gameplay/sro-macro-skill";
import { HUNT_BYTE_BERSERK, HUNT_BYTE_POTION_EMPTY } from "@/engine/foundation/gameplay/sro-macro-hunt";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { drawPotionSliders } from "./sro-macro-potion-window";
export { drawPotionSliders, MACRO_PERCENT_DEFAULT, MACRO_PERCENT_MAX, MACRO_PERCENT_MIN, MACRO_POTION_ROWS };
import {
	HUNT_MENU_ID,
	MACRO_HUNT_BERSERK_LABELS,
	MACRO_HUNT_CHECKS,
	MACRO_HUNT_GROUPS,
	MACRO_HUNT_PREFERENCES,
	MACRO_HUNT_PRIORITY_CAPTION,
	MACRO_HUNT_PRIORITY_LABELS,
	MACRO_ID,
	MACRO_PERCENT_DEFAULT,
	MACRO_PERCENT_MAX,
	MACRO_PERCENT_MIN,
	MACRO_POTION_ROWS,
	MACRO_SKILL_GRID,
	macroHuntDropdownRows,
	macroSkillBound,
	macroSkillFitsPage,
	type MacroHudState,
	type MacroHuntPreference,
	type MacroHuntPreferences,
	type MacroPotionRow
} from "./sro-macro-hud";

const IFCOMMON = "Media/interface/ifcommon/";
// Keep the two return actions together without changing native byte IDs.
const FALLBACK_HUNT_CHECKS = [
	...MACRO_HUNT_CHECKS.filter( check => check.byte !== HUNT_BYTE_POTION_EMPTY ),
	...MACRO_HUNT_PREFERENCES.filter( check => check.key !== "macroMunitionReturn" ),
	MACRO_HUNT_CHECKS.find( check => check.byte === HUNT_BYTE_POTION_EMPTY )!,
	MACRO_HUNT_PREFERENCES.find( check => check.key === "macroMunitionReturn" )!
];
const CHAT_WND = "Media/interface/chattingwnd/";
// Stock CIFVerticalScroll faces (same art as chat / the M-window guide).
const SCROLL_TRACK = nativeImage( IFCOMMON + "com_scroll_bar.ddj" );
const SCROLL_UP = nativeImage( CHAT_WND + "chat_arrow_up.ddj" );
const SCROLL_DOWN = nativeImage( CHAT_WND + "chat_arrow_down.ddj" );
const SCROLL_THUMB = nativeImage( IFCOMMON + "com_scroll_button.ddj" );
const CHECK_SIZE = 16;
const BUTTON_HEIGHT = 25;
const ROW = 26;
// Auto Hunt dropdown page: the same button chrome, tighter than the radios.
const HUNT_DROPDOWN_GAP = 5;
const MARGIN = 16;
const TITLE = "SRO Macro";
const MENU_WIDTH = 300;
const MENU_HEIGHT = 168;
const MENU_TOP = 44;
const MENU_PITCH = 36;
// Options chrome is shared; Potion / Hunt hug their rows. Skill matches
// CNIFMacroAutoSkillWnd: acquired grid | Weapon/Shield + skills-to-use.
const OPTIONS_WIDTH = 460;
const OPTIONS_WIDTH_SKILL = 560;
// Gauge caption column, then a short gap before the percent stepper.
const POTION_GAUGE_CAPTION = 88;
const POTION_GAUGE_STEP_GAP = 12;
const POTION_THUMB = 16;
// Space between the Pet gauge rows and the Cure / Resurrect / Summon band.
const PET_UTIL_GAP = 14;
const OPTIONS_FOOTER = 52;
const OPTIONS_HEIGHT_SKILL = 420;
const TAB_TOP = 40;
const BODY_TOP = 76;
const TAB_WIDTH = 136;
const STEP_WIDTH = 26;
const ITEM_SLOT = 32;
const GEAR_SLOT = 40;
// CIFSlotWithHelpEx in macro_2.2dt: icon slots only; the name is the help tip.
const SKILL_ICON = 32;
const SKILL_GAP = 2;
const SKILL_SCROLL = 16;
const ROW_GAP = 6;
const BAG_FIRST_SLOT = 13;
const GOLD: UiQuad["color"] = [ 252 / 255, 210 / 255, 100 / 255, 1 ];
const DIM: UiQuad["color"] = [ 170 / 255, 170 / 255, 160 / 255, 1 ];
const LINE: UiQuad["color"] = [ .55, .45, .24, .3 ];
const PANEL: UiQuad["color"] = [ .02, .03, .025, .82 ];
// Gear / skill wells sit on PANEL; a lighter pit and stronger rim keep empty
// Weapon / Shield slots readable against the body.
const SLOT_WELL: UiQuad["color"] = [ .08, .09, .07, .92 ];
const SLOT_RIM: UiQuad["color"] = [ .72, .58, .28, .85 ];
const SLOT_SHADE: UiQuad["color"] = [ 0, 0, 0, .45 ];
const SKILL_HELP = "Assign the skills and weapons (shields) to use the skills automatically.";
const SKILL_PAGES: readonly { readonly id: MacroSkillPage; readonly caption: string; }[] = [
	{ id: "attack", caption: "Configure Attack Skills" },
	{ id: "buff", caption: "Configure Buff Skills" }
];

// The v1.696 section names (UIIT_STT_SRO_MACRO_AUTO_POTION/SKILL/HUNTING).
const SECTION_NAMES: Readonly<Record<MacroKind, string>> = {
	[MACRO_POTION]: "Auto-Potion",
	[MACRO_SKILL]: "Auto-Skills",
	[MACRO_HUNT]: "Auto-Hunt"
};
const SECTIONS = [ MACRO_POTION, MACRO_SKILL, MACRO_HUNT ] as const;

/*
================
optionsSize

Potion and Hunt size to their rows; Skill uses the two-column macro_2.2dt
layout (acquired left, Weapon/Shield + skills-to-use right).
================
*/
function optionsSize(
	tab: MacroKind,
	potionPage: keyof typeof MACRO_POTION_ROWS,
	huntPolicies: boolean
): { readonly width: number; readonly height: number; } {
	const chrome = BODY_TOP + OPTIONS_FOOTER;
	if ( tab === MACRO_POTION ) {
		const pitch = Math.max( ROW, ITEM_SLOT ) + ROW_GAP;
		if ( potionPage === "pet" ) {
			// Two gauges, then one taller band: slot over check + caption.
			const gauges = MACRO_POTION_ROWS.pet.filter( row => row.gauge ).length;
			const utilH = ITEM_SLOT + 4 + ROW;
			return {
				width: OPTIONS_WIDTH,
				height: chrome + 8 + BUTTON_HEIGHT + 12 + gauges * pitch + PET_UTIL_GAP + utilH + 8
			};
		}
		return {
			width: OPTIONS_WIDTH,
			height: chrome + 8 + BUTTON_HEIGHT + 12 + MACRO_POTION_ROWS.character.length * pitch + 8
		};
	}
	if ( tab === MACRO_HUNT ) {
		return {
			width: OPTIONS_WIDTH,
			height: chrome + 8 + (MACRO_HUNT_GROUPS.length + Number( huntPolicies )) * (ROW + 4) + 8 +
				FALLBACK_HUNT_CHECKS.length * ROW + 8
		};
	}
	return { width: OPTIONS_WIDTH_SKILL, height: OPTIONS_HEIGHT_SKILL };
}

/*
================
MacroPaint

The frame's primitives, handed in by ui.ts, their owner.
================
*/
export type MacroMark = readonly [number, number, number, number];
export interface MacroPaint {
	beginWindow( frame: UiAuthoredFrame ): MacroMark;
	endWindow( frame: UiAuthoredFrame, mark: MacroMark, owner: string ): void;
	windowOrigin(
		frame: UiAuthoredFrame,
		spec: { name: string; initial: [number, number, number, number]; id: string; }
	): UiRect;
	windowBox(
		frame: UiAuthoredFrame,
		spec: { title: string; x: number; y: number; width: number; height: number; }
	): void;
	closeButton( frame: UiAuthoredFrame, x: number, y: number, id: "sro-macro-close" ): void;
	button(
		frame: UiAuthoredFrame,
		spec: {
			id: string;
			value: string;
			x: number;
			y: number;
			width: number;
			disabled?: boolean;
			selected?: boolean;
		}
	): void;
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; } ): void;
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; } ): void;
}

/*
================
MacroWindowView

What one frame of the windows reads.
================
*/
export interface MacroWindowView {
	readonly hud: MacroHudState;
	readonly live: MacroSettings;
	readonly skillEditor?: boolean;
	readonly huntPreferences: MacroHuntPreferences;
	readonly acquired: readonly SkillMetadata[];
	readonly skillIndex: ReadonlyMap<number, SkillMetadata> | undefined;
	// The bag's stock by RefItem ID: an icon path and the summed count.
	readonly potionStock: ReadonlyMap<number, MacroPotionStock>;
	// Bag (and worn) items for the Weapon / Shield slot icons.
	readonly inventory: readonly {
		readonly slot: number;
		readonly refObjId: number;
		readonly typeFlags: number;
		readonly icon?: string;
		readonly name?: string;
	}[];
	// Resolves a skill or item icon name to a drawable path.
	readonly iconPath: ( icon: string | undefined ) => string | null;
}

/*
================
MacroPotionStock
================
*/
export interface MacroPotionStock {
	readonly icon: string | undefined;
	readonly quantity: number;
}

/*
================
macroPotionStock

The bag's items by RefItem ID, the equipment sockets left out.
================
*/
export function macroPotionStock(
	inventory: readonly {
		readonly slot: number;
		readonly refObjId: number;
		readonly quantity: number;
		readonly icon?: string;
	}[],
	iconPath: ( icon: string | undefined ) => string | null
): Map<number, MacroPotionStock> {
	const stock = new Map<number, MacroPotionStock>();
	for ( const item of inventory ) {
		if ( item.slot < BAG_FIRST_SLOT ) continue;
		const prior = stock.get( item.refObjId );
		stock.set( item.refObjId, {
			icon: prior?.icon ?? iconPath( item.icon ) ?? undefined,
			quantity: (prior?.quantity ?? 0) + item.quantity
		} );
	}
	return stock;
}

type Pen = ReturnType<typeof penOf>;

/*
================
penOf
================
*/
export function penOf( frame: UiAuthoredFrame, paint: MacroPaint ) {
	return {
		/*
		================
		text
		================
		*/
		text( value: string, r: UiRect, color: UiQuad["color"] = frame.white, hAlign: 0 | 1 | 2 = 0 ) {
			frame.quads.push( ...frame.text.quads( value, r, r, color, { hAlign, vAlign: 1, overflow: "ellipsis" } ) );
		},
		/*
		================
		button
		================
		*/
		button( id: string, value: string, x: number, y: number, width: number, disabled = false, selected = false ) {
			paint.button( frame, { id: MACRO_ID + id, value, x, y, width, disabled, selected } );
		},
		/*
		================
		check

		The game's check box (com_checkbutton) and its caption, the whole
		line one control.
		================
		*/
		check( id: string, caption: string, r: UiRect, on: boolean ) {
			paint.image( frame, {
				r: [ r[0], r[1] + (r[3] - CHECK_SIZE) / 2, CHECK_SIZE, CHECK_SIZE ],
				path: nativeImageState( IFCOMMON + "com_checkbutton.ddj", on ? "_on" : "_off" )
			} );
			this.text( caption, [ r[0] + CHECK_SIZE + 6, r[1], r[2] - CHECK_SIZE - 6, r[3] ], on ? frame.white : DIM );
			frame.controls.push( { id: MACRO_ID + id, label: caption, kind: "button", rect: r, selected: on } );
		},
		/*
		================
		row

		A clickable list row with its rule.
		================
		*/
		row( id: string, caption: string, r: UiRect, color: UiQuad["color"] = frame.white ) {
			paint.rect( frame, { r: [ r[0], r[1] + r[3] - 1, r[2], 1 ], color: LINE } );
			this.text( caption, [ r[0] + 4, r[1], r[2] - 8, r[3] ], color );
			frame.controls.push( { id: MACRO_ID + id, label: caption, kind: "button", rect: r } );
		},
		/*
		================
		skillSlot

		One CIFSlotWithHelpEx cell (macro_2.2dt): the skill icon only. The
		name is the control label (helper tip), not drawn beside the icon.
		================
		*/
		skillSlot( id: string | undefined, caption: string, r: UiRect, icon: string | undefined, draggable?: boolean ) {
			paint.rect( frame, { r, color: PANEL } );
			paint.rect( frame, { r: [ r[0], r[1] + r[3] - 1, r[2], 1 ], color: LINE } );
			if ( icon ) paint.image( frame, { r: [ r[0] + 2, r[1] + 2, r[2] - 4, r[3] - 4 ], path: icon } );
			if ( id ) {
				frame.controls.push( {
					id: MACRO_ID + id,
					label: caption,
					kind: id.startsWith( "skill-info:" ) || id.startsWith( "skill-empty:" ) ? "region" : "button",
					rect: r,
					draggable
				} );
			}
		},
		/*
		================
		potionRange
		================
		*/
		potionRange( key: string | number, rect: UiRect, value: number, on: boolean ) {
			const [x, y, width, height] = rect;
			const min = MACRO_PERCENT_MIN, max = MACRO_PERCENT_MAX;
			const percent = Math.max( min, Math.min( max, value ) );
			const offset = Math.round( (width - POTION_THUMB) * (percent - min) / (max - min) );
			paint.rect( frame, { r: [ x, y + height / 2, width, 2 ], color: on ? GOLD : DIM } );
			paint.image( frame, {
				r: [ x + offset, y + (height - POTION_THUMB) / 2, POTION_THUMB, POTION_THUMB ],
				path: SCROLL_THUMB
			} );
			frame.controls.push( {
				id: MACRO_ID + "slider:" + key,
				label: typeof key === "string" ? "Vigor " + key.toUpperCase() : "Potion threshold",
				kind: "range",
				rect,
				min,
				max,
				value: String( percent ),
				disabled: !on
			} );
		},
		/*
		================
		itemSlot

		A potion row's item: its icon and bag count, a dim square while
		nothing is bound or the bag has none. One control, so a drop and a
		click both land on it.
		================
		*/
		itemSlot( id: string, r: UiRect, item: number, stock: ReadonlyMap<number, MacroPotionStock> ) {
			const held = item ? stock.get( item ) : undefined;
			const [sx, sy, sw, sh] = r;
			// Same recess + gold rim as Weapon / Shield: empty wells read
			// against the dark Auto-Potion panel.
			paint.rect( frame, { r, color: SLOT_WELL } );
			paint.rect( frame, { r: [ sx + 1, sy + 1, sw - 2, sh - 2 ], color: SLOT_SHADE } );
			paint.rect( frame, { r: [ sx, sy, sw, 1 ], color: SLOT_RIM } );
			paint.rect( frame, { r: [ sx, sy + sh - 1, sw, 1 ], color: SLOT_RIM } );
			paint.rect( frame, { r: [ sx, sy, 1, sh ], color: SLOT_RIM } );
			paint.rect( frame, { r: [ sx + sw - 1, sy, 1, sh ], color: SLOT_RIM } );
			// A bound RefItem with no bag stack (scrubbed equipment, spent
			// potion) paints as empty — a dim "0" looked like a broken icon.
			if ( held?.icon ) {
				paint.image( frame, { r: [ sx + 2, sy + 2, sw - 4, sh - 4 ], path: held.icon } );
			}
			if ( held ) {
				this.text( String( held.quantity ), [ sx, sy + sh - 12, sw - 2, 12 ], frame.white, 2 );
			}
			const label = held ? "Clear the potion" : "Drop a potion from the inventory";
			// Occupied slots are draggable: releasing outside clears the bind
			// (CIFSlot drag-out; click still clears without a drag).
			frame.controls.push( {
				id: MACRO_ID + id,
				label,
				kind: "button",
				rect: r,
				draggable: !!held
			} );
		},
		/*
		================
		gearSlot

		Weapon / Shield (macro_2.2dt): one CIFSlot for the absolute bag
		slot stored in skillFlags tags 3 / 4. Icon from the bag item; empty
		when the slot is free or scrubbed.
		================
		*/
		gearSlot(
			kind: MacroGearKind,
			r: UiRect,
			held: MacroWindowView["inventory"][number] | undefined,
			iconPath: MacroWindowView["iconPath"]
		) {
			const icon = held ? iconPath( held.icon ) ?? undefined : undefined;
			const [x, y, w, h] = r;
			paint.rect( frame, { r, color: SLOT_WELL } );
			// Inner shade so an empty well reads as a recess, not a flat panel.
			paint.rect( frame, { r: [ x + 1, y + 1, w - 2, h - 2 ], color: SLOT_SHADE } );
			paint.rect( frame, { r: [ x, y, w, 1 ], color: SLOT_RIM } );
			paint.rect( frame, { r: [ x, y + h - 1, w, 1 ], color: SLOT_RIM } );
			paint.rect( frame, { r: [ x, y, 1, h ], color: SLOT_RIM } );
			paint.rect( frame, { r: [ x + w - 1, y, 1, h ], color: SLOT_RIM } );
			if ( icon ) paint.image( frame, { r: [ x + 3, y + 3, w - 6, h - 6 ], path: icon } );
			const caption = kind === "weapon" ? "Weapon" : "Shield";
			const label = held ?
				`Clear the ${caption.toLowerCase()}` :
				`Drop a ${caption.toLowerCase()} from the inventory`;
			frame.controls.push( {
				id: MACRO_ID + `gear:${kind}`,
				label: held?.name ?? label,
				kind: "button",
				rect: r,
				draggable: !!held
			} );
		},
		/*
		================
		panel
		================
		*/
		panel( r: UiRect ) {
			paint.rect( frame, { r, color: PANEL } );
		},
		/*
		================
		heading
		================
		*/
		heading( value: string, x: number, y: number, width: number ) {
			this.text( value, [ x, y, width, ROW ], GOLD );
		},
		/*
		================
		scrollBar

		Stock CIFVerticalScroll beside a skill grid: com_scroll_bar track,
		chat_arrow up/down, and com_scroll_button thumb. The game font has
		no ▲/▼ glyphs, so Unicode arrows painted as "?".
		================
		*/
		scrollBar( id: string, r: UiRect, scroll: number, maxScroll: number ) {
			const [x, y, w, h] = r;
			const arrow = Math.min( SKILL_SCROLL, Math.floor( h / 3 ) );
			const travel = Math.max( arrow, h - arrow * 2 );
			const up: UiRect = [ x, y, w, arrow ];
			const rail: UiRect = [ x, y + arrow, w, travel ];
			const down: UiRect = [ x, y + h - arrow, w, arrow ];
			const zone = id === "acquired-scroll" ? "acquired" : "use";
			this.wheelZone( `wheel:${zone}:bar`, r, maxScroll );
			// Track art spans the rail plus the down arrow's slot, as chat's
			// CIFVerticalScroll stretches com_scroll_bar under the thumb run.
			paint.image( frame, { r: [ x, y + arrow, w, travel + arrow ], path: SCROLL_TRACK } );
			paint.image( frame, { r: up, path: SCROLL_UP } );
			paint.image( frame, { r: down, path: SCROLL_DOWN } );
			if ( maxScroll > 0 ) {
				const run = Math.max( 0, travel - arrow );
				const thumbTop = rail[1] + Math.round( (scroll * run) / maxScroll );
				paint.image( frame, { r: [ x, thumbTop, w, arrow ], path: SCROLL_THUMB } );
			}
			if ( scroll > 0 ) {
				frame.controls.push( {
					id: MACRO_ID + `${id}:-1`,
					label: "Scroll up",
					kind: "button",
					rect: up
				} );
			}
			if ( scroll < maxScroll ) {
				frame.controls.push( {
					id: MACRO_ID + `${id}:1`,
					label: "Scroll down",
					kind: "button",
					rect: down
				} );
			}
		},
		/*
		================
		wheelZone

		Invisible hit target so the wheel can scroll the grid under it.
		================
		*/
		wheelZone( id: string, r: UiRect, limit: number ) {
			frame.controls.push( { id: MACRO_ID + id, label: "", kind: "region", rect: r, wheelLimit: limit } );
		}
	};
}

/*
================
drawSroMacro
================
*/
export function drawSroMacro( frame: UiAuthoredFrame, paint: MacroPaint, view: MacroWindowView ) {
	if ( view.hud.window === "menu" ) drawMenu( frame, paint, view );
	else if ( view.hud.window === "options" && view.hud.draft ) drawOptions( frame, paint, view, view.hud.draft );
}

/*
================
drawMenu

CNIFMacroMenuWnd: a row per section. An unavailable section shows the
v1.696 "Unavailable" (UIIT_STT_SRO_MACRO_HUNT_NOT) and no controls.
================
*/
function drawMenu( frame: UiAuthoredFrame, paint: MacroPaint, view: MacroWindowView ) {
	const admission = paint.beginWindow( frame );
	const [px, py] = paint.windowOrigin( frame, {
		name: "SroMacroMenu",
		initial: [
			Math.max( 0, frame.w - MENU_WIDTH - 40 ),
			Math.max( 0, (frame.h - MENU_HEIGHT) / 3 ),
			MENU_WIDTH,
			MENU_HEIGHT
		],
		id: "window-drag:SroMacroMenu"
	} );
	paint.windowBox( frame, { title: TITLE, x: px, y: py, width: MENU_WIDTH, height: MENU_HEIGHT } );
	paint.closeButton( frame, px + MENU_WIDTH - 26, py + 10, "sro-macro-close" );
	const pen = penOf( frame, paint );
	SECTIONS.forEach( ( kind, i ) => {
		const y = py + MENU_TOP + i * MENU_PITCH;
		const available = macroAvailable( view.live, kind ), on = macroOn( view.live, kind );
		pen.text( SECTION_NAMES[kind], [ px + MARGIN, y, 110, BUTTON_HEIGHT ], available ? frame.white : DIM );
		if ( !available ) {
			pen.text( "Unavailable", [ px + 130, y, 150, BUTTON_HEIGHT ], DIM );
			return;
		}
		pen.button( `switch:${kind}`, on ? "ON" : "OFF", px + 130, y, 64, false, on );
		pen.button( `options:${kind}`, "Options", px + 200, y, 84 );
	} );
	paint.endWindow( frame, admission, "sro-macro" );
}

/*
================
drawOptions

CNIFMacroWnd: the section tabs over the draft, then Save and Cancel.
================
*/
function drawOptions( frame: UiAuthoredFrame, paint: MacroPaint, view: MacroWindowView, draft: MacroSettings ) {
	const admission = paint.beginWindow( frame );
	const { width, height } = optionsSize( view.hud.tab, view.hud.potionPage, view.huntPreferences.macroHuntPolicies );
	const [px, py] = paint.windowOrigin( frame, {
		name: "SroMacroOptions",
		initial: [
			// Leave the inventory and worn equipment reachable on the right.
			0,
			Math.max( 0, (frame.h - height) / 3 ),
			width,
			height
		],
		id: "window-drag:SroMacroOptions"
	} );
	paint.windowBox( frame, { title: TITLE, x: px, y: py, width, height } );
	paint.closeButton( frame, px + width - 26, py + 10, "sro-macro-close" );
	const pen = penOf( frame, paint );
	SECTIONS.forEach( ( kind, i ) => {
		pen.button(
			`tab:${kind}`,
			SECTION_NAMES[kind],
			px + MARGIN + i * (TAB_WIDTH + 6),
			py + TAB_TOP,
			TAB_WIDTH,
			!macroAvailable( view.live, kind ),
			view.hud.tab === kind
		);
	} );
	const body: UiRect = [ px + MARGIN, py + BODY_TOP, width - MARGIN * 2, height - BODY_TOP - OPTIONS_FOOTER ];
	pen.panel( body );
	if ( view.hud.tab === MACRO_POTION ) potionTab( pen, view, draft, body );
	else if ( view.hud.tab === MACRO_SKILL ) skillTab( pen, view, draft, body );
	else huntTab( pen, view, draft, body );
	const footer = py + height - 42;
	pen.button( "save", "Save", px + width / 2 - 110, footer, 100 );
	pen.button( "cancel", "Cancel", px + width / 2 + 10, footer, 100 );
	paint.endWindow( frame, admission, "sro-macro" );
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
	_width: number
) {
	const slot = potionSlot( draft.potion, row.slot ), on = potionRowOn( draft.potion, row.slot );
	pen.itemSlot( `item:${row.slot}`, [ x + 12, top, ITEM_SLOT, ITEM_SLOT ], slot.item, view.potionStock );
	const checkX = x + 12 + ITEM_SLOT + 8;
	const labelTop = top + (ITEM_SLOT - ROW) / 2;
	pen.check( `check:${row.slot}`, row.caption, [ checkX, labelTop, POTION_GAUGE_CAPTION, ROW ], on );
	// Sit the percent next to the caption, not against the window's right edge.
	const stepX = checkX + POTION_GAUGE_CAPTION + POTION_GAUGE_STEP_GAP;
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
	pen.check( `check:${row.slot}`, row.caption, [ checkX, labelTop, x + width - 12 - checkX, ROW ], on );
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
	pen.check( `check:${row.slot}`, row.caption, [ x, top + ITEM_SLOT + 4, width, ROW ], on );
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
function potionTab( pen: Pen, view: MacroWindowView, draft: MacroSettings, body: UiRect ) {
	if ( view.hud.vigor ) return drawPotionSliders( pen, view, body );
	const [x, y, width] = body;
	const page = view.hud.potionPage;
	const pitch = Math.max( ROW, ITEM_SLOT ) + ROW_GAP;
	const rowsTop = y + 8 + BUTTON_HEIGHT + 12;
	pen.button( "page:character", "Character", x + 8, y + 8, 110, false, page === "character" );
	pen.button( "page:pet", "Pet", x + 124, y + 8, 110, false, page === "pet" );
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

/*
================
skillTab

CNIFMacroAutoSkillWnd (macro_2.2dt): Attack / Buff sub-tabs, then a
two-column body — Acquired Skills (left, scrollable) and Weapon / Shield
over Skills to Use (right, scrollable). Click an acquired skill to append
it to the active list; click a bound slot to remove it.
================
*/
function skillTab( pen: Pen, view: MacroWindowView, draft: MacroSettings, body: UiRect ) {
	const [x, y, width, height] = body;
	const pitch = SKILL_ICON + SKILL_GAP;
	const page = view.hud.skillPage;
	const tabW = Math.floor( (width - 24) / SKILL_PAGES.length );
	SKILL_PAGES.forEach( ( entry, i ) => {
		pen.button(
			`skill-page:${entry.id}`,
			entry.caption,
			x + 8 + i * (tabW + 8),
			y + 6,
			tabW,
			false,
			page === entry.id
		);
	} );
	pen.text( SKILL_HELP, [ x + 8, y + 34, width - 16, 18 ], DIM );
	const gridTop = y + 56;
	const gridBottom = y + height - 8;
	const colGap = 12;
	const colW = Math.floor( (width - 16 - colGap) / 2 );
	const left = x + 8;
	const right = left + colW + colGap;
	pen.heading( "Acquired Skills", left, gridTop, colW );
	const acquiredTop = gridTop + 20;
	const acquiredH = gridBottom - acquiredTop;
	const acquiredCols = Math.max( 1, Math.floor( (colW - SKILL_SCROLL + SKILL_GAP) / pitch ) );
	const acquiredRows = Math.max( 1, Math.floor( acquiredH / pitch ) );
	const acquiredTotalRows = Math.max( 1, Math.ceil( view.acquired.length / acquiredCols ) );
	const acquiredMax = Math.max( 0, acquiredTotalRows - acquiredRows );
	const acquiredScroll = Math.min( view.hud.acquiredScroll, acquiredMax );
	const acquiredOrigin = acquiredScroll * acquiredCols;
	const acquiredGrid: UiRect = [
		left,
		acquiredTop,
		acquiredCols * pitch - SKILL_GAP,
		acquiredRows * pitch - SKILL_GAP
	];
	pen.wheelZone( "wheel:acquired", acquiredGrid, acquiredMax );
	for ( let i = 0; i < acquiredCols * acquiredRows; i++ ) {
		const skill = view.acquired[acquiredOrigin + i];
		const r: UiRect = [
			left + (i % acquiredCols) * pitch,
			acquiredTop + Math.floor( i / acquiredCols ) * pitch,
			SKILL_ICON,
			SKILL_ICON
		];
		if ( skill ) {
			const bound = macroSkillBound( draft, skill, view.skillIndex );
			const fits = macroSkillFitsPage( skill, page );
			const blocked = bound || !fits;
			pen.skillSlot(
				blocked ? (view.skillEditor ? `skill-info:${skill.id}` : undefined) : `skill-add:${skill.id}`,
				bound ?
					`${skill.name} (assigned)` :
					!fits ?
					`${skill.name} (${page === "attack" ? "buff" : "attack"} only)` :
					skill.name,
				r,
				view.iconPath( skill.icon ) ?? undefined
			);
		} else pen.skillSlot( undefined, "", r, undefined );
	}
	if ( acquiredMax > 0 ) {
		pen.scrollBar(
			"acquired-scroll",
			[ left + acquiredGrid[2] + 2, acquiredTop, SKILL_SCROLL, acquiredGrid[3] ],
			acquiredScroll,
			acquiredMax
		);
	}

	const gearKinds: readonly MacroGearKind[] = [ "weapon", "shield" ];
	const gearPitch = GEAR_SLOT + 48;
	gearKinds.forEach( ( kind, i ) => {
		const gx = right + i * gearPitch;
		pen.gearSlot(
			kind,
			[ gx, gridTop, GEAR_SLOT, GEAR_SLOT ],
			macroGearItem( draft, page, kind, view.inventory ),
			view.iconPath
		);
		pen.text(
			kind === "weapon" ? "Weapon" : "Shield",
			[ gx, gridTop + GEAR_SLOT + 2, GEAR_SLOT + 8, 16 ],
			DIM,
			1
		);
	} );
	const useTop = gridTop + GEAR_SLOT + 22;
	pen.heading( "Skills to Use", right, useTop, colW );
	const useGridTop = useTop + 20;
	const useH = gridBottom - useGridTop;
	const useCols = Math.max( 1, Math.floor( (colW - SKILL_SCROLL + SKILL_GAP) / pitch ) );
	const useRows = Math.max( 1, Math.floor( useH / pitch ) );
	const useTotalRows = Math.ceil( MACRO_SKILL_GRID / useCols );
	const useMax = Math.max( 0, useTotalRows - useRows );
	const useScroll = Math.min( view.hud.skillScroll, useMax );
	const useOrigin = useScroll * useCols;
	const list = page === "attack" ? draft.attack : draft.buff;
	const useGrid: UiRect = [
		right,
		useGridTop,
		useCols * pitch - SKILL_GAP,
		useRows * pitch - SKILL_GAP
	];
	pen.wheelZone( "wheel:use", useGrid, useMax );
	for ( let i = 0; i < useCols * useRows; i++ ) {
		const index = useOrigin + i;
		if ( index >= MACRO_SKILL_GRID ) break;
		const r: UiRect = [
			right + (i % useCols) * pitch,
			useGridTop + Math.floor( i / useCols ) * pitch,
			SKILL_ICON,
			SKILL_ICON
		];
		const entry = list[index];
		if ( entry ) {
			const skill = view.skillIndex?.get( entry.skill );
			pen.skillSlot(
				`skill-remove:${page}:${index}`,
				skill?.name ?? `#${entry.skill}`,
				r,
				view.iconPath( skill?.icon ) ?? undefined,
				view.skillEditor
			);
		} else pen.skillSlot( view.skillEditor ? `skill-empty:${page}:${index}` : undefined, "", r, undefined );
	}
	if ( useMax > 0 ) {
		pen.scrollBar(
			"skill-scroll",
			[ right + useGrid[2] + 2, useGridTop, SKILL_SCROLL, useGrid[3] ],
			useScroll,
			useMax
		);
	}
}

/*
================
huntTab

CNIFMacroAutoHunting: each option group cycles its choice on click; the
check boxes below.
================
*/
function huntTab( pen: Pen, view: MacroWindowView, draft: MacroSettings, body: UiRect ) {
	if ( view.huntPreferences.macroHuntDropdowns ) return huntDropdownTab( pen, view, draft, body );
	const [x, y, width] = body;
	const policies = view.huntPreferences.macroHuntPolicies;
	const preferences = { ...view.huntPreferences, ...view.hud.huntPreferenceDraft };
	const choiceX = x + width - 184, choiceWidth = 172;
	MACRO_HUNT_GROUPS.forEach( ( group, i ) => {
		const top = y + 8 + i * (ROW + 4);
		pen.text( group.caption, [ x + 12, top, width - 200, ROW ] );
		if ( policies && group.byte === HUNT_BYTE_BERSERK ) {
			pen.button(
				"hunt-preference:macroBerserkMode",
				MACRO_HUNT_BERSERK_LABELS[preferences.macroBerserkMode],
				choiceX,
				top,
				choiceWidth
			);
			return;
		}
		const held = draft.hunt[group.byte] ?? 0;
		const choice = group.choices.find( c => c.value === held ) ?? group.choices[0]!;
		pen.button( `hunt-group:${group.byte}`, choice.label, choiceX, top, choiceWidth );
	} );
	const priorityTop = y + 8 + MACRO_HUNT_GROUPS.length * (ROW + 4);
	if ( policies ) {
		pen.text( MACRO_HUNT_PRIORITY_CAPTION, [ x + 12, priorityTop, width - 200, ROW ] );
		pen.button(
			"hunt-preference:macroMonsterPriority",
			MACRO_HUNT_PRIORITY_LABELS[preferences.macroMonsterPriority],
			choiceX,
			priorityTop,
			choiceWidth
		);
	}
	const checksTop = priorityTop + (policies ? ROW + 4 : 0) + 8;
	FALLBACK_HUNT_CHECKS.forEach( ( check, i ) => {
		const box: UiRect = [ x + 12, checksTop + i * ROW, width - 24, ROW ];
		if ( "key" in check ) {
			huntPreference( pen, view, check.key, box );
			return;
		}
		pen.check( `hunt-check:${check.byte}`, check.caption, box, (draft.hunt[check.byte] ?? 0) !== 0 );
	} );
}

/*
================
huntDropdownTab

The Auto Hunt page with the dropdown option on. The closed rows are the
same settings as the native radios and checks — a press opens the row's
list, a pick applies it — laid out in two columns so all of them fit where
the radios put five rows. The open list stays inside the page body, over
the rows below it.
================
*/
function huntDropdownTab( pen: Pen, view: MacroWindowView, draft: MacroSettings, body: UiRect ) {
	const preferences = { ...view.huntPreferences, ...view.hud.huntPreferenceDraft };
	const rows = macroHuntDropdownRows( preferences, draft.hunt );
	const [x, y, width, height] = body;
	const gap = HUNT_DROPDOWN_GAP, pitch = BUTTON_HEIGHT + HUNT_DROPDOWN_GAP;
	const column = Math.floor( (width - gap) / 2 );
	const perColumn = Math.ceil( rows.length / 2 );
	const rectOf = ( i: number ): UiRect => [
		x + (i < perColumn ? 0 : column + gap),
		y + 8 + (i % perColumn) * pitch,
		column,
		BUTTON_HEIGHT
	];
	const menuId = HUNT_MENU_ID.slice( MACRO_ID.length );
	const open = rows.findIndex( row => row.key === view.hud.huntMenu );
	rows.forEach( ( row, i ) => {
		const r = rectOf( i );
		pen.button( menuId + row.key, row.caption + ": " + row.choice, r[0], r[1], r[2] );
	} );
	if ( open < 0 ) return;
	const row = rows[open]!;
	const base = rectOf( open );
	const listHeight = row.choices.length * (BUTTON_HEIGHT + 1);
	const top = Math.max( y, Math.min( base[1] + base[3] + 1, y + height - listHeight ) );
	row.choices.forEach( ( choice, i ) => {
		pen.button(
			menuId + row.key + ":" + String( choice.value ),
			choice.label,
			base[0],
			top + i * (BUTTON_HEIGHT + 1),
			base[2]
		);
	} );
}

/*
================
huntPreference

Both skins show the same caption and the same draft value.
================
*/
function huntPreference( pen: Pen, view: MacroWindowView, key: MacroHuntPreference, rect: UiRect ) {
	const label = MACRO_HUNT_PREFERENCES.find( row => row.key === key )!.caption;
	pen.check(
		"hunt-preference:" + key,
		label,
		rect,
		view.hud.huntPreferenceDraft[key] ?? view.huntPreferences[key]
	);
}

/*
================
drawMacroHuntPreference
================
*/
export function drawMacroHuntPreference(
	frame: UiAuthoredFrame,
	paint: MacroPaint,
	view: MacroWindowView,
	placement: { readonly key: MacroHuntPreference; readonly rect: UiRect; }
) {
	huntPreference( penOf( frame, paint ), view, placement.key, placement.rect );
}
