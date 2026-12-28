/*
===========================================================================

v1696-auto-potion-window.ts - the Auto Potion window, later skin

Port-only, not native (v1.696 interface, #5118): with the Experimental
v1.696 interface row on, the Auto Potion dialog (nifautopotion_new.2dt,
CNIFAutoPotion, loaded at 0x80bb50) draws from its published layout
instead of the v1.150 authored chrome. Every control keeps its v1.150 id,
so the enable, percent, combo and delay routes are unchanged; the combo
boxes come back to the caller, which owns the open list. The later layout
has no companion page, so the companion tab stays with the v1.150 window.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { autoPotionEntry, type AutoPotionDraft } from "@/engine/foundation/gameplay/auto-potion";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { textLines } from "@/engine/foundation/ui/text-lines";
import { tooltipDescription } from "@/engine/foundation/ui/tooltip-description";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import type { UiFrame } from "../frame/frame-contract";
import type { ResLayoutWindow } from "../res-layout/res-layout";
import type { V1696Windows } from "./v1696-windows";

// nifautopotion_new.2dt: the HP row 135/16/100 and the MP row 135/16/200.
// Each row: the check x01, the keyed caption x04, the value x05 in the
// pt_figure box x13, the CNIFSlideCtrl x12 over re_selectbar, and the
// belt / quick-slot combos x02 / x03.
const POTION_ROWS = [
	{
		key: "hp",
		check: "16/100/101",
		caption: "16/100/104",
		value: "16/100/105",
		slider: "16/100/112",
		belt: "16/100/102",
		quick: "16/100/103"
	},
	{
		key: "mp",
		check: "16/200/201",
		caption: "16/200/204",
		value: "16/200/205",
		slider: "16/200/212",
		belt: "16/200/202",
		quick: "16/200/203"
	}
] as const;
// The abnormal-status row: the check 24, the keyed caption 17, the belt
// and quick-slot captions 19 / 20 and combos 36 / 37.
const CURE_CHECK = "16/24", CURE_BELT = "16/36", CURE_QUICK = "16/37";
// The delay row: the check 25, the keyed caption 26, the value 51 in the
// box 50, the up / down arrows 78 / 79.
const DELAY_CHECK = "16/25", DELAY_VALUE = "16/51", DELAY_UP = "16/78", DELAY_DOWN = "16/79";
// OK 30, Cancel 31, and the character / companion tabs 48 / 49 (shown
// only while the Experimental transport auto-potion row is on).
const POTION_SAVE = "30", POTION_CANCEL = "31", POTION_TABS = [ "48", "49" ] as const;
// The slider's thumb is the v1.150 port's com_scroll_button art, at the
// same 20 pixel inset its step controls sit.
const SLIDER_THUMB = nativeImage( "Media/interface/ifcommon/com_scroll_button.ddj" );
const SLIDER_INSET = 20, THUMB_SIZE = 16;
// The quick-slot captions 108 / 208 / 20 are 45 px wide, too narrow for
// "Quick slot" in the port's glyphs; the port widens each into the gap
// between the belt combo (ends x 537) and the quick-slot combo (x 597).
const QUICK_CAPTIONS = [ "16/100/108", "16/200/208", "16/20" ] as const;
const QUICK_CAPTION_X = 541, QUICK_CAPTION_W = 55;
// The CIFPMLEx help box 16/7 (333,234 309x83) inside the frame 16/14.
// Inference: it holds UIIT_STT_MACROPOTION_CONTENTS, the only SML2 text
// keyed to this window (its "Auto recovery settings" header and the
// how-to line); the fill call was not traced, nor the line pitch and
// inset, which are the port's.
const HELP_BOX = "16/7", HELP_TEXT = "UIIT_STT_MACROPOTION_CONTENTS";
const HELP_INSET = 4, HELP_LINE = 14;

/*
================
V1696AutoPotionInput

The T dialog's character draft plus the later windows and the keyed copy.
================
*/
export interface V1696AutoPotionInput {
	readonly windows: V1696Windows;
	readonly copy: ( key: string ) => string;
	// The glyph advance of a string in the default font, for the help box.
	readonly measure: ( value: string ) => number;
	readonly draft: AutoPotionDraft;
	// The Experimental transport auto-potion row and the T dialog's tab.
	readonly companionEnabled: boolean;
	readonly companionTab: boolean;
}

/*
================
V1696PotionCombo

One combo box the caller draws: the same shape the v1.150 block builds.
================
*/
export interface V1696PotionCombo {
	readonly key: string;
	readonly part: string;
	readonly r: UiRect;
	readonly selected: number;
	readonly count: number;
}

/*
================
V1696AutoPotionResult
================
*/
export interface V1696AutoPotionResult {
	readonly drawn: boolean;
	readonly combos: readonly V1696PotionCombo[];
	readonly rect: UiRect | null;
}

