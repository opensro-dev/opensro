/*
===========================================================================

experimental-hud.ts - saved and draft experimental preferences

Opening starts a fresh draft on the first tab. Only Confirm changes
effective preferences; closing or Escape leaves the saved value intact.
The window's tabs only choose which rows show;
every tab edits the same draft.

===========================================================================
*/

import {
	experimentalOptions,
	V1696_INTERFACE_ROW_VISIBLE,
	type ExperimentalKey,
	type ExperimentalOptions,
	renderScales,
	uiScaleStop
} from "@/engine/foundation/ui/experimental-options";
import { OTHER_PLAYER_EFFECT_LABELS, OTHER_PLAYER_EFFECTS_STEPS } from "@/engine/foundation/animation/effect-owner";
import { chatTranslateLanguageLabel, stepChatTranslateLanguage } from "@/engine/foundation/ui/chat-translate";
import {
	applyPetGearFilterAction,
	type PetGearFilter,
	petGearFilter,
	petGearFilterEqual,
	petGearFilterSummary,
	petGearPlateColor
} from "@/engine/foundation/gameplay/pet-gear-filter";
import type { SessionState } from "@/engine/contracts/session";
import type { BackgroundInstallPauseReason, BackgroundInstallStatus } from "@/engine/contracts/assets";
import {
	EXPERIMENTAL_TABS,
	experimentalRows,
	type ExperimentalRow,
	type ExperimentalTab
} from "@/engine/foundation/ui/experimental-tabs";
import {
	EXPERIMENTAL_COLUMN_GAP,
	EXPERIMENTAL_COLUMN_WIDTH,
	EXPERIMENTAL_HEAD_HEIGHT,
	EXPERIMENTAL_INDENT,
	EXPERIMENTAL_NUMERIC_LABEL_RIGHT,
	EXPERIMENTAL_ROW_HEIGHT,
	EXPERIMENTAL_STATUS_LEFT,
	EXPERIMENTAL_TEXT_GAP
} from "@/engine/foundation/ui/experimental-list";
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { UiFrame } from "../frame/frame-contract";

const HEAD_FULL_UV: UiRect = [ 0, 0, 1, 1 ];
const EXPERIMENTAL_COLUMN_LEFT = 27;
const EXPERIMENTAL_DIM_ALPHA = 0.5;
const EXPERIMENTAL_ROW_HOVER: UiQuad["color"] = [ 1, 0.85, 0.55, 0.12 ];
const EXPERIMENTAL_HEAD_BAR = 28;
const EXPERIMENTAL_HEAD_TEXT_INSET = 12;
const EXPERIMENTAL_BUTTON_PITCH = 103;
const EXPERIMENTAL_FOOTER_TOP = 46;
const EXPERIMENTAL_FOOTER_EDGE = 5;
const EXPERIMENTAL_FOOTER_DEFS = [
	[ 0, "GDR_OPTION_BTN_DEF", "experimental-default" ],
	[ 1, "GDR_OPTION_BTN_OK", "experimental-confirm" ],
	[ 2, "GDR_OPTION_BTN_CANC", "experimental-cancel" ]
] as const;

// Port-only, custom: confirms the window, then opens the skill bar key window.
export const EXPERIMENTAL_KEY_EDITOR_ID = "experimental-quickbar-key-editor:open";
const EXPERIMENTAL_TAB_COUNT = EXPERIMENTAL_TABS.length;

/*
================
experimentalTabs

Port-only, not native. The shard's published reference is the capability;
a saved local preference cannot reveal an option the shard has disabled.
The same rule hides the HD row (#2800): it is listed only while the
published build carries the set's index (the main pack index certifies
it; hdAvailable). The v1.696 interface row is listed only when
v1696RowVisible is true; its default V1696_INTERFACE_ROW_VISIBLE is true
since the HUD is complete (#5118). A section left with no rows goes with it,
then a tab left with no sections.
================
*/
export function experimentalTabs(
	session: SessionState | null | undefined,
	hdAvailable: boolean,
	v1696RowVisible = V1696_INTERFACE_ROW_VISIBLE,
	attackPetExpansion = false
): readonly ExperimentalTab[] {
	const guide = session?.phase === "world" && !!session.huntingGuide?.overlay;
	const listed = ( row: ExperimentalRow ) =>
		(guide || row.key !== "monsterGuide") && (hdAvailable || row.key !== "hdTextures") &&
		(v1696RowVisible || row.key !== "v1696Interface") &&
		(attackPetExpansion || (row.key !== "petFilterPetGear" && row.key !== "petGearFilter"));
	return EXPERIMENTAL_TABS
		.map( tab => ({
			...tab,
			sections: tab.sections
				.map( section => ({ ...section, rows: section.rows.filter( listed ) }) )
				.filter( section => section.rows.length > 0 )
		}) )
		.filter( tab => tab.sections.length > 0 );
}

