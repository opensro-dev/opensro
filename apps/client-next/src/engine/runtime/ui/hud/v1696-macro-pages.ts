/*
===========================================================================

v1696-macro-pages.ts - the SRO Macro skill and hunt pages, later skin

Port-only, not native (v1.696 interface, #5118): macro_2.2dt
(CNIFMacroAutoSkillWnd) and macro_3.2dt (CNIFMacroAutoHunting) draw over
the same draft the v1.150 Auto-Skills / Auto-Hunt tabs edit, and emit the
same click ids. v1.696 0xdb1470 loads both under the options window and
moves each onto the potion page control's position (0xfd5460 reads x and
y, the vtable's +0x9c moves it, +0x5c hides it until chosen), so the
caller places each page's top-left on the shell's control 95.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import { comboBoxChrome } from "@/engine/foundation/ui/combo-box";
import type { MacroGearKind, MacroSettings } from "@/engine/foundation/gameplay/sro-macro";
import { HUNT_BYTE_POTION_EMPTY } from "@/engine/foundation/gameplay/sro-macro-hunt";
import { macroGearItem } from "@/engine/foundation/gameplay/sro-macro-skill";
import {
	MACRO_HUNT_CHECKS,
	MACRO_HUNT_PREFERENCES,
	MACRO_HUNT_PREFERENCE_ID,
	MACRO_ID,
	MACRO_SKILL_GRID,
	macroHuntDropdownRows,
	macroSkillBound,
	macroSkillFitsPage,
	type MacroHuntDropdownRow,
	type MacroHuntPreference
} from "./sro-macro-hud";
import { drawHuntList, HUNT_LIST_BACKING, huntSelectorId } from "./sro-macro-hunt-window";
import { drawMacroHuntPreference, type MacroPaint } from "./sro-macro-window";
import { caption, childKey, placedRect, type MacroView } from "./v1696-macro-window";

// macro_2.2dt: the Attack / Buff sub-tabs, then the two grids.
const SKILL_TABS = [ [ "243", "attack" ], [ "244", "buff" ] ] as const;
// The acquired grid has 40 CIFSlotWithHelpEx cells in five rows.
const ACQUIRED_FIRST = 116, ACQUIRED_CELLS = 40;
// The skills-to-use grid has 24 cells in three rows.
const USE_FIRST = 160, USE_CELLS = 24;
const SKILL_COLUMNS = 8;
// Each grid's CIFLattice frame doubles as the wheel zone (v1.150's
// wheel:acquired / wheel:use ids, which the scroll route reads).
const ACQUIRED_ZONE = "42", USE_ZONE = "49";
// The grids' scroll bars: 21 acquired, 37 skills-to-use.
const ACQUIRED_SCROLL = "21", USE_SCROLL = "37";
// Weapon / Shield: the 32x32 slots 17 / 18 inside the 48x48 frames
// 51 / 54; the captions 50 / 56 are keyed and the layout draws them.
const GEAR_SLOTS = [
	[ "17", "weapon" ],
	[ "18", "shield" ]
] as const;
// macro_3.2dt: five rows, each an option group and a check. The group
// bytes follow MACRO_HUNT_GROUPS (0, 2, 4, 5, 7); the checks match by
// their captions' meaning (byte 3 Energy of Life, byte 6 the potion
// return, byte 8 Auto-Pickup).
const HUNT_ROWS = [
	{ row: "713/97/57", combo: 51, check: -1 },
	{ row: "713/97/58", combo: 52, check: 3 },
	{ row: "713/97/59", combo: 53, check: 8 },
	{ row: "713/97/60", combo: 54, check: HUNT_BYTE_POTION_EMPTY },
	{ row: "713/97/61", combo: 55, check: -1 }
] as const;
// Port-only: replace the previously unused right halves with the browser
// preferences. They do not consume a byte in the native hunt settings.
const HUNT_PREFERENCE_ROWS: Readonly<Record<string, MacroHuntPreference | undefined>> = {
	"713/97/57": "macroStayInCenter",
	"713/97/61": "macroMunitionReturn"
};
const HUNT_GROUP = "20", HUNT_RIGHT = "40", HUNT_CHECK = 44;
// The page's own label tab 46 and its hidden scroll bar (five rows fit).
const HUNT_TAB = "46", HUNT_SCROLL = "713/100";
const HUNT_HEADER_GAP = 6;
const HUNT_HEADER_PRIORITY_SHARE = 0.6;
const HUNT_DROPDOWN_HEIGHT = 22;
const HUNT_LABEL = "/25";
const HUNT_CHOICE_ACTIVE: UiQuad["color"] = [ .10, .25, .31, 1 ];
const HUNT_CHOICE_HOVER: UiQuad["color"] = [ .27, .21, .12, 1 ];
const HUNT_CHOICE_GOLD: UiQuad["color"] = [ 1, .84, .48, 1 ];
// chatScrollbar draws its arrows a 16 pixel track end above and below.
const SCROLL_ARROW = 16;

// Each decoded layout owns one ordering, retained only while it remains live.
const gridOrders = new WeakMap<ResLayout, { acquired: readonly string[]; use: readonly string[]; }>();

/*
================
gridCells

Sort by y into eight-cell rows before sorting each row by x. Grouping the
row first tolerates the one- and two-pixel offsets in the authored cells.
================
*/
function gridCells( layout: ResLayout, first: number, count: number ): string[] {
	const cells = Array.from( { length: count }, ( _, i ) => layout.controls[String( first + i )]! );
	cells.sort( ( a, b ) => a.rect[1] - b.rect[1] );
	const keys: string[] = [];
	for ( let i = 0; i < cells.length; i += SKILL_COLUMNS ) {
		const row = cells.slice( i, i + SKILL_COLUMNS );
		row.sort( ( a, b ) => a.rect[0] - b.rect[0] );
		for ( const cell of row ) keys.push( cell.key );
	}
	return keys;
}

