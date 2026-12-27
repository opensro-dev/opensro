/*
===========================================================================

option-window.ts - draws the Options window

One frame (resinfo ifoption.txt) with five tabs: video, audio, camera, input
and game. Each tab has its own page and sets the window's height. ui.ts keeps
the drafts and takes the clicks; the later interface draws the same drafts in
option-window-v1696.ts. The video page has its own file.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImagePrefix, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { AUDIO_SLIDER_MAX, audioLevelText, audioSliderPosition } from "@/engine/foundation/audio/volume-control";
import { gameOptionRows, gameOptionScrollSteps } from "@/engine/foundation/gameplay/game-options";
import {
	type AuthoredControl,
	authoredClientRect,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { bindingName, inputLabels } from "@/engine/foundation/ui/input-options";
import { mouseModeLabel } from "@/engine/foundation/ui/mouse-modes";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import {
	drawOptionScrollbar,
	OPTION_LINE_PITCH,
	optionControl,
	optionListTrack,
	type OptionPage,
	type OptionPaint,
	type OptionView
} from "./option-page";
import { drawOptionVideoPage } from "./option-video-page";

const OPTION_ART = "Media/interface/option/";
const COMMON_ART = "Media/interface/ifcommon/";
const KEY_ART = OPTION_ART + "opt_key.ddj";
const GAME_ROW_ART = OPTION_ART + "opt_key02.ddj";
const THUMB_ART = COMMON_ART + "com_scroll_button.ddj";

const WIDTH = 386;
const PAGE_LEFT = 11;
const PAGE_TOP = 62;
// The control ids of the pages, the camera choices and the audio page's
// captions, boxes and sliders.
const HOST_ID = 10;
const CAMERA_ID = 10;
const AUDIO_CAPTION_ID = 10;
const AUDIO_BOX_ID = 13;
const AUDIO_MUTE_ID = 16;
const AUDIO_SLIDER_ID = 19;

// CIFOption::OnTab 5C92A0 changes height, background and button positions.
const TABS = [
	{ name: "VIDEO", height: 413, tile: [ 27, 130, 332, 230 ], row: 379, buttons: [ 29, 113, 197, 281 ] },
	{ name: "AUDIO", height: 319, tile: [ 27, 100, 332, 165 ], row: 285, buttons: [ 52, 155, 258 ] },
	{ name: "CAMERA", height: 312, tile: [ 27, 78, 332, 180 ], row: 278, buttons: [ 52, 155, 258 ] },
	{ name: "INPUT", height: 413, tile: [ 27, 103, 332, 256 ], row: 379, buttons: [ 52, 155, 258 ] },
	{ name: "GAME", height: 415, tile: [ 27, 78, 332, 281 ], row: 380, buttons: [ 52, 155, 258 ] }
] as const;
// Default, OK, Cancel, and on the video tab Apply.
const BUTTONS = [
	[ "DEF", "option-default" ],
	[ "OK", "option-ok" ],
	[ "CANC", "option-cancel" ],
	[ "APPLY", "option-apply" ]
] as const;
// 5C9D7B sets (0,9,0,6) insets; 53FB10 changes format flags, not alignment.
// CTextBoard 5404AF/5404BB keeps both axes centered.
const TAB_STYLE = { family: "com_tab", client: [ 0, 9, 0, 6 ] } as const;
const TAB = [ 40, 40, 60, 24 ] as const;
const TAB_PITCH = 62;

// The input and game pages list two columns of plates.
const COLUMNS = 2;
const PLATE = [ 156, 28 ] as const;
const PLATE_INSET = [ 5, 6 ] as const;
const COLUMN_PITCH = 155;
const RADIO = 16;
const MOUSE_LINE = [ 29, 43, 326, 20 ] as const;
const MOUSE_PITCH = 22;
const MOUSE_TEXT = [ 30, 299 ] as const;
const MOUSE_MODES = [ 0, 1 ] as const;
const INPUT_LINES = 5;
const KEY_TEXT_LEFT = 6;
const NAME_TEXT_LEFT = 65;

const SIGHTS = [ "FREE", "THIRD_PERSON", "QUARTER_VIEW" ] as const;
const SIGHT_LINE = [ 310, 36 ] as const;
const SIGHT_LIFT = 7;

const SOUNDS = [ [ "bgm", "muteBgm" ], [ "effects", "muteEffects" ], [ "environment", "muteEnvironment" ] ] as const;
const SLIDER = [ 202, 16 ] as const;
const THUMB = 16;
const ARROW = 24;
const ARROW_LIFT = 3;
// Each arrow's step, art and place beside its slider.
const ARROWS = [ { delta: -1, side: "left", sign: " -", x: -21 }, {
	delta: 1,
	side: "right",
	sign: " +",
	x: 202
} ] as const;

const GAME_LINES = 3;
const GAME_GROUPS = [ 0, 1 ] as const;
// The beginner's mark stands sixth in the first list; it is no stored option.
const BEGINNER_ROW = 5;
const BEGINNER_MAX_LEVEL = 19;
const GREY = [ .5, .5, .5, 1 ] as const;

interface GameRow {
	readonly key: string;
	readonly text: string;
	readonly enabled: boolean;
	readonly disabled: boolean;
}

/*
================
optionBeginnerDisabled

Only a character of up to level 19 can wear the beginner's mark.
================
*/
export function optionBeginnerDisabled( level: number | undefined ): boolean {
	return level === undefined || level > BEGINNER_MAX_LEVEL;
}