// Bytes in one gibibyte and one mebibyte, for the whole-game row's
// storage figures.
const INSTALL_GIB_BYTES = 1 << 30;
const INSTALL_MIB_BYTES = 1 << 20;

// Why the whole-game pass waits, as the row tells it (#3926).
const INSTALL_PAUSE_TEXT: Record<BackgroundInstallPauseReason, string> = {
	"data-saver": "Paused: data saver is on",
	"slow-network": "Paused: the connection is slow",
	"quota": "Paused: not enough storage room"
};

/*
================
installBytesText

A storage figure the way the row shows it: a decimal of GB once it is
that large, whole MB below.
================
*/
function installBytesText( bytes: number ): string {
	if ( bytes >= INSTALL_GIB_BYTES ) return (bytes / INSTALL_GIB_BYTES).toFixed( 1 ) + " GB";
	return Math.round( bytes / INSTALL_MIB_BYTES ) + " MB";
}

/*
================
installStatusText

The whole-game row's live tail (#3926), drawn after its description: how
far the install has got, why the rest is waiting when it is, and the
storage it lives in - used against the quota, and whether the browser
keeps it between visits. "" before the worker has reported, so the row
reads as its static description alone.
================
*/
export function installStatusText( status: BackgroundInstallStatus | null ): string {
	if ( !status || status.phase === "waiting" ) return "";
	const segments: string[] = [];
	if ( status.phase === "paused" && status.pauseReason ) {
		segments.push( INSTALL_PAUSE_TEXT[status.pauseReason] );
	} else if ( status.phase === "essential" ) {
		segments.push( `Essentials ${status.installed} of ${status.essentialsTotal}` );
	} else if ( status.phase === "rest" ) {
		segments.push( `${status.installed} of ${status.total} files` );
	} else if ( status.wholeGame && status.restTotal > 0 && status.installed + status.failed >= status.total ) {
		segments.push( "The whole game is on this device" );
	} else if ( status.installed > status.essentialsTotal ) {
		segments.push( `${status.installed} of ${status.total} files` );
	} else if ( status.restTotal > 0 ) {
		segments.push( "Essentials are in" );
	}
	if ( status.storage ) {
		segments.push(
			`${installBytesText( status.storage.usage )} of ${installBytesText( status.storage.quota )} stored`
		);
		segments.push( status.storage.persisted ? "Kept between visits" : "The browser may clear it" );
	}
	return segments.length ? " " + segments.join( " · " ) : "";
}

// A press that moved less than this (in pixels, as the platform's touch
// hold slop) and stepped no row is still a click on the row.
const EXPERIMENTAL_CLICK_SLOP = 8;

