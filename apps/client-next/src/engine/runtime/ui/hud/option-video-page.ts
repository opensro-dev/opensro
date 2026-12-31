/*
===========================================================================

option-video-page.ts - the Options window's video page

Two saved sets of choices, the screen size, the brightness and one row for
each video setting, with the drop-down list of the open one.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import {
	BRIGHTNESS_STEP_DEFAULT,
	brightnessStepKeys,
	DEFAULT_FRAME_LIMIT,
	displaySizeIndex,
	displaySizes,
	frameLimits,
	type VideoOptions,
	videoRows
} from "@/engine/foundation/rendering/video-options";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import {
	drawOptionScrollbar,
	OPTION_LINE_PITCH,
	optionControl,
	optionListTrack,
	type OptionPage,
	type OptionPaint
} from "./option-page";

const OPTION_ART = "Media/interface/option/";
const RECORD_ART = OPTION_ART + "opt_video_tab_back.ddj";
const VIDEO_ROW_ART = OPTION_ART + "opt_video_control_02.ddj";
// The first saved set's control id.
const RECORD_ID = 25;

// The combo slots beside the video record's own rows.
const VIDEO_RESOLUTION_SLOT = -1;
export const VIDEO_BRIGHTNESS_SLOT = -2;
export const VIDEO_FRAME_LIMIT_SLOT = -3;
const FRAME_LIMIT_HELP = "A 60 Hz display normally shows up to 60 FPS.";
export const VIDEO_VISIBLE_ROWS = 6;
const VIDEO_ROW_INSET = 7;
const VIDEO_ROW = [ 308, 28 ] as const;
const CHOICE_TOP = 20;
const CHOICE_HEIGHT = 18;
const CHOICE_INSET = 4;
const CHOICE_BACK = [ 0, 0, 0, 1 ] as const;
const CHOICE_PICKED = [ .2, .25, .3, 1 ] as const;

interface VideoRow {
	readonly slot: number;
	readonly key: string;
	readonly entries: readonly string[];
	readonly supported: boolean;
}

interface VideoCombo {
	readonly slot: number;
	readonly r: UiRect;
	readonly entries: readonly string[];
	readonly selected: number;
	readonly label: string;
	readonly disabled: boolean;
}

/*
================
optionVideoRows

The video record's rows and the port's frame rate below them.
================
*/
export function optionVideoRows(): readonly VideoRow[] {
	const entries = frameLimits().map( fps => fps ? `Up to ${fps} FPS` : "Display refresh rate" );
	return [ ...videoRows(), { slot: VIDEO_FRAME_LIMIT_SLOT, key: "Frame rate limit", entries, supported: true } ];
}

/*
================
optionResolutions
================
*/
export function optionResolutions(): readonly string[] {
	return displaySizes().map( ( [width, height] ) => width === 0 ? "Native" : width + " x " + height );
}

/*
================
drawOptionVideoPage
================
*/
export function drawOptionVideoPage( page: OptionPage ) {
	const { frame, draw, view, layout, ox, oy } = page;
	const rows = optionVideoRows(), first = Math.round( view.videoScroll );
	const shown = rows.slice( first, first + VIDEO_VISIBLE_ROWS );
	const bounds = authoredRect( layout.GDR_OPT_VIDEO_DETAIL_OPT!, ox, oy );
	const label = frame.hud!.windows.ifvideooptionslot!.GDR_OPT_VOS_ST!;
	drawVideoRecords( page );
	const combos = [ ...screenCombos( page ), ...rowCombos( page, shown, bounds ) ];
	const range = rows.length - VIDEO_VISIBLE_ROWS;
	drawOptionScrollbar( frame, {
		id: "option-video",
		track: optionListTrack( bounds, VIDEO_ROW_INSET, VIDEO_ROW_INSET ),
		total: rows.length,
		visible: VIDEO_VISIBLE_ROWS,
		offset: range - view.videoScroll
	} );
	for ( const combo of combos ) {
		draw.comboBox( frame, {
			r: combo.r,
			id: "option-video-combo:" + combo.slot,
			label: combo.label,
			value: entryText( frame, combo.entries[combo.selected] ?? "" ),
			disabled: combo.disabled && combo.slot < 0
		} );
	}
	// Native reverse child traversal paints the label after its combo sibling.
	for ( const [i, row] of shown.entries() ) {
		draw.authoredText( frame, {
			node: label,
			ox: bounds[0] + VIDEO_ROW_INSET,
			oy: bounds[1] + VIDEO_ROW_INSET + i * OPTION_LINE_PITCH,
			value: rowLabel( frame, row )
		} );
	}
	const open = combos.find( combo => combo.slot === view.videoCombo );
	if ( open ) drawChoices( frame, draw, open );
}

