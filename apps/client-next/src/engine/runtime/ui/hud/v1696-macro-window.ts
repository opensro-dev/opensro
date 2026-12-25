/*
===========================================================================

v1696-macro-window.ts - the SRO Macro menu and options shell, later skin

Port-only, not native (v1.696 interface, #5118): with the Experimental
v1.696 interface row on, the macro menu (macro_start.2dt, loaded at
0xcfca30) and the options shell (macro_1.2dt, also 0xcfca30) draw from
their published layouts instead of the port's own chrome. Every click
keeps the v1.150 ids (hud/sro-macro-hud.ts owns the grammar), so the
routes, commands and wire are unchanged; the skill and hunt pages are
v1696-macro-pages.ts (v1.696 0xdb1470 loads both under the options
window and moves each onto the potion page control's position).

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { guideTokens } from "@/engine/foundation/ui/guide-content";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	MACRO_HUNT,
	MACRO_POTION,
	MACRO_SKILL,
	macroAvailable,
	macroOn,
	potionRowOn,
	potionSlot,
	type MacroSettings
} from "@/engine/foundation/gameplay/sro-macro";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { ResLayoutWindow } from "../res-layout/res-layout";
import {
	MACRO_ID,
	MACRO_PERCENT_DEFAULT,
	MACRO_PERCENT_MAX,
	MACRO_PERCENT_MIN,
	MACRO_POTION_ROWS
} from "./sro-macro-hud";
import { type MacroPaint, type MacroWindowView, drawPotionSliders, penOf } from "./sro-macro-window";
import type { V1696Windows } from "./v1696-windows";
import { drawV1696HuntPage, drawV1696SkillPage } from "./v1696-macro-pages";

const DISABLED_TINT: readonly [number, number, number, number] = [ .5, .5, .5, 1 ];
// macro_start.2dt: one CNIFMacroMenuSlot row per section, potion first.
const MENU_ROWS = [
	{ kind: MACRO_POTION, key: "21", icon: "potion" },
	{ kind: MACRO_SKILL, key: "22", icon: "skill" },
	{ kind: MACRO_HUNT, key: "23", icon: "hunting" }
] as const;
// Every menu row: the caption 6, the Options button 8, the icon slot 10.
const ROW_CAPTION = "6", ROW_OPTION = "8", ROW_ICON = "10";
// The icon slot's art (macro_icon_*; _on while the section runs).
const MACRO_ICON_ART = "interface/macro/macro_icon_";
// macro_1.2dt: the three section tabs 5..7, Save 3, Cancel 4, the keyed
// description 11 and the potion page 95.
const OPTION_TABS = [
	{ kind: MACRO_POTION, key: "5" },
	{ kind: MACRO_SKILL, key: "6" },
	{ kind: MACRO_HUNT, key: "7" }
] as const;
const OPTION_HEADING = "10";
const OPTION_SAVE = "3", OPTION_CANCEL = "4", OPTION_PAGE = "95", OPTION_DESCRIPTION = "11";
// The potion page: character / pet sub-tabs over two authored contents.
const POTION_TABS = [ [ "95/14", "character" ], [ "95/15", "pet" ] ] as const;
const POTION_CONTENT: Readonly<Record<"character" | "pet", string>> = {
	character: "95/71",
	pet: "95/72"
};
// 95/72 is authored off-window (x 766, y 105). Inference: the pet content
// draws over the character content's spot (46, 320), as the grant panel did.
const PET_SHIFT: readonly [number, number] = [ 46 - 766, 320 - 105 ];
// The potion page's rows by MACRO_POTION_ROWS slot, in authored order (the
// same hypothesis as MACRO_POTION_ROWS).
const CHARACTER_ROWS = [
	[ "95/71/103", 0 ],
	[ "95/71/104", 1 ],
	[ "95/71/105/61", 2 ],
	[ "95/71/105/62", 3 ]
] as const;
const PET_ROWS = [
	[ "95/72/103", 4 ],
	[ "95/72/104", 5 ],
	[ "95/72/105/80", 6 ],
	[ "95/72/105/81", 7 ],
	[ "95/72/105/82", 8 ]
] as const;
// The published layout places the last three pet rows' controls directly
// under the root, despite their positions inside the rows. Keep their
// explicit keys together so their art and hit targets follow the pet page.
const PET_ORPHANS = [
	{ check: "22", item: "17", caption: "46", frame: "16" },
	{ check: "22@58", item: "17@60", caption: "46@59", frame: "16@57" },
	{ check: "22@63", item: "17@65", caption: "46@64", frame: "16@62" }
] as const;
// One potion row's children: the check 22, the 48x48 item frame 16, the
// 32x32 CNIFMacroAutoPotionSlot 17, the caption 46, the slider 23 (a type
// 19 CNIFSlideCtrl over re_selectbar), the figure box 47 and number 50.
const ROW_CHECK = 22, ROW_ITEM = 17, ROW_CAPTION_ID = 46, PET_HUNGRY_CAPTION_ID = 47, ROW_SLIDER = 23, ROW_NUMBER = 50;
// The slider's thumb is the v1.150 port's com_scroll_button art.
const SLIDER_THUMB = nativeImage( "Media/interface/ifcommon/com_scroll_button.ddj" );
const SLIDER_INSET = 20, THUMB_SIZE = 16;

/*
================
V1696MacroInput

The v1.150 view's state plus the later windows and the keyed copy.
================
*/
export interface V1696MacroInput extends MacroWindowView {
	readonly windows: V1696Windows;
	readonly copy: ( key: string ) => string;
}