/*
================
createExperimentalHud
================
*/
export function createExperimentalHud() {
	// scroll is the list's row step. A drag carries its pixels until they
	// make whole rows, and remembers how far it travelled for the click test.
	let saved = experimentalOptions(), draft = saved, tab = 0, scroll = 0;
	let petGearModal: PetGearFilter | null = null;
	let dragCarry = 0, dragTravel = 0, dragStepped = false;
	return {
		/*
		================
		restore
		================
		*/
		restore( value: ExperimentalOptions ) {
			saved = experimentalOptions( value );
			draft = saved;
		},
		/*
		================
		open
		================
		*/
		open() {
			draft = saved;
			tab = 0;
			scroll = 0;
			petGearModal = null;
		},
		openPetGearFilter() {
			petGearModal = draft.petGearFilter;
		},
		closePetGearFilter() {
			petGearModal = null;
		},
		petGearFilterDraft() {
			return petGearModal;
		},
		petGearPlate( refObjId: number, tint: number, attackPetExpansion: boolean ) {
			return petGearPlateColor(
				refObjId,
				tint,
				attackPetExpansion && saved.petPickupFilter && saved.petFilterPetGear
			);
		},
		activate(
			id: string,
			tabs: readonly ExperimentalTab[],
			range: number
		): "none" | "confirm" | "cancel" | "handled" {
			if ( petGearModal && id.startsWith( "pet-gear-filter-" ) ) {
				if ( id === "pet-gear-filter-done" ) {
					draft = { ...draft, petGearFilter: petGearFilter( petGearModal ) };
					petGearModal = null;
				} else if ( id === "pet-gear-filter-cancel" || id === "pet-gear-filter-close" ) {
					petGearModal = null;
				} else {
					const updated = applyPetGearFilterAction( id, petGearModal );
					if ( updated ) petGearModal = updated;
				}
				return "handled";
			}
			if ( !id.startsWith( "experimental-" ) ) return "none";
			if ( id === "experimental-scroll-up" || id === "experimental-scroll-down" ) {
				scroll = Math.max( 0, Math.min( Math.max( 0, range ), scroll + (id.endsWith( "-up" ) ? -1 : 1) ) );
			} else if ( id.startsWith( "experimental-tab:" ) ) {
				const index = Number( id.slice( 17 ) );
				if ( Number.isInteger( index ) && index >= 0 && index < EXPERIMENTAL_TAB_COUNT ) {
					tab = index;
					scroll = 0;
				}
			} else if ( id.startsWith( "experimental-render-scale:" ) ) {
				const scale = renderScales().find( s =>
					s === Number( id.slice( "experimental-render-scale:".length ) )
				);
				if ( scale !== undefined ) draft = { ...draft, renderScale: scale };
			} else if ( id.startsWith( "experimental-other-player-effects:" ) ) {
				const step = OTHER_PLAYER_EFFECTS_STEPS.find(
					s => s === id.slice( "experimental-other-player-effects:".length )
				);
				if ( step !== undefined ) draft = { ...draft, otherPlayerEffects: step };
			} else if ( id === "experimental-pet-gear-filter:open" ) petGearModal = draft.petGearFilter;
			else if ( id === "experimental-chat-translate-language:prev" && draft.chatAutoTranslate ) {
				draft = {
					...draft,
					chatTranslateLanguage: stepChatTranslateLanguage( draft.chatTranslateLanguage, -1 )
				};
			} else if ( id === "experimental-chat-translate-language:next" && draft.chatAutoTranslate ) {
				draft = {
					...draft,
					chatTranslateLanguage: stepChatTranslateLanguage( draft.chatTranslateLanguage, 1 )
				};
			} else if ( id === "experimental-default" ) draft = experimentalOptions();
			else if ( id === "experimental-confirm" ) return "confirm";
			else if ( id === EXPERIMENTAL_KEY_EDITOR_ID ) return draft.quickbarKeys ? "confirm" : "handled";
			else if ( id === "experimental-cancel" ) return "cancel";
			else {
				const row = tabs.flatMap( experimentalRows ).find( candidate => candidate.id === id );
				if (
					row && row.key !== "renderScale" && row.key !== "uiScale" && row.key !== "otherPlayerEffects" &&
					row.key !== "petGearFilter" && row.key !== "chatTranslateLanguage" &&
					row.key !== "quickbarKeyEditor"
				) draft = { ...draft, [row.key]: !draft[row.key] };
			}
			return "handled";
		},
		/*
		================
		toggle
		================
		*/
		toggle( key: ExperimentalKey ) {
			draft = { ...draft, [key]: !draft[key] };
		},
		/*
		================
		selectRenderScale

		Port-only, not native. Invalid UI selections leave the draft intact.
		================
		*/
		selectRenderScale( value: number ) {
			const renderScale = renderScales().find( scale => scale === value );
			if ( renderScale === undefined ) return;
			draft = { ...draft, renderScale };
		},
		/*
		================
		selectOtherPlayerEffects

		Port-only, not native (#3921). A step outside the three leaves
		the draft intact.
		================
		*/
		selectOtherPlayerEffects( value: string ) {
			const step = OTHER_PLAYER_EFFECTS_STEPS.find( candidate => candidate === value );
			if ( step === undefined ) return;
			draft = { ...draft, otherPlayerEffects: step };
		},
		/*
		================
		setUiScale

		Port-only, not native. The slider's stop becomes the draft's UI size;
		a value off the slider leaves the draft intact.
		================
		*/
		setUiScale( value: number ) {
			const uiScale = uiScaleStop( value );
			if ( uiScale === undefined ) return;
			draft = { ...draft, uiScale };
		},
		/*
		================
		setPetGearFilter

		Port-only, not native (SRO_ATTACK_PET_EXPANSION). Updates the draft's
		attack-pet gear filter rules.
		================
		*/
		setPetGearFilter( value: PetGearFilter ) {
			draft = { ...draft, petGearFilter: petGearFilter( value ) };
		},
		/*
		================
		selectTab
		================
		*/
		selectTab( index: number ) {
			if ( !Number.isInteger( index ) || index < 0 || index >= EXPERIMENTAL_TAB_COUNT ) {
				throw Error( "Invalid experimental tab" );
			}
			tab = index;
			scroll = 0;
		},
		/*
		================
		focus - jump to an available guide row without changing its value.
		================
		*/
		focus( targetTab: number, targetScroll: number ) {
			tab = Math.max( 0, Math.min( EXPERIMENTAL_TAB_COUNT - 1, targetTab ) );
			scroll = Math.max( 0, targetScroll );
		},
		/*
		================
		scroll

		Moves the list by delta items, held inside [0, range].
		================
		*/
		scroll( delta: number, range: number ) {
			scroll = Math.max( 0, Math.min( Math.max( 0, range ), scroll + delta ) );
		},
		/*
		================
		drag

		A thumb or touch drag: pixels toward the list's end, stepPixels per
		row. The list moves a whole row once the carry passes half a row
		either way, so a pixel of jitter never moves it.
		================
		*/
		drag( pixels: number, stepPixels: number, range: number ) {
			dragCarry += pixels;
			dragTravel += Math.abs( pixels );
			const steps = Math.sign( dragCarry ) * Math.floor( Math.abs( dragCarry ) / stepPixels + 0.5 );
			if ( steps === 0 ) return;
			dragCarry -= steps * stepPixels;
			dragStepped = true;
			scroll = Math.max( 0, Math.min( Math.max( 0, range ), scroll + steps ) );
		},
		/*
		================
		endDrag

		Ends the drag; true when it was a click: it stayed inside the slop
		and stepped no row.
		================
		*/
		endDrag() {
			const click = !dragStepped && dragTravel < EXPERIMENTAL_CLICK_SLOP;
			dragCarry = 0;
			dragTravel = 0;
			dragStepped = false;
			return click;
		},
		handleDrag(
			id: string,
			dy: number,
			range: number,
			page: ExperimentalTab | undefined,
			controls: readonly UiControl[]
		): boolean {
			const onRow = !!page && experimentalRows( page ).some( row => row.id === id );
			if ( id === "experimental-scroll-thumb" ) {
				const up = controls.find( c => c.id === "experimental-scroll-up" ),
					down = controls.find( c => c.id === "experimental-scroll-down" );
				const travel = up && down ? Math.max( 1, down.rect[1] - up.rect[1] - 32 ) : 1;
				if ( range > 0 ) {
					dragCarry += dy;
					dragTravel += Math.abs( dy );
					const steps = Math.sign( dragCarry ) * Math.floor( Math.abs( dragCarry ) / (travel / range) + 0.5 );
					if ( steps !== 0 ) {
						dragCarry -= steps * (travel / range);
						dragStepped = true;
						scroll = Math.max( 0, Math.min( Math.max( 0, range ), scroll + steps ) );
					}
				}
				return true;
			}
			if ( onRow ) {
				dragCarry += -dy;
				dragTravel += Math.abs( -dy );
				const steps = Math.sign( dragCarry ) *
					Math.floor( Math.abs( dragCarry ) / EXPERIMENTAL_ROW_HEIGHT + 0.5 );
				if ( steps !== 0 ) {
					dragCarry -= steps * EXPERIMENTAL_ROW_HEIGHT;
					dragStepped = true;
					scroll = Math.max( 0, Math.min( Math.max( 0, range ), scroll + steps ) );
				}
				return true;
			}
			return false;
		},
		handleDragEnd( id: string, tabs: readonly ExperimentalTab[] ): "none" | "consumed" | "activate" {
			if (
				id !== "experimental-scroll-thumb" && !tabs.flatMap( experimentalRows ).some( row => row.id === id )
			) {
				return "none";
			}
			const click = !dragStepped && dragTravel < EXPERIMENTAL_CLICK_SLOP;
			dragCarry = 0;
			dragTravel = 0;
			dragStepped = false;
			return click && id !== "experimental-scroll-thumb" ? "activate" : "consumed";
		},
		/*
		================
		reset
		================
		*/
		reset() {
			draft = experimentalOptions();
		},
		/*
		================
		confirm
		================
		*/
		confirm() {
			saved = draft;
			return saved;
		},
		/*
		================
		state
		================
		*/
		state() {
			return { saved, draft, tab, scroll };
		}
	};
}