/*
================
gridOrder
================
*/
function gridOrder( layout: ResLayout ) {
	const cached = gridOrders.get( layout );
	if ( cached ) return cached;
	const order = {
		acquired: gridCells( layout, ACQUIRED_FIRST, ACQUIRED_CELLS ),
		use: gridCells( layout, USE_FIRST, USE_CELLS )
	};
	gridOrders.set( layout, order );
	return order;
}

/*
================
drawV1696SkillPage

macro_2.2dt: the Attack / Buff sub-tabs, the acquired grid with its
scroll bar and wheel zone, the Weapon / Shield slots, and the
skills-to-use grid — everything the v1.150 skillTab shows, at the
authored positions.
================
*/
export function drawV1696SkillPage( view: MacroView, draft: MacroSettings ) {
	const win = view.window;
	for ( const [key, page] of SKILL_TABS ) {
		win.setChecked( key, view.input.hud.skillPage === page );
		win.setId( key, MACRO_ID + "skill-page:" + page );
		caption( view, key, view.input.copy( win.control( key )!.textKey ) );
	}
	acquiredGrid( view, draft );
	useGrid( view, draft );
	for ( const [key, kind] of GEAR_SLOTS ) gearSlot( view, draft, key, kind );
}

/*
================
acquiredGrid

The learned skills the tab offers, 8 columns by 5 rows. A bound or
mis-paged skill draws its icon with no click control, as the v1.150
grid does.
================
*/
function acquiredGrid( view: MacroView, draft: MacroSettings ) {
	const acquired = view.input.acquired;
	const rows = ACQUIRED_CELLS / SKILL_COLUMNS;
	const totalRows = Math.max( 1, Math.ceil( acquired.length / SKILL_COLUMNS ) );
	const max = Math.max( 0, totalRows - rows );
	const scroll = Math.min( view.input.hud.acquiredScroll, max );
	const origin = scroll * SKILL_COLUMNS;
	const cells = gridOrder( view.window.layout ).acquired;
	wheelZone( view, placedRect( view, ACQUIRED_ZONE ), "acquired", max );
	for ( let i = 0; i < ACQUIRED_CELLS; i++ ) {
		const skill = acquired[origin + i];
		if ( !skill ) continue;
		const blocked = macroSkillBound( draft, skill, view.input.skillIndex ) ||
			!macroSkillFitsPage( skill, view.input.hud.skillPage );
		skillCell( view, cells[i]!, skill.id, skill.name, skill.icon, !blocked );
	}
	scrollBar( view, ACQUIRED_SCROLL, "acquired-scroll", totalRows, rows, scroll, max );
}

