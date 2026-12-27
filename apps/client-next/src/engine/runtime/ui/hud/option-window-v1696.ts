/*
===========================================================================

option-window-v1696.ts - later option window and game sub-tabs

The coordinator owns the option drafts and their existing routes. This
window reads them, places the later controls, and owns only its sub-tab.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { UiRect } from "@/engine/contracts/ui";
import { comboBoxChrome } from "@/engine/foundation/ui/combo-box";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { ResLayout, ResLayoutControl } from "@/engine/foundation/ui/res-layout";
import { resLayoutImagePath } from "@/engine/foundation/ui/res-layout";
import type { GameOptions } from "@/engine/foundation/gameplay/game-options";
import { BRIGHTNESS_STEP_DEFAULT, type VideoOptions } from "@/engine/foundation/rendering/video-options";
import type { InputOptions } from "@/engine/foundation/ui/input-options";
import type { AudioOptions } from "@/engine/foundation/audio/options";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { createResLayoutWindow } from "../res-layout/res-layout";
import { ACTIVATION_DIRTY, ACTIVATION_NONE } from "./hud-view";
import type { InterfaceSkin } from "./interface-skin";

// Port-only, not native (v1.696 interface, #5118): optionwnd.2dt, 0xbf5a2a and 0xdfc350.
const WIDTH = 700, HEIGHT = 500, ROOT_X = 49, ROOT_Y = 60;
const TAB_IDS = [ 10, 14, 15, 16 ] as const, TAB_VALUES = [ 0, 1, 3, 4 ] as const;
const PAGE_IDS = [ 78, 269, 109, 149 ] as const, GAME_TAB_IDS = [ 103, 194, 195, 196 ] as const;
const BUTTON_IDS = [ 5, 6, 8, 9 ] as const;
const BUTTON_ROUTES = [ "option-default", "option-ok", "option-cancel", "option-apply" ] as const;
const BUTTON_LABELS = [ "UIIT_STT_DEFAULT_VALUE", "UIIT_CTL_CONFIRM", "UIIT_CTL_CANCEL", "UIIT_CTL_APPLY" ] as const;
const AUDIO_BOXES = [ 250, 259, 264 ] as const;
const AUDIO_KEYS = [ "bgm", "effects", "environment" ] as const;
const AUDIO_MUTES = [ "muteBgm", "muteEffects", "muteEnvironment" ] as const;
const GAME_ROWS = [
	[
		"beginner",
		"cosStatus",
		"partyStatus",
		"monsterStatus",
		"hideSystemMessages",
		"ownStatus",
		"hideSilkCos",
		"partyBuffs",
		"fortressNames",
		"quickPartyGuide",
		"actionList",
		"compareItem",
		"survey"
	],
	// Port-only, not native (v1.696 interface, #5118): the port's event guide has no later-native row.
	[ "guide", "partyInvites", "exchangeRequests", "whispers", "eventGuide" ],
	[ "ownName", "playerNames", "monsterNames", "npcNames", "guildNames", "ownTitle", "otherTitles" ],
	[ "cameraRotate1", "cameraRotate2", "highQualityIntro", "hpWarning", "mpWarning", "warningSound" ]
] as const;
const EXTRA_LABELS: Readonly<Record<string, readonly [string, string]>> = {
	beginner: [ "UIIT_STT_FIRSTSTEP_MARK_SIGN", "First step mark" ],
	quickPartyGuide: [ "UIIT_STT_QUICKPARTY_OPEN_GUIDE", "Quick party guide" ],
	actionList: [ "UIIT_CTL_ACTION_LIST_ACTIVE", "Action list" ],
	compareItem: [ "UIIT_STT_COMPARE_ITEM_SIGN", "Compare item" ],
	survey: [ "UIIT_STT_OPTION_SURVEY", "Survey" ],
	cameraRotate1: [ "UIIT_CTL_CAMERA_ROTATE_METHOD1", "Camera rotation 1" ],
	cameraRotate2: [ "UIIT_CTL_CAMERA_ROTATE_METHOD2", "Camera rotation 2" ]
};
const FULL_UV: UiRect = [ 0, 0, 1, 1 ];
const GREY = [ .5, .5, .5, 1 ] as const;
const VIDEO_FRAME_SLOT = -3, VIDEO_BRIGHTNESS_SLOT = -2, VIDEO_RESOLUTION_SLOT = -1;
const VIDEO_ROWS_VISIBLE = 12, INPUT_ROWS_VISIBLE = 14, GRID_COLUMNS = 2;
// The input page's "Custom shortcut" strip, 109/78 (type 16).
const INPUT_RULE_ID = 78;
const CHOICE_HEIGHT = 18, SCROLL_OFFSET = 12;
// optionwnd.2dt record ids and type words (0xbf5a2a).
const CHECKBOX_TYPE = 11, ROOT_ID = 98, VIDEO_PAGE = 78, INPUT_PAGE = 109, GAME_PAGE = 149;
const GAME_GRID = 104, INPUT_GRID = 77, SLOT_TYPE = 8, STATIC_TYPE = 5, COMBO_TYPE = 12;
const SLOT_TEXT_ID = 200, SLOT_CHECK_ID = 201, VIDEO_TEXT_ID = 216, VIDEO_COMBO_ID = 217;
const KEY_TEXT_ID = 211, KEY_DESCRIPTION_ID = 212, AUDIO_CHECK_ID = 254, AUDIO_SLIDER_ID = 258;
const DETACHED_COMBO_ID = 15, VIDEO_SCROLL_ID = 465, INPUT_SCROLL_ID = 20;
const WINDOW_MODE_IDS = [ 203, 204 ] as const, VIDEO_BACKGROUND_IDS = [ 14, 462 ] as const;
const VIDEO_CAPTION_IDS = [ 162, 163 ] as const, CAMERA_FIRST_ID = 207, QUALITY_FIRST_ID = 24;
const CAMERA_IDS = [ 24, 25, 207, 208, 209 ] as const, MOUSE_IDS = [ 110, 111 ] as const;
const MOUSE_FIRST_ID = 110, CAMERA_COUNT = 3, PAGE_CAMERA = 2, PAGE_INPUT = 3, PAGE_GAME = 4;
const ROW_SORT_QUANTUM = 8, VIDEO_LABEL_INSET = 9, VIDEO_LABEL_WIDTH = 141;
const VIDEO_COMBO_INSET = 159, VIDEO_COMBO_Y = 4, VIDEO_COMBO_WIDTH = 150, VIDEO_COMBO_HEIGHT = 20;
const SLIDER_THUMB_WIDTH = 16, BUTTON_PRESSED = 2;
// The existing option slider thumb, shared with the v1.150 window.
const SLIDER_THUMB_PATH = nativeImage( "Media/interface/ifcommon/com_scroll_button.ddj" );

/*
================
videoScrollMaxV1696
================
*/
export function videoScrollMaxV1696( rowCount: number ): number {
	return Math.max( 0, Math.ceil( (rowCount - VIDEO_ROWS_VISIBLE) / GRID_COLUMNS ) );
}