/*
================
drawVideoRecords

The two saved sets of video choices.
================
*/
function drawVideoRecords( { frame, draw, view, layout, ox, oy }: OptionPage ) {
	for ( const i of [ 0, 1 ] ) {
		const node = optionControl( layout, RECORD_ID + i ), r = authoredRect( node, ox, oy );
		const selected = view.video.active === i, label = frame.copy( node.text );
		frame.paths.push( nativeImageState( RECORD_ART, "" ), nativeImageState( RECORD_ART, "_press" ) );
		draw.image( frame, { r, path: nativeImageState( RECORD_ART, selected ? "_press" : "" ) } );
		draw.authoredText( frame, { node, ox, oy, value: label } );
		frame.controls.push( { id: "option-video-record:" + i, label, rect: r, kind: "button", selected } );
	}
}

/*
================
screenCombos

Screen size: the game area is the chosen mode, centred on the page in
physical pixels (platform displayScale). Hardware gamma is not a browser
display mode, so the later client's brightness spin (GDR_OPT_VIDEO_SP_BR,
#3908) picks one of five steps the device's gamma stage presents.
================
*/
function screenCombos( { frame, view, layout, ox, oy }: OptionPage ): VideoCombo[] {
	return [ {
		slot: VIDEO_RESOLUTION_SLOT,
		r: authoredRect( layout.GDR_OPT_VIDEO_CB_SS!, ox, oy ),
		entries: optionResolutions(),
		selected: displaySizeIndex( view.video.displaySize ),
		label: frame.copy( layout.GDR_OPT_VIDEO_ST_SS!.text ),
		disabled: false
	}, {
		slot: VIDEO_BRIGHTNESS_SLOT,
		r: authoredRect( layout.GDR_OPT_VIDEO_SP_BR!, ox, oy ),
		entries: brightnessStepKeys(),
		selected: view.video.brightness ?? BRIGHTNESS_STEP_DEFAULT,
		label: frame.copy( layout.GDR_OPT_VIDEO_ST_BR!.text ),
		disabled: false
	} ];
}

/*
================
rowCombos

The rows in view, each on its plate.
================
*/
function rowCombos( { frame, draw, view }: OptionPage, shown: readonly VideoRow[], bounds: UiRect ): VideoCombo[] {
	const box = frame.hud!.windows.ifvideooptionslot!.GDR_OPT_VOS_CB!, path = nativeImage( VIDEO_ROW_ART );
	return shown.map( ( row, i ) => {
		const x = bounds[0] + VIDEO_ROW_INSET, y = bounds[1] + VIDEO_ROW_INSET + i * OPTION_LINE_PITCH;
		draw.image( frame, { r: [ x, y, ...VIDEO_ROW ], path } );
		return {
			slot: row.slot,
			r: authoredRect( box, x, y ),
			entries: row.entries,
			selected: rowChoice( view.video, row.slot ),
			label: rowLabel( frame, row ),
			disabled: !row.supported
		};
	} );
}

/*
================
rowChoice
================
*/
function rowChoice( video: VideoOptions, slot: number ): number {
	if ( slot === VIDEO_FRAME_LIMIT_SLOT ) return frameLimits().indexOf( video.frameLimit ?? DEFAULT_FRAME_LIMIT );
	return video.records[video.active][slot]!;
}

/*
================
rowLabel
================
*/
function rowLabel( frame: UiAuthoredFrame, row: VideoRow ): string {
	return row.slot === VIDEO_FRAME_LIMIT_SLOT ? row.key : frame.copy( row.key );
}

/*
================
entryText

A choice is one of the client's text keys or the port's own words.
================
*/
function entryText( frame: UiAuthoredFrame, value: string ): string {
	return value.startsWith( "UI" ) ? frame.copy( value ) : value;
}

/*
================
drawChoices

The open drop-down list, over the rows below it.
================
*/
function drawChoices( frame: UiAuthoredFrame, draw: OptionPaint, open: VideoCombo ) {
	const [x, y, width] = open.r;
	const list: UiRect = [ x, y + CHOICE_TOP, width, open.entries.length * CHOICE_HEIGHT ];
	draw.rect( frame, { r: list, color: CHOICE_BACK } );
	frame.blocks.push( list );
	for ( const [i, value] of open.entries.entries() ) {
		const cell: UiRect = [ x, list[1] + i * CHOICE_HEIGHT, width, CHOICE_HEIGHT ];
		const row: UiRect = [ x + CHOICE_INSET, cell[1], width - CHOICE_INSET * 2, CHOICE_HEIGHT ];
		const selected = i === open.selected, label = entryText( frame, value );
		if ( selected ) draw.rect( frame, { r: cell, color: CHOICE_PICKED } );
		frame.quads.push( ...frame.text.quads( label, row, cell, frame.white ) );
		frame.controls.push( {
			id: "option-video-choice:" + open.slot + ":" + i,
			label,
			helpText: open.slot === VIDEO_FRAME_LIMIT_SLOT ? FRAME_LIMIT_HELP : undefined,
			rect: cell,
			kind: "button",
			selected,
			disabled: open.disabled
		} );
	}
}