/*
================
useGrid

The active page's bound skills, 8 columns by 3 rows; the ids carry the
list index so the v1.150 removal route is unchanged.
================
*/
function useGrid( view: MacroView, draft: MacroSettings ) {
	const page = view.input.hud.skillPage;
	const list = page === "attack" ? draft.attack : draft.buff;
	const rows = USE_CELLS / SKILL_COLUMNS;
	const totalRows = Math.max( 1, Math.ceil( MACRO_SKILL_GRID / SKILL_COLUMNS ) );
	const max = Math.max( 0, totalRows - rows );
	const scroll = Math.min( view.input.hud.skillScroll, max );
	const origin = scroll * SKILL_COLUMNS;
	const cells = gridOrder( view.window.layout ).use;
	wheelZone( view, placedRect( view, USE_ZONE ), "use", max );
	for ( let i = 0; i < USE_CELLS; i++ ) {
		const index = origin + i;
		if ( index >= MACRO_SKILL_GRID ) break;
		const entry = list[index];
		if ( !entry && !view.input.skillEditor ) continue;
		useCell( view, cells[i]!, page, index, entry );
	}
	scrollBar( view, USE_SCROLL, "skill-scroll", totalRows, rows, scroll, max );
}

/*
================
resolveIcon

Use the UI owner's cached resolver for both skill and gear icons.
================
*/
function resolveIcon( view: MacroView, icon: string | undefined ): string | null {
	return view.input.iconPath( icon );
}

/*
================
skillCell

One acquired cell: the icon over the authored slot, a click control when
the skill is offered.
================
*/
function skillCell(
	view: MacroView,
	key: string,
	id: number,
	name: string,
	icon: string | undefined,
	offered: boolean
) {
	const r = placedRect( view, key );
	const path = resolveIcon( view, icon );
	if ( path ) {
		view.frame.paths.push( path );
		if ( view.frame.resources.has( path ) ) {
			view.frame.quads.push( {
				rect: r,
				texture: path,
				uv: [ 0, 0, 1, 1 ],
				color: view.frame.white,
				clip: view.frame.full
			} );
		}
	}
	if ( !offered && !view.input.skillEditor ) return;
	view.frame.controls.push( {
		id: MACRO_ID + (offered ? "skill-add:" : "skill-info:") + id,
		label: name,
		kind: offered ? "button" : "region",
		rect: r
	} );
}

/*
================
useCell

One bound slot: the icon and the v1.150 removal id.
================
*/
function useCell(
	view: MacroView,
	key: string,
	page: "attack" | "buff",
	index: number,
	entry: MacroSettings["attack"][number] | undefined
) {
	const r = placedRect( view, key );
	const skill = entry && view.input.skillIndex?.get( entry.skill );
	const path = resolveIcon( view, skill?.icon );
	if ( path ) {
		view.frame.paths.push( path );
		if ( view.frame.resources.has( path ) ) {
			view.frame.quads.push( {
				rect: r,
				texture: path,
				uv: [ 0, 0, 1, 1 ],
				color: view.frame.white,
				clip: view.frame.full
			} );
		}
	}
	view.frame.controls.push( {
		id: `${MACRO_ID}${entry ? "skill-remove" : "skill-empty"}:${page}:${index}`,
		label: entry ? skill?.name ?? `#${entry.skill}` : "",
		kind: entry ? "button" : "region",
		rect: r,
		draggable: entry ? view.input.skillEditor : undefined
	} );
}