// The row is one line. Hover also explains prerequisites, pending edits and install progress.
export function experimentalHelp(
	row: ExperimentalRow,
	enabled: boolean,
	inactive: boolean,
	changed: boolean,
	installStatus: string
) {
	return [
		row.label + (enabled ? "  ON" : "  OFF"),
		row.help ?? row.description,
		inactive ? "Enable the pickup filter for this setting to take effect." : "",
		changed ? "Unsaved change. Press Confirm to keep this setting." : "",
		installStatus
	].filter( Boolean ).join( "\n" );
}

/*
================
drawExperimentalSectionHead

Draws one Experimental section header bar across both columns.
================
*/
export function drawExperimentalSectionHead(
	frame: UiFrame,
	px: number,
	py: number,
	y: number,
	ink: UiQuad["color"],
	jade: UiQuad["color"]
): UiRect {
	const bounds: UiRect = [
		px + EXPERIMENTAL_COLUMN_LEFT,
		py + y + (EXPERIMENTAL_HEAD_HEIGHT - EXPERIMENTAL_HEAD_BAR) / 2,
		EXPERIMENTAL_COLUMN_WIDTH * 2 + EXPERIMENTAL_COLUMN_GAP,
		EXPERIMENTAL_HEAD_BAR
	];
	frame.quads.push(
		{ rect: bounds, color: ink, texture: "", uv: HEAD_FULL_UV, clip: frame.full },
		{
			rect: [ bounds[0], bounds[1], 3, bounds[3] ],
			color: jade,
			texture: "",
			uv: HEAD_FULL_UV,
			clip: frame.full
		}
	);
	return [ bounds[0] + EXPERIMENTAL_HEAD_TEXT_INSET, bounds[1], bounds[2] - EXPERIMENTAL_HEAD_TEXT_INSET, bounds[3] ];
}