/*
================
platePlace

The place of a plate in the two-column lists.
================
*/
function platePlace( bounds: UiRect, index: number ): readonly [number, number] {
	return [
		bounds[0] + PLATE_INSET[0] + (index % COLUMNS) * COLUMN_PITCH,
		bounds[1] + PLATE_INSET[1] + Math.floor( index / COLUMNS ) * OPTION_LINE_PITCH
	];
}

/*
================
drawOptionWindow
================
*/
export function drawOptionWindow( frame: UiAuthoredFrame, draw: OptionPaint, view: OptionView ) {
	const windows = frame.hud!.windows, layout = windows.ifoption!, tab = TABS[view.tab]!;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: "Option",
		initial: [ view.origin[0], view.origin[1], WIDTH, tab.height ]
	} );
	drawShell( frame, draw, view.tab, px, py );
	const page = {
		frame,
		draw,
		view,
		layout: windows["ifoption_" + tab.name.toLowerCase()]!,
		ox: px + PAGE_LEFT,
		oy: py + PAGE_TOP
	};
	const host = optionControl( layout, HOST_ID + view.tab );
	draw.authoredChrome( frame, { node: { ...host, type: "CIFFrame" }, ox: px, oy: py } );
	if ( tab.name === "GAME" ) drawGamePage( page );
	else drawPage( page, tab.name );
	draw.endWindow( frame, mark, "primary" );
}

/*
================
drawShell

The frame with its title, the background tile, the tabs and the buttons.
================
*/
function drawShell( frame: UiAuthoredFrame, draw: OptionPaint, open: number, px: number, py: number ) {
	const layout = frame.hud!.windows.ifoption!, tile = layout.GDR_OPTION_BGTILE!, tab = TABS[open]!;
	const root = {
		...tile,
		texture: nativeImagePrefix( frame.chrome.frame ),
		rect: [ 0, 0, WIDTH, tab.height ] as const
	};
	draw.nativeFrame( frame, {
		node: root,
		px,
		py,
		caption: frame.copy( "UIIT_PAG_OPTION" ),
		closeId: panelCloseId( "Option" )
	} );
	draw.authoredChrome( frame, { node: { ...tile, rect: tab.tile }, ox: px, oy: py } );
	for ( const [i, { name }] of TABS.entries() ) {
		draw.nativeTab( frame, {
			id: "option-tab:" + i,
			caption: frame.copy( "UIIT_CTL_MENU_" + name + "SET" ),
			r: [ px + TAB[0] + i * TAB_PITCH, py + TAB[1], TAB[2], TAB[3] ],
			selected: open === i,
			style: TAB_STYLE
		} );
	}
	for ( const [i, left] of tab.buttons.entries() ) {
		const [name, id] = BUTTONS[i]!, node = layout["GDR_OPTION_BTN_" + name]!;
		const rect = [ left, tab.row, node.rect[2], node.rect[3] ] as const;
		draw.authoredLabeledButton( frame, {
			node: { ...node, rect },
			ox: px,
			oy: py,
			id,
			caption: frame.copy( node.text )
		} );
	}
}