/*
================
MacroView

One window, the placed rect it draws at, and the frame it draws into.
================
*/
export interface MacroView {
	readonly frame: UiAuthoredFrame;
	readonly input: V1696MacroInput;
	readonly window: ResLayoutWindow;
	readonly rect: UiRect;
}

/*
================
childKey

Rows repeat child ids; resolve one inside its own row.
================
*/
export function childKey( window: ResLayoutWindow, parent: string, id: number ): string {
	return window.control( parent )!.children.find( key => window.control( key )?.id === id )!;
}

/*
================
placedRect

A control's screen rect: authored absolute, offset to the window's placed
origin, plus the owner's shift for a page authored off-window.
================
*/
export function placedRect(
	view: MacroView,
	key: string,
	shift: readonly [number, number] = [ 0, 0 ]
): UiRect {
	const r = view.window.control( key )!.rect, root = view.window.layout.root.rect;
	return [ view.rect[0] + r[0] - root[0] + shift[0], view.rect[1] + r[1] - root[1] + shift[1], r[2], r[3] ];
}

/*
================
interaction

The control is registered here, not through the layout's id, so its
disabled and selected semantics survive the layout's hit box.
================
*/
export function interaction(
	view: MacroView,
	key: string,
	id: string,
	label: string,
	options: { readonly disabled?: boolean; readonly selected?: boolean; readonly draggable?: boolean; } = {}
) {
	view.frame.controls.push( {
		id,
		label,
		rect: placedRect( view, key ),
		kind: "button",
		disabled: options.disabled,
		selected: options.selected,
		draggable: options.draggable
	} );
	view.window.setStates( key, {
		focus: !options.disabled && view.frame.hover === id,
		press: !options.disabled && view.frame.pressed === id && view.frame.hover === id
	} );
	view.window.setTint( key, options.disabled ? DISABLED_TINT : null );
}

/*
================
caption

The layout renderer draws control art; the owner draws the words.
================
*/
export function caption( view: MacroView, key: string, label: string ) {
	const r = placedRect( view, key );
	view.frame.quads.push(
		...view.frame.text.quads( label, r, view.frame.full, view.frame.white, {
			hAlign: 1,
			vAlign: 1,
			overflow: "clip"
		} )
	);
}