/*
================
experimentalRowMeta

Computes one Experimental row's column offset, indent, dimmed alpha, changed
state, and label bounds, and paints its background plate + accent bar.
================
*/
export function experimentalRowMeta(
	frame: UiFrame,
	row: ExperimentalRow,
	draft: ExperimentalOptions,
	saved: ExperimentalOptions,
	column: number,
	px: number,
	py: number,
	top: number,
	hovered: boolean,
	ink: UiQuad["color"],
	amber: UiQuad["color"],
	jade: UiQuad["color"]
) {
	const cx = EXPERIMENTAL_COLUMN_LEFT + column * (EXPERIMENTAL_COLUMN_WIDTH + EXPERIMENTAL_COLUMN_GAP);
	const indent = row.parent ? EXPERIMENTAL_INDENT : 0;
	const numeric = row.key === "renderScale" || row.key === "uiScale" ||
		row.key === "otherPlayerEffects" || row.key === "petGearFilter" || row.key === "chatTranslateLanguage" ||
		row.key === "quickbarKeyEditor";
	const alpha = row.parent && !draft[row.parent] ? EXPERIMENTAL_DIM_ALPHA : 1;
	const changed = row.key === "quickbarKeyEditor" ?
		false :
		row.key === "petGearFilter" ?
		!petGearFilterEqual( draft.petGearFilter, saved.petGearFilter ) :
		draft[row.key] !== saved[row.key];
	frame.quads.push( {
		rect: [ px + cx, py + top, EXPERIMENTAL_COLUMN_WIDTH, EXPERIMENTAL_ROW_HEIGHT - 2 ],
		color: hovered ? EXPERIMENTAL_ROW_HOVER : ink,
		texture: "",
		uv: HEAD_FULL_UV,
		clip: frame.full
	} );
	if ( changed || hovered ) {
		frame.quads.push( {
			rect: [ px + cx, py + top + 2, 2, EXPERIMENTAL_ROW_HEIGHT - 6 ],
			color: changed ? amber : jade,
			texture: "",
			uv: HEAD_FULL_UV,
			clip: frame.full
		} );
	}
	const labelInset = (numeric ? 12 : 30) + indent;
	const labelRight = numeric ? EXPERIMENTAL_NUMERIC_LABEL_RIGHT : EXPERIMENTAL_STATUS_LEFT - EXPERIMENTAL_TEXT_GAP;
	return { cx, indent, numeric, alpha, changed, labelInset, labelRight };
}