/*
================
gearSlot

Weapon / Shield: the current page's bound item and drag-and-drop id.
================
*/
function gearSlot( view: MacroView, draft: MacroSettings, key: string, kind: MacroGearKind ) {
	const held = macroGearItem( draft, view.input.hud.skillPage, kind, view.input.inventory );
	const word = view.input.copy( kind === "weapon" ? "UIIT_PORT_MACRO_WEAPON" : "UIIT_PORT_MACRO_SHIELD" );
	const r = placedRect( view, key );
	const path = held ? resolveIcon( view, held.icon ) : null;
	if ( path ) {
		view.frame.paths.push( path );
		if ( view.frame.resources.has( path ) ) {
			view.frame.quads.push( {
				rect: r,
				texture: path,
				uv: [ 0, 0, 1, 1 ],
				color: view.frame.white,
				clip: view.frame.full
			} );
		}
	}
	view.frame.controls.push( {
		id: MACRO_ID + "gear:" + kind,
		label: held?.name ?? `Drop a ${word.toLowerCase()} from the inventory`,
		kind: "button",
		rect: r,
		draggable: !!held
	} );
}

/*
================
wheelZone

The invisible hit target the scroll route reads (the v1.150 wheel ids).
================
*/
function wheelZone( view: MacroView, rect: UiRect, zone: string, limit: number ) {
	view.frame.controls.push( {
		id: MACRO_ID + "wheel:" + zone,
		label: "",
		kind: "region",
		rect,
		wheelLimit: limit
	} );
}

/*
================
scrollBar

The authored bar's art (chatScrollbar), its up / down arrows mapped onto
the v1.150 stepper ids. The thumb has no v1.150 drag route, so it is
dropped; an arrow that cannot scroll farther is omitted, as v1.150 did.
================
*/
function scrollBar(
	view: MacroView,
	key: string,
	name: "acquired-scroll" | "skill-scroll",
	totalRows: number,
	rows: number,
	scroll: number,
	max: number
) {
	if ( max <= 0 ) return;
	const zone = name === "acquired-scroll" ? "acquired" : "use";
	const r = placedRect( view, key );
	const bar = chatScrollbar(
		name,
		[ r[0], r[1] + SCROLL_ARROW, r[2], Math.max( 0, r[3] - 2 * SCROLL_ARROW ) ],
		totalRows,
		rows,
		totalRows - rows - scroll,
		view.frame.resources.size,
		view.frame.full,
		view.frame.hover,
		view.frame.pressed
	);
	view.frame.paths.push( ...bar.paths );
	view.frame.quads.push( ...bar.quads );
	// The authored rect ends before the painted down cap. Include the full
	// scrollbar footprint before filtering out arrows that cannot be clicked.
	let [left, top, right, bottom] = [ r[0], r[1], r[0] + r[2], r[1] + r[3] ];
	for ( const { rect: [x, y, w, h] } of bar.controls ) {
		left = Math.min( left, x );
		top = Math.min( top, y );
		right = Math.max( right, x + w );
		bottom = Math.max( bottom, y + h );
	}
	wheelZone( view, [ left, top, right - left, bottom - top ], `${zone}:bar`, max );
	const ids = verticalScrollIds( name );
	for ( const control of bar.controls ) {
		const delta = control.id === ids.up ? -1 : control.id === ids.down ? 1 : 0;
		if ( !delta || (delta < 0 ? scroll <= 0 : scroll >= max) ) continue;
		view.frame.controls.push( { ...control, id: MACRO_ID + name + ":" + delta } );
	}
}