/*
================
drawV1696Macro

The menu and the options window under the later skin. False while the
skin is off or a needed layout is still loading; the caller then draws
the v1.150 window for this frame.
================
*/
export function drawV1696Macro( frame: UiAuthoredFrame, paint: MacroPaint, input: V1696MacroInput ): boolean {
	// Port-only, not native (v1.696 interface, #5118): the later windows
	// are optional; a missing layout keeps the v1.150 chrome.
	if ( input.hud.window === "menu" ) return drawMenu( frame, paint, input );
	if ( input.hud.window === "options" && input.hud.draft ) {
		return drawOptions( frame, paint, input, input.hud.draft );
	}
	return false;
}

/*
================
drawMenu

macro_start.2dt (0xcfca30): three CNIFMacroMenuSlot rows. An unavailable
section disables its Options button and switch icon and tints them dim.
================
*/
function drawMenu( frame: UiAuthoredFrame, paint: MacroPaint, input: V1696MacroInput ): boolean {
	// Request the option shell and both grids with the launcher. Sequential
	// requests can move a skill between pointer down and drop.
	input.windows.layout( "macro_1" );
	input.windows.layout( "macro_2" );
	input.windows.layout( "macro_3" );
	const window = input.windows.window( "macro_start" );
	if ( !window ) return false;
	const admission = paint.beginWindow( frame );
	const rect = input.windows.place( frame, "v1696-macro-menu", window.layout );
	const view: MacroView = { frame, input, window, rect };
	window.setText( window.layout.root.key, input.copy( window.control( window.layout.root.key )!.textKey ) );
	const quadStart = frame.quads.length, pathStart = frame.paths.length, controlStart = frame.controls.length;
	for ( const row of MENU_ROWS ) menuRow( view, row );
	const foregroundQuads = frame.quads.splice( quadStart );
	const foregroundPaths = frame.paths.splice( pathStart );
	const foregroundControls = frame.controls.splice( controlStart );
	window.draw( frame, rect[0], rect[1] );
	frame.quads.push( ...foregroundQuads );
	frame.paths.push( ...foregroundPaths );
	frame.controls.push( ...foregroundControls );
	for ( const row of MENU_ROWS ) {
		caption( view, row.key + "/" + ROW_OPTION, input.copy( "UIIT_STT_SRO_MACRO_OPTION" ) );
	}
	paint.closeButton( frame, rect[0] + rect[2] - 19, rect[1] + 2, "sro-macro-close" );
	paint.endWindow( frame, admission, "sro-macro" );
	return true;
}

/*
================
menuRow

One section row: the icon slot carries the section's switch. Inference:
v1.696 has no separate ON / OFF button, so the icon's own slot clicks the
switch; the layout's macro_icon_*_on / _off art shows the state.
================
*/
function menuRow( view: MacroView, row: (typeof MENU_ROWS)[number] ) {
	const available = macroAvailable( view.input.live, row.kind );
	const name = view.input.copy( view.window.control( row.key + "/" + ROW_CAPTION )!.textKey );
	view.window.setImage(
		row.key + "/" + ROW_ICON,
		MACRO_ICON_ART + row.icon + "_" + (macroOn( view.input.live, row.kind ) ? "on" : "off") + ".ddj"
	);
	interaction( view, row.key + "/" + ROW_ICON, MACRO_ID + "switch:" + row.kind, name, {
		disabled: !available
	} );
	interaction( view, row.key + "/" + ROW_OPTION, MACRO_ID + "options:" + row.kind, name, {
		disabled: !available
	} );
}