/*
================
inputScrollMaxV1696
================
*/
export function inputScrollMaxV1696( rowCount: number ): number {
	return Math.max( 0, Math.ceil( (rowCount - INPUT_ROWS_VISIBLE) / GRID_COLUMNS ) );
}

/*
================
OptionWindowInput
================
*/
export interface OptionWindowInput {
	layout: ResLayout;
	x: number;
	y: number;
	tab: number;
	video: VideoOptions;
	videoRows: readonly { slot: number; key: string; entries: readonly string[]; supported: boolean; }[];
	videoCombo: number;
	videoScroll: number;
	resolutionEntries: readonly string[];
	resolutionIndex: number;
	brightnessEntries: readonly string[];
	frameIndex: number;
	input: InputOptions;
	bindingLabels: readonly string[];
	bindingNames: readonly string[];
	bindingSelected: number;
	bindingScroll: number;
	audio: AudioOptions;
	audioPositions: readonly number[];
	audioMax: number;
	sight: number;
	game: GameOptions;
	gameRows: readonly (readonly [string, number, string, boolean, number])[];
	beginner: boolean;
	beginnerDisabled: boolean;
	copy( key: string ): string;
}

/*
================
createOptionWindowV1696
================
*/
export function createOptionWindowV1696( skin: InterfaceSkin ) {
	let gameTab = 0;
	let openCombo:
		| { rect: UiRect; slot: number; entries: readonly string[]; selected: number; disabled: boolean; }
		| null = null;
	let currentLayout: ResLayout | null = null;
	let window: ReturnType<typeof createResLayoutWindow> | null = null;

	/*
	================
	node

	Keys are opaque: leniently reparented nodes are selected by id and parent.
	================
	*/
	function node( layout: ResLayout, id: number, parent?: number ): ResLayoutControl | undefined {
		return Object.values( layout.controls ).find( value =>
			value.id === id && (parent === undefined || (value.parent && layout.controls[value.parent]?.id === parent))
		);
	}
	/*
	================
	placed
	================
	*/
	function placed( input: OptionWindowInput, control: ResLayoutControl ): UiRect {
		const r = control.rect;
		return [ input.x + r[0] - ROOT_X, input.y + r[1] - ROOT_Y, r[2], r[3] ];
	}
	/*
	================
	art
	================
	*/
	function art( frame: UiAuthoredFrame, input: OptionWindowInput, r: UiRect, stem: string ) {
		const path = resLayoutImagePath( stem, input.layout.images );
		if ( !path ) return;
		frame.paths.push( path );
		if ( frame.resources.has( path ) ) {
			frame.quads.push( { rect: r, texture: path, color: frame.white, uv: FULL_UV, clip: frame.full } );
		}
	}
	/*
	================
	label

	A row caption sits left in its box; a button or tab caption is centred
	on its face.
	================
	*/
	function label( frame: UiAuthoredFrame, value: string, r: UiRect, disabled = false, centred = false ) {
		frame.quads.push(
			...frame.text.quads(
				value,
				r,
				frame.full,
				disabled ? GREY : frame.white,
				centred ? { hAlign: 1, vAlign: 1, overflow: "clip" } : { vAlign: 1 }
			)
		);
	}
	/*
	================
	button
	================
	*/
	function button(
		frame: UiAuthoredFrame,
		input: OptionWindowInput,
		control: ResLayoutControl,
		id: string,
		text: string,
		selected = false
	) {
		const r = placed( input, control );
		art( frame, input, r, control.texture.replace( /_(?:on|off)(?:\.ddj)?$/i, selected ? "_on" : "_off" ) );
		if ( control.type !== CHECKBOX_TYPE ) label( frame, text, r, false, true );
		frame.controls.push( { id, label: text, rect: r, kind: "button", selected } );
	}
	/*
	================
	findSlots
	================
	*/
	function findSlots( layout: ResLayout, parentId: number ): ResLayoutControl[] {
		return Object.values( layout.controls ).filter( c =>
			c.type === SLOT_TYPE && c.parent && layout.controls[c.parent]?.id === parentId
		)
			.sort( ( a, b ) =>
				Math.round( a.rect[1] / ROW_SORT_QUANTUM ) - Math.round( b.rect[1] / ROW_SORT_QUANTUM ) ||
				a.rect[0] - b.rect[0]
			);
	}
	/*
	================
	child
	================
	*/
	function child( layout: ResLayout, slot: ResLayoutControl, id: number ): ResLayoutControl | undefined {
		return slot.children.map( key => layout.controls[key] ).find( c => c?.id === id );
	}
	/*
	================
	gameRow
	================
	*/
	function gameRow( frame: UiAuthoredFrame, input: OptionWindowInput, slot: ResLayoutControl, key: string ) {
		const entry = input.gameRows.find( row => row[0] === key );
		const extra = EXTRA_LABELS[key];
		const caption = entry ? input.copy( entry[2] ) : skin.text( extra?.[0] ?? "", extra?.[1] ?? key );
		const disabled = !entry && key !== "beginner" || key === "beginner" && input.beginnerDisabled;
		const selected = key === "beginner" ?
			input.beginner :
			entry ?
			input.game[entry[0] as keyof GameOptions] :
			false;
		const r = placed( input, slot );
		const textNode = child( input.layout, slot, SLOT_TEXT_ID ),
			checkNode = child( input.layout, slot, SLOT_CHECK_ID );
		art( frame, input, r, "interface/option/opt_key2_long" + (disabled ? "_disable" : "") );
		if ( textNode ) label( frame, caption, placed( input, textNode ), disabled );
		if ( !checkNode ) return;
		const check = placed( input, checkNode );
		art( frame, input, check, checkNode.texture.replace( "_off", selected ? "_on" : "_off" ) );
		frame.controls.push( {
			id: disabled ? "option-disabled:" + key : key === "beginner" ? "option-beginner" : "option-toggle:" + key,
			label: caption,
			rect: check,
			kind: "button",
			selected,
			disabled
		} );
	}
	/*
	================
	drawGame
	================
	*/
	function drawGame( frame: UiAuthoredFrame, input: OptionWindowInput ) {
		for ( let i = 0; i < GAME_TAB_IDS.length; i++ ) {
			const tab = node( input.layout, GAME_TAB_IDS[i]!, GAME_PAGE );
			if ( tab ) {
				button(
					frame,
					input,
					tab,
					"option-game-tab:" + i,
					skin.text( tab.textKey, input.copy( tab.textKey ) ),
					gameTab === i
				);
			}
		}
		const slots = findSlots( input.layout, GAME_GRID ), rows = GAME_ROWS[gameTab]!;
		for ( let i = 0; i < rows.length && i < slots.length; i++ ) gameRow( frame, input, slots[i]!, rows[i]! );
	}
	/*
	================
	combo
	================
	*/
	function combo(
		frame: UiAuthoredFrame,
		input: OptionWindowInput,
		r: UiRect,
		slot: number,
		caption: string,
		entries: readonly string[],
		selected: number,
		disabled = false
	) {
		const chrome = comboBoxChrome(
			r,
			frame.resources.size,
			frame.full,
			frame.pressed === "option-video-combo:" + slot ?
				BUTTON_PRESSED :
				frame.hover === "option-video-combo:" + slot ?
				1 :
				0
		);
		frame.paths.push( ...chrome.paths );
		frame.quads.push( ...chrome.quads );
		label( frame, input.copy( entries[selected] ?? "" ), chrome.textRect, disabled );
		frame.controls.push( { id: "option-video-combo:" + slot, label: caption, kind: "button", rect: r, disabled } );
		if ( input.videoCombo === slot ) openCombo = { rect: r, slot, entries, selected, disabled };
	}
	/*
	================
	drawChoices
	================
	*/
	function drawChoices( frame: UiAuthoredFrame, input: OptionWindowInput ) {
		const open = openCombo;
		if ( !open ) return;
		const { rect: r, slot, entries, selected, disabled } = open;
		const list: UiRect = [ r[0], r[1] + r[3], r[2], entries.length * CHOICE_HEIGHT ];
		frame.blocks.push( list );
		frame.quads.push( { rect: list, texture: "", uv: FULL_UV, color: [ 0, 0, 0, 1 ], clip: frame.full } );
		for ( let i = 0; i < entries.length; i++ ) {
			const cell: UiRect = [ list[0], list[1] + i * CHOICE_HEIGHT, list[2], CHOICE_HEIGHT ];
			const value = input.copy( entries[i]! );
			label( frame, value, cell, disabled );
			frame.controls.push( {
				id: "option-video-choice:" + slot + ":" + i,
				label: value,
				rect: cell,
				kind: "button",
				disabled,
				selected: i === selected
			} );
		}
	}

	/*
	================
	videoSlot
	================
	*/
	function videoSlot( frame: UiAuthoredFrame, input: OptionWindowInput, slot: ResLayoutControl, index: number ) {
		const row = input.videoRows[index];
		if ( !row ) return;
		const r = placed( input, slot );
		const value = row.slot === VIDEO_FRAME_SLOT ?
			input.frameIndex :
			input.video.records[input.video.active][row.slot] ?? 0;
		art( frame, input, r, slot.texture );
		label(
			frame,
			input.copy( row.key ),
			[ r[0] + VIDEO_LABEL_INSET, r[1], VIDEO_LABEL_WIDTH, r[3] ],
			!row.supported
		);
		combo(
			frame,
			input,
			[ r[0] + VIDEO_COMBO_INSET, r[1] + VIDEO_COMBO_Y, VIDEO_COMBO_WIDTH, VIDEO_COMBO_HEIGHT ],
			row.slot,
			input.copy( row.key ),
			row.entries,
			value,
			!row.supported
		);
	}
	/*
	================
	drawVideo
	================
	*/
	function drawVideo( frame: UiAuthoredFrame, input: OptionWindowInput ) {
		// Port-only, not native (v1.696 interface, #5118): a browser has no native window-mode switch.
		for ( const id of WINDOW_MODE_IDS ) {
			const check = node( input.layout, id, VIDEO_PAGE );
			if ( !check ) continue;
			frame.controls.push( {
				id: "option-window-mode:" + id,
				label: "Window mode",
				rect: placed( input, check ),
				kind: "button",
				disabled: true
			} );
		}
		for ( const id of VIDEO_BACKGROUND_IDS ) {
			const background = node( input.layout, id, VIDEO_PAGE );
			if ( background ) art( frame, input, placed( input, background ), background.texture );
		}
		for ( const id of VIDEO_CAPTION_IDS ) {
			const caption = node( input.layout, id, VIDEO_PAGE );
			if ( caption ) label( frame, input.copy( caption.textKey ), placed( input, caption ) );
		}
		const detached = Object.values( input.layout.controls ).filter( c =>
			c.id === DETACHED_COMBO_ID && c.type === COMBO_TYPE
		).sort( (
			a,
			b
		) => a.rect[0] - b.rect[0] );
		if ( detached[0] ) {
			combo(
				frame,
				input,
				placed( input, detached[0] ),
				VIDEO_RESOLUTION_SLOT,
				input.copy( "UIIT_STT_RESOLUTION" ),
				input.resolutionEntries,
				input.resolutionIndex
			);
		}
		if ( detached[1] ) {
			combo(
				frame,
				input,
				placed( input, detached[1] ),
				VIDEO_BRIGHTNESS_SLOT,
				input.copy( "UIIT_STT_LUMINOSITY" ),
				input.brightnessEntries,
				input.video.brightness ?? BRIGHTNESS_STEP_DEFAULT
			);
		}
		for ( let i = 0; i < CAMERA_COUNT; i++ ) {
			const check = node( input.layout, CAMERA_FIRST_ID + i, VIDEO_PAGE );
			if ( check ) {
				button(
					frame,
					input,
					check,
					"option-sight:" + i,
					input.copy(
						[ "UIIT_STT_SIGHT_FREE", "UIIT_STT_SIGHT_THIRD_PERSON", "UIIT_STT_SIGHT_QUATER_VIEW" ][i]!
					),
					input.sight === i
				);
			}
		}
		for ( let i = 0; i < GRID_COLUMNS; i++ ) {
			const tab = node( input.layout, QUALITY_FIRST_ID + i, VIDEO_PAGE );
			if ( tab ) {
				button(
					frame,
					input,
					tab,
					"option-video-record:" + i,
					input.copy( tab.textKey ),
					input.video.active === i
				);
			}
		}
		const slots = findSlots( input.layout, VIDEO_PAGE );
		const first = Math.min(
			videoScrollMaxV1696( input.videoRows.length ),
			Math.round( input.videoScroll )
		) * GRID_COLUMNS;
		for ( let i = 0; i < VIDEO_ROWS_VISIBLE && i < slots.length; i++ ) {
			videoSlot( frame, input, slots[i]!, first + i );
		}
		scrollButtons( frame, input, VIDEO_SCROLL_ID, VIDEO_PAGE, "option-video" );
		drawChoices( frame, input );
	}
	/*
	================
	scrollButtons
	================
	*/
	function scrollButtons(
		frame: UiAuthoredFrame,
		input: OptionWindowInput,
		id: number,
		parent: number,
		prefix: string
	) {
		const bar = node( input.layout, id, parent );
		if ( !bar ) return;
		const r = placed( input, bar ), ids = verticalScrollIds( prefix );
		frame.controls.push( {
			id: ids.up,
			label: "Scroll up",
			kind: "button",
			rect: [ r[0], r[1], r[2], SCROLL_OFFSET ]
		} );
		frame.controls.push( {
			id: ids.down,
			label: "Scroll down",
			kind: "button",
			rect: [ r[0], r[1] + r[3] - SCROLL_OFFSET, r[2], SCROLL_OFFSET ]
		} );
	}
	/*
	================
	drawInput
	================
	*/
	function drawInput( frame: UiAuthoredFrame, input: OptionWindowInput ) {
		for ( let i = 0; i < GRID_COLUMNS; i++ ) {
			const radio = node( input.layout, MOUSE_FIRST_ID + i, INPUT_PAGE );
			if ( radio ) {
				button(
					frame,
					input,
					radio,
					"option-mouse:" + i,
					input.copy( [ "UIIT_STT_USE_WHEEL_TO_USE_SKILL", "UIIT_STT_USE_WHEEL_TO_CHANGE_SIGHT" ][i]! ),
					input.input.mouseMode === i
				);
			}
		}
		const slots = findSlots( input.layout, INPUT_GRID );
		const first = Math.min(
			inputScrollMaxV1696( input.bindingLabels.length ),
			Math.round( input.bindingScroll )
		) * GRID_COLUMNS;
		for ( let i = 0; i < INPUT_ROWS_VISIBLE && i < slots.length; i++ ) {
			drawBinding( frame, input, slots[i]!, first + i );
		}
		scrollButtons( frame, input, INPUT_SCROLL_ID, INPUT_PAGE, "option-input" );
		// The key-list strip 78 (a tab face over the binding grid) carries
		// UIIT_STT_SHORTENKEY_USER_RULE; the layout draws only its art.
		const userRule = node( input.layout, INPUT_RULE_ID, INPUT_PAGE );
		if ( userRule ) label( frame, input.copy( userRule.textKey ), placed( input, userRule ), false, true );
	}
	/*
	================
	drawBinding
	================
	*/
	function drawBinding( frame: UiAuthoredFrame, input: OptionWindowInput, slot: ResLayoutControl, index: number ) {
		if ( index >= input.bindingLabels.length ) return;
		const r = placed( input, slot ),
			name = child( input.layout, slot, KEY_DESCRIPTION_ID ),
			key = child( input.layout, slot, KEY_TEXT_ID );
		const caption = input.copy( input.bindingLabels[index]! );
		art( frame, input, r, slot.texture );
		if ( name ) label( frame, caption, placed( input, name ) );
		if ( key ) label( frame, input.bindingNames[index] ?? "", placed( input, key ) );
		frame.controls.push( {
			id: "option-bind:" + index,
			label: caption,
			rect: r,
			kind: "button",
			captureKeys: true,
			selected: input.bindingSelected === index
		} );
	}
	/*
	================
	drawAudio
	================
	*/
	function drawAudio( frame: UiAuthoredFrame, input: OptionWindowInput ) {
		for ( let i = 0; i < AUDIO_BOXES.length; i++ ) drawAudioRow( frame, input, i );
	}
	/*
	================
	drawAudioRow
	================
	*/
	function drawAudioRow( frame: UiAuthoredFrame, input: OptionWindowInput, i: number ) {
		const box = AUDIO_BOXES[i]!,
			slider = node( input.layout, AUDIO_SLIDER_ID, box ),
			check = node( input.layout, AUDIO_CHECK_ID, box );
		if ( !slider || !check ) return;
		const key = AUDIO_KEYS[i]!, mute = AUDIO_MUTES[i]!, r = placed( input, slider );
		const position = input.audioPositions[i] ?? 0;
		art( frame, input, r, slider.texture );
		frame.paths.push( SLIDER_THUMB_PATH );
		if ( frame.resources.has( SLIDER_THUMB_PATH ) ) {
			frame.quads.push( {
				rect: [
					r[0] + (r[2] - SLIDER_THUMB_WIDTH) * position / input.audioMax,
					r[1],
					SLIDER_THUMB_WIDTH,
					r[3]
				],
				texture: SLIDER_THUMB_PATH,
				uv: FULL_UV,
				color: frame.white,
				clip: frame.full
			} );
		}
		frame.controls.push( {
			id: "option-audio:" + key,
			label: key,
			kind: "range",
			rect: r,
			min: 0,
			max: input.audioMax,
			value: String( position )
		} );
		button(
			frame,
			input,
			check,
			"option-mute:" + mute,
			input.copy( "UIIT_STT_SOUND_ELEMINATE" ),
			input.audio[mute]
		);
	}
	/*
	================
	prepare
	================
	*/
	function prepare( input: OptionWindowInput ) {
		if ( currentLayout === input.layout && window ) return;
		currentLayout = input.layout;
		window = createResLayoutWindow( input.layout );
		for ( const control of Object.values( input.layout.controls ) ) {
			if (
				control.type === SLOT_TYPE || control.id === DETACHED_COMBO_ID && control.type === COMBO_TYPE ||
				control.parent === input.layout.root.key &&
					(control.id === VIDEO_TEXT_ID || control.id === VIDEO_COMBO_ID)
			) window.hide( control.key );
		}
	}
	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, input: OptionWindowInput ) {
		// Port-only, not native (v1.696 interface, #5118): the later option window replaces CIFOption only when ready.
		prepare( input );
		openCombo = null;
		const instance = window!;
		const active = input.tab === PAGE_CAMERA ? 0 : input.tab;
		// Empty overrides suppress authored designer placeholders, including reparented statics.
		for ( const control of Object.values( input.layout.controls ) ) {
			if ( control.type === STATIC_TYPE || control.parent === null ) {
				instance.setText( control.key, control.textKey ? input.copy( control.textKey ) : "" );
			}
		}
		for ( let i = 0; i < PAGE_IDS.length; i++ ) {
			const page = node( input.layout, PAGE_IDS[i]!, ROOT_ID );
			if ( page ) instance.show( page.key, active === TAB_VALUES[i] );
		}
		for ( const id of [ ...TAB_IDS, ...BUTTON_IDS ] ) {
			const control = node( input.layout, id, ROOT_ID );
			if ( control ) instance.hide( control.key );
		}
		for ( const id of GAME_TAB_IDS ) {
			const control = node( input.layout, id, GAME_PAGE );
			if ( control ) instance.hide( control.key );
		}
		for ( const id of WINDOW_MODE_IDS ) {
			const check = node( input.layout, id, VIDEO_PAGE );
			if ( check ) instance.setTint( check.key, GREY );
		}
		for ( const id of CAMERA_IDS ) {
			const control = node( input.layout, id, VIDEO_PAGE );
			if ( control ) instance.hide( control.key );
		}
		for ( const id of MOUSE_IDS ) {
			const control = node( input.layout, id, INPUT_PAGE );
			if ( control ) instance.hide( control.key );
		}
		for ( const box of AUDIO_BOXES ) {
			const check = node( input.layout, AUDIO_CHECK_ID, box ),
				slider = node( input.layout, AUDIO_SLIDER_ID, box );
			if ( check ) instance.hide( check.key );
			if ( slider ) instance.hide( slider.key );
		}
		frame.blocks.push( [ input.x, input.y, WIDTH, HEIGHT ] );
		instance.draw( frame, input.x, input.y );
		for ( let i = 0; i < TAB_IDS.length; i++ ) {
			const tab = node( input.layout, TAB_IDS[i]!, ROOT_ID );
			if ( tab ) {
				button(
					frame,
					input,
					tab,
					"option-tab:" + TAB_VALUES[i],
					input.copy( tab.textKey ),
					active === TAB_VALUES[i]
				);
			}
		}
		for ( let i = 0; i < BUTTON_IDS.length; i++ ) {
			const control = node( input.layout, BUTTON_IDS[i]!, ROOT_ID );
			if ( control ) button( frame, input, control, BUTTON_ROUTES[i]!, input.copy( BUTTON_LABELS[i]! ) );
		}
		if ( active === 0 ) drawVideo( frame, input );
		if ( active === 1 ) drawAudio( frame, input );
		if ( active === PAGE_INPUT ) drawInput( frame, input );
		if ( active === PAGE_GAME ) drawGame( frame, input );
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ) {
		if ( !id.startsWith( "option-game-tab:" ) ) return ACTIVATION_NONE;
		const index = Number( id.slice( "option-game-tab:".length ) );
		if ( Number.isInteger( index ) && index >= 0 && index < GAME_TAB_IDS.length ) gameTab = index;
		return ACTIVATION_DIRTY;
	}
	return { draw, activate };
}