/*
================
drawPage

Every page but the game page draws its own controls first.
================
*/
function drawPage( page: OptionPage, name: "VIDEO" | "AUDIO" | "CAMERA" | "INPUT" ) {
	const { frame, draw, layout, ox, oy } = page;
	for ( const node of authoredPaintOrder( layout ) ) draw.authoredChrome( frame, { node, ox, oy } );
	if ( name === "VIDEO" ) drawOptionVideoPage( page );
	if ( name === "AUDIO" ) drawAudioPage( page );
	if ( name === "CAMERA" ) drawCameraPage( page );
	if ( name === "INPUT" ) drawInputPage( page );
}

/*
================
drawAudioPage
================
*/
function drawAudioPage( page: OptionPage ) {
	for ( const [i, [sound, mute]] of SOUNDS.entries() ) {
		drawMute( page, i, mute );
		drawVolume( page, i, sound, mute );
	}
}

/*
================
drawMute
================
*/
function drawMute( { frame, draw, view, layout, ox, oy }: OptionPage, i: number, mute: typeof SOUNDS[number][1] ) {
	const node = optionControl( layout, AUDIO_MUTE_ID + i ),
		box = authoredRect( optionControl( layout, AUDIO_BOX_ID + i ), ox, oy );
	const caption = frame.copy( optionControl( layout, AUDIO_CAPTION_ID + i ).text ), left = ox + node.rect[0];
	frame.paths.push( tickBoxArt( "radio", true ), tickBoxArt( "radio", false ) );
	draw.image( frame, { r: box, path: tickBoxArt( "radio", view.audio[mute] ) } );
	draw.authoredText( frame, { node, ox, oy, value: frame.copy( node.text ) } );
	frame.controls.push( {
		id: "option-mute:" + mute,
		label: caption + " " + frame.copy( node.text ),
		kind: "button",
		rect: [ left, box[1], box[0] + box[2] - left, RADIO ],
		selected: view.audio[mute]
	} );
}

/*
================
drawVolume

The slider, its thumb and an arrow at each end.
================
*/
function drawVolume( page: OptionPage, i: number, sound: typeof SOUNDS[number][0], mute: typeof SOUNDS[number][1] ) {
	const { frame, draw, view, layout, ox, oy } = page;
	const [x, y] = authoredRect( optionControl( layout, AUDIO_SLIDER_ID + i ), ox, oy );
	const label = frame.copy( optionControl( layout, AUDIO_CAPTION_ID + i ).text );
	const position = audioSliderPosition( view.audio[sound] ), max = AUDIO_SLIDER_MAX;
	const valueText = audioLevelText( view.audio[sound], view.audio[mute] );
	frame.controls.push( {
		id: "option-audio:" + sound,
		label,
		kind: "range",
		rect: [ x, y, ...SLIDER ],
		min: 0,
		max,
		value: String( position ),
		valueText,
		helpText: valueText
	} );
	const travel = Math.trunc( position * (SLIDER[0] - THUMB) / max );
	draw.image( frame, { r: [ x + travel, y, THUMB, THUMB ], path: nativeImage( THUMB_ART ) } );
	for ( const arrow of ARROWS ) {
		const r: UiRect = [ x + arrow.x, y - ARROW_LIFT, ARROW, ARROW ];
		draw.image( frame, { r, path: nativeImage( COMMON_ART + "com_" + arrow.side + "_bigarrow.ddj" ) } );
		frame.controls.push( {
			id: "option-audio-step:" + sound + ":" + arrow.delta,
			label: label + arrow.sign,
			kind: "button",
			rect: r,
			disabled: position === (arrow.delta < 0 ? 0 : max)
		} );
	}
}

/*
================
drawCameraPage
================
*/
function drawCameraPage( { frame, draw, view, layout, ox, oy }: OptionPage ) {
	frame.paths.push( tickBoxArt( "radio", true ), tickBoxArt( "radio", false ) );
	for ( const [i, sight] of SIGHTS.entries() ) {
		const r = authoredRect( optionControl( layout, CAMERA_ID + i ), ox, oy ), selected = view.sight === i;
		draw.image( frame, { r, path: tickBoxArt( "radio", selected ) } );
		frame.controls.push( {
			id: "option-sight:" + i,
			label: frame.copy( "UIIT_STT_SIGHT_" + sight + "_DESC" ),
			kind: "button",
			rect: [ r[0], r[1] - SIGHT_LIFT, ...SIGHT_LINE ],
			selected
		} );
	}
}