/*
================
PotionView
================
*/
interface PotionView {
	readonly frame: UiFrame;
	readonly input: V1696AutoPotionInput;
	readonly window: ResLayoutWindow;
	readonly rect: UiRect;
}

/*
================
placedRect
================
*/
function placedRect( view: PotionView, key: string ): UiRect {
	const r = view.window.control( key )!.rect, root = view.window.layout.root.rect;
	return [ view.rect[0] + r[0] - root[0], view.rect[1] + r[1] - root[1], r[2], r[3] ];
}

/*
================
caption

The layout renderer draws control art; the owner draws the words.
================
*/
function caption( view: PotionView, key: string, label: string ) {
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
drawV1696AutoPotion

The later dialog over the same draft and ids. False while the skin is
off, the layout is still loading, or the companion tab is chosen (the
later layout has no companion page); the caller then draws the v1.150
window. The combos come back for the caller's open-list drawing.
================
*/
export function drawV1696AutoPotion( frame: UiFrame, input: V1696AutoPotionInput ): V1696AutoPotionResult {
	const fallback: V1696AutoPotionResult = { drawn: false, combos: [], rect: null };
	const window = input.windows.window( "nifautopotion_new" );
	if ( !window ) return fallback;
	if ( input.companionEnabled && input.companionTab ) return fallback;
	const rect = input.windows.place( frame, "v1696-auto-potion", window.layout );
	const view: PotionView = { frame, input, window, rect };
	const combos: V1696PotionCombo[] = [];
	configureWindow( view, combos );
	const quadStart = frame.quads.length, pathStart = frame.paths.length, controlStart = frame.controls.length;
	windowContent( view );
	const foregroundQuads = frame.quads.splice( quadStart );
	const foregroundPaths = frame.paths.splice( pathStart );
	const foregroundControls = frame.controls.splice( controlStart );
	window.draw( frame, rect[0], rect[1] );
	frame.quads.push( ...foregroundQuads );
	frame.paths.push( ...foregroundPaths );
	frame.controls.push( ...foregroundControls );
	return { drawn: true, combos, rect };
}

/*
================
configureWindow

The dialog's armed state: the two gauge rows, the abnormal row, the
delay, the OK / Cancel buttons and the tabs.
================
*/
function configureWindow( view: PotionView, combos: V1696PotionCombo[] ) {
	const win = view.window, draft = view.input.draft;
	for ( const row of POTION_ROWS ) {
		const entry = autoPotionEntry( draft[row.key] );
		const captionWord = view.input.copy( win.control( row.caption )!.textKey );
		win.setId( row.check, "potion-enable:" + row.key );
		win.setChecked( row.check, entry.enabled );
		win.setLabel( row.check, captionWord );
		win.setText( row.value, String( entry.percent ) );
		combos.push(
			{
				key: row.key,
				part: "page",
				r: placedRect( view, row.belt ),
				selected: Math.floor( (entry.slot - 1) / 10 ),
				count: 4
			},
			{
				key: row.key,
				part: "key",
				r: placedRect( view, row.quick ),
				selected: (entry.slot - 1) % 10 + 1,
				count: 10
			}
		);
	}
	const cure = autoPotionEntry( draft.cure );
	win.setId( CURE_CHECK, "potion-enable:cure" );
	win.setChecked( CURE_CHECK, cure.enabled );
	win.setLabel( CURE_CHECK, view.input.copy( "UIIT_STT_MACROPOTION_ABNORMAL" ) );
	combos.push(
		{ key: "cure", part: "page", r: placedRect( view, CURE_BELT ), selected: draft.curePage, count: 4 },
		{ key: "cure", part: "key", r: placedRect( view, CURE_QUICK ), selected: draft.cureKey + 1, count: 10 }
	);
	const timing = draft.timing;
	win.setId( DELAY_CHECK, "potion-delay" );
	win.setChecked( DELAY_CHECK, !!(timing & 128) );
	win.setLabel( DELAY_CHECK, view.input.copy( "UIIT_STT_MACROPOTION_DELAY" ) );
	win.setText( DELAY_VALUE, ((timing & 127) / 10).toFixed( 1 ) );
	win.setId( DELAY_UP, "potion-time-up" );
	win.setId( DELAY_DOWN, "potion-time-down" );
	win.setLabel( DELAY_UP, "Increase potion delay" );
	win.setLabel( DELAY_DOWN, "Decrease potion delay" );
	win.setId( POTION_SAVE, "potion-save" );
	win.setId( POTION_CANCEL, "potion-cancel" );
	for ( const key of [ POTION_SAVE, POTION_CANCEL ] ) {
		win.setLabel( key, view.input.copy( win.control( key )!.textKey ) );
	}
	for ( const key of QUICK_CAPTIONS ) {
		const r = win.control( key )!.rect;
		win.setRect( key, [ QUICK_CAPTION_X, r[1], QUICK_CAPTION_W, r[3] ] );
	}
	// The tabs 48 / 49 exist only while the transport row is on. Their
	// faces are icons (pet_character_tab, pet_pet2_tab) with no text key:
	// the port words name them for the semantics only, never over the art.
	for ( const key of POTION_TABS ) win.show( key, view.input.companionEnabled );
	if ( !view.input.companionEnabled ) return;
	win.setId( POTION_TABS[0], "potion-tab:character" );
	win.setId( POTION_TABS[1], "potion-tab:companion" );
	win.setLabel( POTION_TABS[0], "Character" );
	win.setLabel( POTION_TABS[1], "Companion" );
	win.setChecked( POTION_TABS[0], true );
	win.setChecked( POTION_TABS[1], false );
}

/*
================
windowContent

The words and the sliders over the drawn art: the OK / Cancel captions,
each row's thumb with its range and step controls, and
the delay's region control.
================
*/
function windowContent( view: PotionView ) {
	const win = view.window;
	for ( const key of [ POTION_SAVE, POTION_CANCEL ] ) {
		caption( view, key, view.input.copy( win.control( key )!.textKey ) );
	}
	for ( const row of POTION_ROWS ) potionSlider( view, row );
	helpText( view );
	const delay = ((view.input.draft.timing & 127) / 10).toFixed( 1 );
	view.frame.controls.push( {
		id: "potion-time",
		label: view.input.copy( "UIIT_STT_MACROPOTION_DELAY" ),
		kind: "region",
		rect: placedRect( view, DELAY_VALUE ),
		value: delay
	} );
}

/*
================
helpText

The help box's SML2 rows, each wrapped to the box and clipped to it.
================
*/
function helpText( view: PotionView ) {
	const box = placedRect( view, HELP_BOX );
	const inner: UiRect = [
		box[0] + HELP_INSET,
		box[1] + HELP_INSET,
		box[2] - 2 * HELP_INSET,
		box[3] - 2 * HELP_INSET
	];
	let y = inner[1];
	for ( const row of tooltipDescription( view.input.copy( HELP_TEXT ) ) ) {
		const c = row.color;
		const color: UiQuad["color"] = [
			(c >>> 16 & 255) / 255,
			(c >>> 8 & 255) / 255,
			(c & 255) / 255,
			(c >>> 24) / 255
		];
		for ( const line of textLines( row.value, inner[2], view.input.measure ) ) {
			view.frame.quads.push(
				...view.frame.text.quads( line, [ inner[0], y, inner[2], HELP_LINE ], box, color, { vAlign: 1 } )
			);
			y += HELP_LINE;
		}
	}
}

/*
================
potionSlider

One row's slider: the range control the drag route reads (its id, min,
max and value are the v1.150 block's), a step control at each end, and
the thumb at the percent.
================
*/
function potionSlider( view: PotionView, row: (typeof POTION_ROWS)[number] ) {
	const entry = autoPotionEntry( view.input.draft[row.key] );
	const captionWord = view.input.copy( view.window.control( row.caption )!.textKey );
	const r = placedRect( view, row.slider );
	for ( const delta of [ -1, 1 ] ) {
		view.frame.controls.push( {
			id: "potion-step:" + row.key + ":" + delta,
			label: tooltipFormat(
				view.input.copy( delta < 0 ? "UIIT_PORT_MACRO_POTION_DECREASE" : "UIIT_PORT_MACRO_POTION_INCREASE" ),
				captionWord
			),
			kind: "button",
			rect: [ delta < 0 ? r[0] : r[0] + r[2] - SLIDER_INSET, r[1] + 2, SLIDER_INSET, THUMB_SIZE ],
			disabled: !entry.enabled || (delta < 0 ? entry.percent <= 1 : entry.percent >= 100)
		} );
	}
	view.frame.controls.push( {
		id: "potion-percent:" + row.key,
		disabled: !entry.enabled,
		label: tooltipFormat( view.input.copy( "UIIT_PORT_MACRO_POTION_THRESHOLD" ), captionWord ),
		kind: "range",
		rect: [ r[0] + SLIDER_INSET, r[1] + 2, r[2] - 2 * SLIDER_INSET, THUMB_SIZE ],
		min: 1,
		max: 100,
		value: String( entry.percent )
	} );
	view.frame.paths.push( SLIDER_THUMB );
	if ( !entry.enabled || !view.frame.resources.has( SLIDER_THUMB ) ) return;
	const travel = Math.max( 0, r[2] - 2 * SLIDER_INSET - THUMB_SIZE );
	view.frame.quads.push( {
		rect: [
			r[0] + SLIDER_INSET + (Math.max( 1, entry.percent ) - 1) / 99 * travel,
			r[1] + 2,
			THUMB_SIZE,
			THUMB_SIZE
		],
		texture: SLIDER_THUMB,
		uv: [ 0, 0, 1, 1 ],
		color: view.frame.white,
		clip: view.frame.full
	} );
}