/*
================
drawV1696HuntPage

macro_3.2dt: five rows, each an option group's combo box and, where the
port has a byte for it, a check. The page's own label tab reads as the
chosen page (inference: the lone authored tab shows lit), and the scroll
bar stays hidden — the five rows fit.
================
*/
export function drawV1696HuntPage( view: MacroView, draft: MacroSettings, paint: MacroPaint ) {
	const win = view.window;
	win.setChecked( HUNT_TAB, true );
	caption( view, HUNT_TAB, view.input.copy( win.control( HUNT_TAB )!.textKey ) );
	win.hide( HUNT_SCROLL );
	const preferences = { ...view.input.huntPreferences, ...view.input.hud.huntPreferenceDraft };
	const choices = macroHuntDropdownRows( preferences, draft.hunt );
	const priority = choices[HUNT_ROWS.length];
	const header = huntHeader( view, paint, priority );
	const rects: UiRect[] = [];
	for ( const [i, row] of HUNT_ROWS.entries() ) {
		rects.push( huntRow( view, draft, row, choices[i]! ) );
		const key = HUNT_PREFERENCE_ROWS[row.row];
		if ( key && !authoredPreference( view, row.row, key, preferences[key] ) ) {
			drawMacroHuntPreference( view.frame, paint, view.input, {
				key,
				rect: huntPreferenceRect( view, row, key )
			}, view.input.copy );
		}
	}
	if ( !preferences.macroHuntDropdowns ) return;
	if ( header ) rects.push( header );
	const open = choices.findIndex( row => row.key === view.input.hud.huntMenu );
	if ( open < 0 ) return;
	drawHuntList(
		choices[open]!,
		rects[open]!,
		view.rect,
		HUNT_DROPDOWN_HEIGHT,
		r => paint.rect( view.frame, { r, color: HUNT_LIST_BACKING } ),
		( id, key, rect ) => {
			const selected = key === choices[open]!.choice;
			const hover = view.frame.hover === id;
			const label = view.input.copy( key );
			if ( selected || hover ) {
				paint.rect( view.frame, { r: rect, color: hover ? HUNT_CHOICE_HOVER : HUNT_CHOICE_ACTIVE } );
			}
			view.frame.quads.push( ...view.frame.text.quads(
				label,
				rect,
				rect,
				selected || hover ? HUNT_CHOICE_GOLD : view.frame.white,
				{ hAlign: 1, vAlign: 1 }
			) );
			view.frame.controls.push( { id, label, kind: "button", rect, selected } );
		}
	);
}

/*
================
authoredPreference

Use the whole right-hand group when the layout supplies a label and a check.
A checkbox-sized rectangle alone has no room for its caption.
================
*/
function authoredPreference( view: MacroView, row: string, key: MacroHuntPreference, checked: boolean ) {
	const win = view.window, right = row + "/" + HUNT_RIGHT;
	const check = right + "/" + HUNT_CHECK;
	if ( !win.control( check ) || !win.control( right + HUNT_LABEL ) ) return false;
	const label = view.input.copy( MACRO_HUNT_PREFERENCES.find( item => item.key === key )!.caption );
	win.show( right );
	win.setText( right + HUNT_LABEL, label );
	win.setLabel( check, label );
	win.setId( check, MACRO_HUNT_PREFERENCE_ID + key );
	win.setChecked( check, checked );
	return true;
}

/*
================
huntPreferenceRect

Place the ammo check at the authored row pitch, aligned to the HP/MP
check above it even when the last right-hand group has no check child.
================
*/
function huntPreferenceRect( view: MacroView, row: (typeof HUNT_ROWS)[number], key: MacroHuntPreference ): UiRect {
	const win = view.window;
	const right = placedRect( view, row.row + "/" + HUNT_RIGHT );
	const combo = placedRect( view, childKey( win, row.row + "/" + HUNT_GROUP, row.combo ) );
	if ( key !== "macroMunitionReturn" ) return [ right[0], combo[1], right[2], combo[3] ];
	const potion = HUNT_ROWS.find( entry => entry.check === HUNT_BYTE_POTION_EMPTY )!;
	const check = placedRect( view, childKey( win, potion.row + "/" + HUNT_RIGHT, HUNT_CHECK ) );
	const anchor = placedRect( view, childKey( win, potion.row + "/" + HUNT_GROUP, potion.combo ) );
	return [ check[0], check[1] + combo[1] - anchor[1], right[0] + right[2] - check[0], check[3] ];
}