/*
================
drawInputPage

The two mouse modes above the list of keys.
================
*/
function drawInputPage( page: OptionPage ) {
	const { frame, view, layout, ox, oy } = page, total = inputLabels().length;
	const bounds = authoredRect( Object.values( layout ).find( n => n.type === "CIFScrollManager" )!, ox, oy );
	const first = Math.round( view.bindingScroll ) * COLUMNS, lines = Math.ceil( total / COLUMNS );
	for ( const mode of MOUSE_MODES ) drawMouseMode( page, mode );
	for ( let index = first; index < Math.min( total, first + INPUT_LINES * COLUMNS ); index++ ) {
		drawBinding( page, index, platePlace( bounds, index - first ) );
	}
	drawOptionScrollbar( frame, {
		id: "option-input",
		track: optionListTrack( bounds, ...PLATE_INSET ),
		total: lines,
		visible: INPUT_LINES,
		offset: lines - INPUT_LINES - view.bindingScroll
	} );
}

/*
================
drawMouseMode
================
*/
function drawMouseMode( { frame, draw, view, ox, oy }: OptionPage, mode: 0 | 1 ) {
	const x = ox + MOUSE_LINE[0], y = oy + MOUSE_LINE[1] + mode * MOUSE_PITCH, selected = view.input.mouseMode === mode;
	const label = frame.copy( mouseModeLabel( mode ) );
	frame.paths.push( tickBoxArt( "radio", false ), tickBoxArt( "radio", true ) );
	draw.image( frame, { r: [ x, y, RADIO, RADIO ], path: tickBoxArt( "radio", selected ) } );
	frame.quads.push(
		...frame.text.quads( label, [ x + MOUSE_TEXT[0], y, MOUSE_TEXT[1], RADIO ], frame.full, frame.white )
	);
	frame.controls.push( {
		id: "option-mouse:" + mode,
		label,
		rect: [ x, y, MOUSE_LINE[2], MOUSE_LINE[3] ],
		kind: "button",
		selected
	} );
}

/*
================
drawBinding

One key and what it does, on a plate that waits for a new key when picked.
================
*/
function drawBinding( { frame, draw, view }: OptionPage, index: number, [x, y]: readonly [number, number] ) {
	const slot = Object.values( frame.hud!.windows.ifkeyoptionslot! ), selected = view.bindingSelected === index;
	const key = slot.find( n => n.rect[0] === KEY_TEXT_LEFT )!, name = slot.find( n => n.rect[0] === NAME_TEXT_LEFT )!;
	const bound = bindingName( view.input.keys[index]! ), label = frame.copy( inputLabels()[index]! );
	const r: UiRect = [ x, y, ...PLATE ];
	frame.paths.push( nativeImageState( KEY_ART, "" ), nativeImageState( KEY_ART, "_select" ) );
	draw.image( frame, { r, path: nativeImageState( KEY_ART, selected ? "_select" : "" ) } );
	draw.authoredText( frame, { node: key, ox: x, oy: y, value: bound } );
	draw.authoredText( frame, { node: name, ox: x, oy: y, value: label } );
	frame.controls.push( {
		id: "option-bind:" + index,
		label: label + " " + bound,
		rect: r,
		kind: "button",
		captureKeys: true,
		selected
	} );
}

/*
================
drawGamePage

Two lists: what names show, and everything else.
================
*/
function drawGamePage( page: OptionPage ) {
	const { frame, draw, view, layout, ox, oy } = page;
	for ( const group of GAME_GROUPS ) {
		const tab = layout["GDR_GAME_OPTION_TAB_" + (group + 1)]!;
		const list = layout["GDR_GAME_OPTION_SCROLLMANAGER_" + (group + 1)]!, bounds = authoredRect( list, ox, oy );
		const rows = gameRows( view, group ), first = Math.round( view.gameScroll[group]! ) * COLUMNS;
		draw.authoredChrome( frame, { node: { ...list, type: "CIFFrame" }, ox, oy } );
		draw.authoredImage( frame, { node: tab, ox, oy } );
		draw.authoredText( frame, { node: tab, ox, oy, value: frame.copy( tab.text ) } );
		frame.blocks.push( bounds );
		const shown = rows.slice( first, first + GAME_LINES * COLUMNS );
		for ( const [i, row] of shown.entries() ) drawGameRow( page, row, platePlace( bounds, i ) );
		drawGameScrollbar( page, group, bounds, rows.length );
	}
}