/*
================
experimentalRowControl

Builds the interactive UiControl for one boolean Experimental option row.
================
*/
export function experimentalRowControl(
	row: ExperimentalRow,
	draft: ExperimentalOptions,
	enabled: boolean,
	changed: boolean,
	installStatus: string,
	px: number,
	py: number,
	cx: number,
	top: number
): UiControl {
	return {
		id: row.id,
		label: row.label,
		kind: "button",
		rect: [ px + cx, py + top, EXPERIMENTAL_COLUMN_WIDTH, EXPERIMENTAL_ROW_HEIGHT ],
		selected: enabled,
		draggable: true,
		helpText: experimentalHelp( row, enabled, !!row.parent && !draft[row.parent], changed, installStatus )
	};
}

/*
================
experimentalFooterButtons

Computes the screen-local rect of one Experimental window footer button.
================
*/
export function experimentalFooterButtons(
	width: number,
	height: number,
	layout: Readonly<Record<string, { readonly size: readonly [number, number]; } | undefined>>
): { readonly key: string; readonly id: string; readonly rect: UiRect; }[] {
	const band = EXPERIMENTAL_FOOTER_TOP - EXPERIMENTAL_FOOTER_EDGE;
	return EXPERIMENTAL_FOOTER_DEFS.map( ( [index, key, id] ) => {
		const size = layout[key]!.size;
		const left = (width - (EXPERIMENTAL_BUTTON_PITCH * 2 + size[0])) / 2;
		const top = height - EXPERIMENTAL_FOOTER_TOP + Math.round( (band - size[1]) / 2 );
		return { key, id, rect: [ Math.round( left ) + index * EXPERIMENTAL_BUTTON_PITCH, top, size[0], size[1] ] };
	} );
}

/*
================
experimentalRowChoices

Button specs for the multi-choice Experimental rows (renderScale,
otherPlayerEffects).
================
*/
export function experimentalRowChoices(
	row: ExperimentalRow,
	draft: ExperimentalOptions,
	px: number,
	py: number,
	cx: number,
	top: number
): readonly {
	readonly id: string;
	readonly label: string;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly selected: boolean;
}[] {
	const width = 54, pitch = 56, left = cx + 150;
	if ( row.key === "renderScale" ) {
		return renderScales().map( ( scale, index ) => ({
			id: row.id + ":" + scale,
			label: scale + "%",
			x: px + left + index * pitch,
			y: py + top,
			width,
			selected: draft.renderScale === scale
		}) );
	}
	if ( row.key === "otherPlayerEffects" ) {
		return OTHER_PLAYER_EFFECTS_STEPS.map( ( step, index ) => ({
			id: row.id + ":" + step,
			label: OTHER_PLAYER_EFFECT_LABELS[step],
			x: px + left + index * pitch,
			y: py + top,
			width,
			selected: draft.otherPlayerEffects === step
		}) );
	}
	return [];
}

/*
================
experimentalRowDescription
================
*/
export function experimentalRowDescription(
	row: ExperimentalRow,
	draft: ExperimentalOptions,
	installStatus: string,
	translateStatus: string
): string {
	if ( row.key === "petGearFilter" ) return petGearFilterSummary( draft.petGearFilter );
	if ( row.key === "chatAutoTranslate" && translateStatus ) return translateStatus;
	if ( row.key === "chatTranslateLanguage" ) {
		return draft.chatAutoTranslate ?
			`Incoming chat translates to ${chatTranslateLanguageLabel( draft.chatTranslateLanguage )}.` :
			row.description;
	}
	return installStatus || row.description;
}
