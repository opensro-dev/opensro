/*
===========================================================================

gacha-select-window.ts - draws the Magic POP selection window

CIFGhachaSelectWnd (ifghacha.txt section GhachaSelect, window 600, and
ifghachaselectwnd.txt; gacha-select-layout.ts): Class, Type and Degree
combo boxes over the published tree, and Start, which needs the first two
chosen (0xA75A30). Its close closes the machine (0xA75F90). gacha-hud.ts
keeps the choice and ui.ts takes the clicks.

===========================================================================
*/
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import type { GachaSelectBoxes } from "@/engine/foundation/gameplay/gacha-pool";
import {
	GACHA_SELECT_CAPTION_IDS,
	GACHA_SELECT_START_ID,
	gachaSelectRoot
} from "@/engine/foundation/ui/gacha-select-layout";
import type { PanelCloseId } from "@/engine/foundation/ui/panels";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { drawComboPopupList } from "./combo-popup-list";
import {
	GACHA_SELECT_COMBO_CLASS,
	GACHA_SELECT_COMBO_ROWS,
	gachaSelectCombos,
	type GachaSelectState
} from "./gacha-hud";
import { type GachaPaint, gachaWindowOrigin } from "./gacha-window";

const COMBO_BOX = "CIFComboBox";
const COMBO_PREFIX = "gacha-select";
// The line asking to choose an item, whose place the two port-only country
// buttons take.
const CHOOSE_LINE_ID = 604;
const COUNTRIES = [
	{ id: "gacha-china", label: "China", target: 0, x: 57 },
	{ id: "gacha-europe", label: "Europe", target: 1, x: 163 }
] as const;
const COUNTRY_TOP = 44;
const COUNTRY_WIDTH = 99;

/*
================
GachaSelectView

One frame of the window: boxes are what the choice so far offers, target the
country shown, and countryChoice whether the shard lets a player pick it.
================
*/
export interface GachaSelectView {
	readonly layout: AuthoredLayout;
	readonly closeId: PanelCloseId;
	readonly boxes: GachaSelectBoxes & {
		readonly target: number | undefined;
		readonly countryChoice: boolean | undefined;
	};
	readonly select: GachaSelectState;
	readonly lineHeight: number;
}

type Combo = ReturnType<typeof gachaSelectCombos>[number];

// The window being drawn, at its place on the screen.
interface SelectPage {
	readonly frame: UiAuthoredFrame;
	readonly draw: GachaPaint;
	readonly view: GachaSelectView;
	readonly combos: readonly Combo[];
	readonly px: number;
	readonly py: number;
}

/*
================
selectCombos

The three boxes with their entries in the player's language.
================
*/
function selectCombos( frame: UiAuthoredFrame, { boxes, select }: GachaSelectView ) {
	return gachaSelectCombos( boxes.degrees, select, {
		choose: frame.copy( "UIIT_CTL_WARENETWORK_SCAN_SELECT" ),
		degreeWord: frame.copy( "UIIT_STT_CLASS" ),
		none: frame.copy( "UIIT_CTL_WARENETWORK_SCAN_END" ),
		groups: boxes.groups.map( group => frame.copy( group.label ) ),
		subs: boxes.subs.map( sub => frame.copy( sub.label ) )
	} );
}

/*
================
drawCombo

One closed box, named by the caption beside it.
================
*/
function drawCombo( { frame, draw, view, px, py }: SelectPage, node: AuthoredControl, combo: Combo ) {
	const caption = GACHA_SELECT_CAPTION_IDS[combo.id - GACHA_SELECT_COMBO_CLASS]!;
	draw.comboBox( frame, {
		r: authoredRect( node, px, py ),
		id: "gacha-select-combo:" + combo.id,
		label: frame.copy( Object.values( view.layout ).find( row => row.id === caption )!.text ),
		value: combo.entries[combo.index] ?? combo.entries[0]!,
		disabled: combo.disabled
	} );
}

/*
================
drawCountries

Port-only. Only filter the server-published catalogue.
================
*/
function drawCountries( { frame, draw, view, px, py }: SelectPage ) {
	for ( const { id, label, target, x } of COUNTRIES ) {
		const selected = view.boxes.target === target;
		draw.button( frame, { id, value: label, x: px + x, y: py + COUNTRY_TOP, width: COUNTRY_WIDTH, selected } );
	}
}

/*
================
drawControl
================
*/
function drawControl( page: SelectPage, node: AuthoredControl ) {
	const { frame, draw, view, px, py } = page;
	const combo = node.type === COMBO_BOX && page.combos.find( row => row.id === node.id );
	if ( combo ) return drawCombo( page, node, combo );
	if ( view.boxes.countryChoice && node.id === CHOOSE_LINE_ID ) return drawCountries( page );
	if ( node.id !== GACHA_SELECT_START_ID ) return draw.authoredChrome( frame, { node, ox: px, oy: py } );
	draw.authoredLabeledButton( frame, {
		node,
		ox: px,
		oy: py,
		id: "gacha-select-start",
		caption: frame.copy( node.text ),
		disabled: !view.boxes.filter
	} );
}

/*
================
drawOpenCombo

The open box's list over the rest. Returns its scroll range, or null while
every box is closed.
================
*/
function drawOpenCombo( { frame, view, combos, px, py }: SelectPage ) {
	const { select, layout, lineHeight } = view;
	const open = combos.find( row => row.id === select.combo && !row.disabled );
	if ( !open ) return null;
	return drawComboPopupList( frame, {
		anchor: authoredRect( Object.values( layout ).find( node => node.id === open.id )!, px, py ),
		entries: open.entries,
		rows: GACHA_SELECT_COMBO_ROWS,
		first: select.comboFirst,
		prefix: COMBO_PREFIX,
		lineHeight
	} );
}

/*
================
drawGachaSelectWindow

Returns the open list's scroll range, or null while every box is closed.
================
*/
export function drawGachaSelectWindow( frame: UiAuthoredFrame, draw: GachaPaint, view: GachaSelectView ) {
	const root = gachaSelectRoot(), mark = draw.beginWindow( frame );
	const [px, py] = gachaWindowOrigin( frame, draw, root );
	const page = { frame, draw, view, combos: selectCombos( frame, view ), px, py };
	draw.nativeFrame( frame, { node: root, px, py, caption: "", closeId: view.closeId } );
	for ( const node of authoredPaintOrder( view.layout ) ) drawControl( page, node );
	const range = drawOpenCombo( page );
	draw.endWindow( frame, mark, "service:Magic Pang" );
	return range;
}