/*
================
gameRows
================
*/
function gameRows( view: OptionView, group: 0 | 1 ): GameRow[] {
	const rows: GameRow[] = gameOptionRows().filter( row => row[4] === group ).map( ( [key, , text] ) => ({
		key,
		text,
		enabled: view.game[key],
		disabled: false
	}) );
	if ( group === 0 ) {
		rows.splice( BEGINNER_ROW, 0, {
			key: "beginner",
			text: "UIIT_STT_FIRSTSTEP_MARK_SIGN",
			enabled: view.beginner,
			disabled: view.beginnerDisabled
		} );
	}
	return rows;
}

/*
================
drawGameRow
================
*/
function drawGameRow( { frame, draw }: OptionPage, row: GameRow, [x, y]: readonly [number, number] ) {
	const slot = frame.hud!.windows.ifgameoptionslot!, node = slot.GDR_GAME_OPTION_SLOT_STA1!;
	const r = authoredRect( slot.GDR_GAME_OPTION_SLOT_CHECKBOX!, x, y ), path = tickBoxArt( "check", row.enabled );
	const label = frame.copy( row.text );
	draw.image( frame, { r: [ x, y, ...PLATE ], path: nativeImage( GAME_ROW_ART ) } );
	drawShadowedLabel( frame, node, authoredClientRect( node, x, y ), label, row.disabled ? GREY : node.color );
	// Resource child order paints the checkbox after its label.
	frame.paths.push( path );
	if ( frame.resources.has( path ) ) {
		draw.rect( frame, { r, color: row.disabled ? GREY : frame.white, textureId: path } );
	}
	frame.controls.push( {
		id: row.key === "beginner" ? "option-beginner" : "option-toggle:" + row.key,
		label,
		rect: r,
		kind: "button",
		selected: row.enabled,
		disabled: row.disabled
	} );
}

/*
================
drawShadowedLabel

5C8810 keeps the authored label bounds and enables style 5 bit 1. 780EA0
draws that shadow at (+1,+1) in black before the glyph.
================
*/
function drawShadowedLabel(
	frame: UiAuthoredFrame,
	node: AuthoredControl,
	r: UiRect,
	label: string,
	color: UiQuad["color"]
) {
	const style = { fontIndex: node.fontIndex, hAlign: node.hAlign, vAlign: node.vAlign };
	const quads = frame.text.quads( label, r, frame.full, color, style ).map( q => ({ ...q, textLayout: undefined }) );
	const shadow = quads.map( q => ({
		...q,
		rect: [ q.rect[0] + 1, q.rect[1] + 1, q.rect[2], q.rect[3] ] as const,
		color: [ 0, 0, 0, color[3] ] as const
	}) );
	frame.quads.push( ...shadow, ...quads );
}

/*
================
drawGameScrollbar

Its arrows are named by their step, and each is off at its end of the list.
================
*/
function drawGameScrollbar( { frame, view }: OptionPage, group: 0 | 1, bounds: UiRect, count: number ) {
	const at = view.gameScroll[group]!, first = Math.round( at ) * COLUMNS;
	const prefix = "option-scroll:" + group, ids = verticalScrollIds( prefix );
	// Match the whole action. The second list's own ID also ends in :1.
	const arrow = ( id: string | null ) => id === prefix + ":-1" ? ids.up : id === prefix + ":1" ? ids.down : id;
	const scroll = chatScrollbar(
		prefix,
		optionListTrack( bounds, ...PLATE_INSET ),
		Math.ceil( count / COLUMNS ),
		GAME_LINES,
		gameOptionScrollSteps( group ) - at,
		frame.resources.size,
		frame.full,
		arrow( frame.hover ),
		arrow( frame.pressed )
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	for ( const control of scroll.controls ) {
		const up = control.id === ids.up, down = control.id === ids.down;
		const atEnd = first + GAME_LINES * COLUMNS >= count;
		const id = up ? prefix + ":-1" : down ? prefix + ":1" : control.id;
		frame.controls.push( { ...control, id, disabled: up ? first === 0 : down && atEnd } );
	}
}