/*
================
huntRow

Keep the authored combo and its right-hand check in their original slots.
================
*/
function huntRow(
	view: MacroView,
	draft: MacroSettings,
	row: (typeof HUNT_ROWS)[number],
	group: MacroHuntDropdownRow
) {
	const win = view.window;
	const groupKey = row.row + "/" + HUNT_GROUP;
	const rightKey = row.row + "/" + HUNT_RIGHT;
	if ( row.check < 0 ) {
		win.hide( rightKey );
	} else {
		const check = childKey( win, rightKey, HUNT_CHECK );
		win.show( rightKey );
		win.setId( check, MACRO_ID + "hunt-check:" + row.check );
		win.setChecked( check, (draft.hunt[row.check] ?? 0) !== 0 );
		const label = view.input.copy( MACRO_HUNT_CHECKS.find( entry => entry.byte === row.check )!.caption );
		win.setLabel( check, label );
		// The shipped text for rows 59/60 is reversed relative to their bound bytes.
		if ( win.control( rightKey + HUNT_LABEL ) ) win.setText( rightKey + HUNT_LABEL, label );
	}
	const r = placedRect( view, childKey( win, groupKey, row.combo ) );
	huntSelector( view, r, group );
	return r;
}

/*
================
huntHeader

The space to the right of the page's label tab is free in the authored
layout. Use it without replacing the native potion or other checks.
================
*/
function huntHeader( view: MacroView, paint: MacroPaint, priority?: MacroHuntDropdownRow ) {
	const [x, y, width, height] = placedRect( view, HUNT_TAB );
	const left = x + width + HUNT_HEADER_GAP;
	const available = view.rect[0] + view.rect[2] - left - HUNT_HEADER_GAP;
	const priorityWidth = priority ? Math.floor( available * HUNT_HEADER_PRIORITY_SHARE ) : 0;
	const rect: UiRect = [ left, y, priorityWidth, height ];
	if ( priority ) huntSelector( view, rect, priority );
	const offset = priorityWidth + (priorityWidth ? HUNT_HEADER_GAP : 0);
	drawMacroHuntPreference( view.frame, paint, view.input, {
		key: "macroDotLimit",
		rect: [ left + offset, y, available - offset, height ]
	}, view.input.copy );
	return priority ? rect : undefined;
}

/*
================
huntSelector
================
*/
function huntSelector( view: MacroView, rect: UiRect, row: MacroHuntDropdownRow ) {
	const dropdowns = view.input.huntPreferences.macroHuntDropdowns;
	const id = huntSelectorId( row.key, dropdowns );
	const copy = view.input.copy;
	const label = dropdowns ? copy( row.caption ) + ": " + copy( row.choice ) : copy( row.caption );
	const choice = row.key === "macroMonsterPriority" ?
		tooltipFormat( copy( "UIIT_PORT_MACRO_HUNT_PRIORITY_VALUE" ), copy( row.choice ) ) :
		copy( row.choice );
	huntCombo( view, rect, id, label, choice );
}

/*
================
huntCombo
================
*/
function huntCombo( view: MacroView, r: UiRect, id: string, label: string, choice: string ) {
	const chrome = comboBoxChrome(
		r,
		view.frame.resources.size,
		view.frame.full,
		view.frame.pressed === id ? 2 : view.frame.hover === id ? 1 : 0
	);
	view.frame.paths.push( ...chrome.paths );
	view.frame.quads.push( ...chrome.quads );
	view.frame.quads.push(
		...view.frame.text.quads( choice, chrome.textRect, r, view.frame.white, { hAlign: 1, vAlign: 1 } )
	);
	view.frame.controls.push( { id, label, kind: "button", rect: r } );
}