/*
================
drawOptions

macro_1.2dt (0xcfca30): the section tabs over the draft, then Save and
Cancel. The skill and hunt pages are separate layouts moved onto the
potion page control's spot (0xdb1470), so their top-left is the shell's
control 95 top-left.
================
*/
function drawOptions(
	frame: UiAuthoredFrame,
	paint: MacroPaint,
	input: V1696MacroInput,
	draft: MacroSettings
): boolean {
	const shell = input.windows.window( "macro_1" );
	if ( !shell ) return false;
	const tab = input.hud.tab;
	const pageName = tab === MACRO_SKILL ? "macro_2" : tab === MACRO_HUNT ? "macro_3" : "";
	const page = pageName ? input.windows.window( pageName ) : null;
	if ( pageName && !page ) return false;
	const admission = paint.beginWindow( frame );
	// Keep the gear source slots in the inventory visible while editing the options.
	const rect = input.windows.place( frame, "v1696-macro-options", shell.layout, "left" );
	const view: MacroView = { frame, input, window: shell, rect };
	configureShell( view );
	const pageRect: UiRect = [
		rect[0] + shell.control( OPTION_PAGE )!.rect[0] - shell.layout.root.rect[0],
		rect[1] + shell.control( OPTION_PAGE )!.rect[1] - shell.layout.root.rect[1],
		page ? page.layout.root.rect[2] : 0,
		page ? page.layout.root.rect[3] : 0
	];
	const pageView = page ? { frame, input, window: page, rect: pageRect } : null;
	const quadStart = frame.quads.length, pathStart = frame.paths.length, controlStart = frame.controls.length;
	shellContent( view );
	if ( tab === MACRO_POTION && input.hud.vigor ) {
		shell.hide( OPTION_PAGE );
		drawPotionSliders( penOf( frame, paint, input.copy ), input, placedRect( view, OPTION_PAGE ) );
	} else if ( tab === MACRO_POTION ) potionContent( view, draft );
	else shell.hide( OPTION_PAGE );
	if ( pageView ) {
		if ( tab === MACRO_SKILL ) drawV1696SkillPage( pageView, draft );
		else drawV1696HuntPage( pageView, draft, paint );
	}
	const foregroundQuads = frame.quads.splice( quadStart );
	const foregroundPaths = frame.paths.splice( pathStart );
	const foregroundControls = frame.controls.splice( controlStart );
	shell.draw( frame, rect[0], rect[1] );
	if ( pageView ) pageView.window.draw( frame, pageRect[0], pageRect[1] );
	frame.quads.push( ...foregroundQuads );
	frame.paths.push( ...foregroundPaths );
	frame.controls.push( ...foregroundControls );
	paint.closeButton( frame, rect[0] + rect[2] - 19, rect[1] + 2, "sro-macro-close" );
	paint.endWindow( frame, admission, "sro-macro" );
	return true;
}

/*
================
configureShell

The shell's armed state: the root caption, the three tabs' faces and the
Save / Cancel buttons. The potion page control shows only on the potion
tab (the later pages draw over its spot).
================
*/
function configureShell( view: MacroView ) {
	const shell = view.window;
	shell.setText( shell.layout.root.key, view.input.copy( shell.control( shell.layout.root.key )!.textKey ) );
	for ( const entry of OPTION_TABS ) shell.setChecked( entry.key, view.input.hud.tab === entry.kind );
	shell.setId( OPTION_SAVE, MACRO_ID + "save" );
	shell.setId( OPTION_CANCEL, MACRO_ID + "cancel" );
	for ( const key of [ OPTION_SAVE, OPTION_CANCEL ] ) {
		shell.setLabel( key, view.input.copy( shell.control( key )!.textKey ) );
	}
	shell.show( OPTION_PAGE );
	for ( const orphan of PET_ORPHANS ) {
		for ( const key of Object.values( orphan ) ) shell.hide( key );
	}
}

/*
================
shellContent

The shell's own words over its art: the three tabs (their disabled state
is the v1.150 row's availability), Save / Cancel, and the keyed
description the type 7 text box cannot draw itself.
================
*/
function shellContent( view: MacroView ) {
	const shell = view.window;
	for ( const entry of OPTION_TABS ) {
		const name = view.input.copy( shell.control( entry.key )!.textKey );
		interaction( view, entry.key, MACRO_ID + "tab:" + entry.kind, name, {
			disabled: !macroAvailable( view.input.live, entry.kind ),
			selected: view.input.hud.tab === entry.kind
		} );
		caption( view, entry.key, name );
	}
	for ( const key of [ OPTION_SAVE, OPTION_CANCEL ] ) {
		caption( view, key, view.input.copy( shell.control( key )!.textKey ) );
	}
	const hunt = view.input.hud.tab === MACRO_HUNT, skill = view.input.hud.tab === MACRO_SKILL;
	const heading = hunt ? "Auto-Hunt  /  Recovery and supplies" : skill ?
		"Auto-Skills  /  Combat and buffs" :
		view.input.copy( shell.control( OPTION_HEADING )?.textKey ?? "" );
	if ( shell.control( OPTION_HEADING ) ) shell.setText( OPTION_HEADING, heading );
	const help = hunt ?
		"Auto-accept party lets your party revive you without asking. You still confirm Mutation. After two automatic revives in two minutes, you must confirm the next one. Choose Ask me first for manual approval." :
		skill ?
		"Choose your attacks and buffs below. Save to apply your changes." :
		view.input.copy( shell.control( OPTION_DESCRIPTION )!.textKey );
	const description = view.frame.text.guide(
		guideTokens( help ),
		placedRect( view, OPTION_DESCRIPTION ),
		view.frame.full,
		view.frame.white,
		view.frame.resources.size
	);
	view.frame.quads.push( ...description.quads );
	view.frame.paths.push( ...description.paths );
}

/*
================
potionContent

The potion page (240/95): the character / pet sub-tabs and the current
page's rows over the draft. The pet content is authored off-window, so
its controls carry the same shift its art does.
================
*/
function potionContent( view: MacroView, draft: MacroSettings ) {
	const win = view.window, page = view.input.hud.potionPage;
	for ( const [key, name] of POTION_TABS ) {
		win.setChecked( key, page === name );
		win.setId( key, MACRO_ID + "page:" + name );
		caption( view, key, view.input.copy( win.control( key )!.textKey ) );
	}
	win.show( POTION_CONTENT[page] );
	win.show( POTION_CONTENT[page === "character" ? "pet" : "character"], false );
	for ( const key of win.layout.order ) {
		if ( key === POTION_CONTENT.pet || key.startsWith( POTION_CONTENT.pet + "/" ) ) {
			win.setShift( key, PET_SHIFT[0], PET_SHIFT[1] );
		}
	}
	for ( const orphan of PET_ORPHANS ) {
		for ( const key of Object.values( orphan ) ) {
			win.show( key, page === "pet" );
			win.setShift( key, PET_SHIFT[0], PET_SHIFT[1] );
		}
	}
	const rows = page === "character" ? CHARACTER_ROWS : PET_ROWS;
	const shift = page === "character" ? [ 0, 0 ] as const : PET_SHIFT;
	for ( const [rowKey, slot] of rows ) potionRow( view, draft, rowKey, slot, shift );
}

/*
================
potionRow

One potion row: the check and the item slot every row has, then a gauge
row's percent number and slider.
================
*/
function potionRow(
	view: MacroView,
	draft: MacroSettings,
	rowKey: string,
	slot: number,
	shift: readonly [number, number]
) {
	const win = view.window;
	const row = MACRO_POTION_ROWS[view.input.hud.potionPage].find( entry => entry.slot === slot )!;
	const orphan = slot >= 6 ? PET_ORPHANS[slot - 6] : undefined;
	const check = orphan?.check ?? childKey( win, rowKey, ROW_CHECK );
	win.setId( check, MACRO_ID + "check:" + slot );
	win.setChecked( check, potionRowOn( draft.potion, slot ) );
	win.setLabel(
		check,
		view.input.copy(
			win.control(
				orphan?.caption ?? childKey( win, rowKey, slot === 5 ? PET_HUNGRY_CAPTION_ID : ROW_CAPTION_ID )
			)!.textKey
		)
	);
	potionItem( view, draft, orphan?.item ?? childKey( win, rowKey, ROW_ITEM ), slot, shift );
	if ( !row.gauge ) return;
	const settings = potionSlot( draft.potion, slot );
	const percent = settings.a || MACRO_PERCENT_DEFAULT;
	win.setText( childKey( win, rowKey, ROW_NUMBER ), String( percent ) );
	potionSlider( view, childKey( win, rowKey, ROW_SLIDER ), slot, percent, shift );
}

/*
================
potionItem

The row's CNIFMacroAutoPotionSlot: the bound item's icon and bag count.
One control, so a drop and a click both land on it; occupied slots drag
out to clear (the v1.150 item slot's rule).
================
*/
function potionItem(
	view: MacroView,
	draft: MacroSettings,
	key: string,
	slot: number,
	shift: readonly [number, number]
) {
	const bound = potionSlot( draft.potion, slot ).item;
	const held = bound ? view.input.potionStock.get( bound ) : undefined;
	const r = placedRect( view, key, shift );
	if ( held?.icon ) {
		view.frame.paths.push( held.icon );
		if ( view.frame.resources.has( held.icon ) ) {
			view.frame.quads.push( {
				rect: r,
				texture: held.icon,
				uv: [ 0, 0, 1, 1 ],
				color: view.frame.white,
				clip: view.frame.full
			} );
		}
		view.frame.quads.push(
			...view.frame.text.quads(
				String( held.quantity ),
				[ r[0], r[1] + r[3] - 12, r[2] - 2, 12 ],
				view.frame.full,
				view.frame.white,
				{
					hAlign: 2,
					vAlign: 1
				}
			)
		);
	}
	view.frame.controls.push( {
		id: MACRO_ID + "item:" + slot,
		label: held ? "Clear the potion" : "Drop a potion from the inventory",
		kind: "button",
		rect: r,
		draggable: !!held
	} );
}

/*
================
potionSlider

A gauge row's CNIFSlideCtrl (re_selectbar): the layout draws the rail,
the owner the thumb at the percent. Inference: a track click steps the
percent toward the thumb, as the v1.150 - / + stepper did.
================
*/
function potionSlider(
	view: MacroView,
	key: string,
	slot: number,
	percent: number,
	shift: readonly [number, number]
) {
	const r = placedRect( view, key, shift );
	const inRange = Math.max( MACRO_PERCENT_MIN, Math.min( MACRO_PERCENT_MAX, percent ) );
	const travel = Math.max( 0, r[2] - 2 * SLIDER_INSET - THUMB_SIZE );
	const thumbX = r[0] + SLIDER_INSET +
		Math.round( (inRange - MACRO_PERCENT_MIN) / (MACRO_PERCENT_MAX - MACRO_PERCENT_MIN) * travel );
	view.frame.paths.push( SLIDER_THUMB );
	if ( view.frame.resources.has( SLIDER_THUMB ) ) {
		view.frame.quads.push( {
			rect: [ thumbX, r[1] + ((r[3] - THUMB_SIZE) >> 1), THUMB_SIZE, THUMB_SIZE ],
			texture: SLIDER_THUMB,
			uv: [ 0, 0, 1, 1 ],
			color: view.frame.white,
			clip: view.frame.full
		} );
	}
	for ( const delta of [ -1, 1 ] ) {
		const width = delta < 0 ? thumbX - r[0] : r[0] + r[2] - thumbX - THUMB_SIZE;
		if ( width <= 0 ) continue;
		view.frame.controls.push( {
			id: MACRO_ID + "percent:" + slot + ":" + delta,
			label: delta < 0 ? "Decrease the percent" : "Increase the percent",
			kind: "button",
			rect: [ delta < 0 ? r[0] : thumbX + THUMB_SIZE, r[1], width, r[3] ]
		} );
	}
}
