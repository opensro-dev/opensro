/*
===========================================================================

experimental-hud.ts - saved and draft experimental preferences

Opening starts a fresh draft on the first tab. Only Confirm changes
effective preferences; closing or Escape leaves the saved value intact.
The window's tabs only choose which rows show;
every tab edits the same draft.

===========================================================================
*/

import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import {
	experimentalOptions,
	V1696_INTERFACE_ROW_VISIBLE,
	type ExperimentalKey,
	type ExperimentalOptions,
	renderScales,
	uiScaleStop
} from "@/engine/foundation/ui/experimental-options";
import { OTHER_PLAYER_EFFECTS_STEPS } from "@/engine/foundation/animation/effect-owner";
import { stepChatTranslateLanguage } from "@/engine/foundation/ui/chat-translate";
import {
	applyPetGearFilterAction,
	type PetGearFilter,
	petGearFilter,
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
import { EXPERIMENTAL_ROW_HEIGHT } from "@/engine/foundation/ui/experimental-list";
import type { UiControl } from "@/engine/contracts/ui";

// The page's scroll bar: its arrows and its thumb.
const SCROLL = verticalScrollIds( "experimental-scroll" );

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
storage it lives in - used against the quota where the browser tells it,
and whether it keeps it between visits. "" before the worker has reported,
so the row reads as its static description alone.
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
		const { usage, quota } = status.storage;
		const room = quota === null ? "" : ` of ${installBytesText( quota )}`;
		segments.push( `${installBytesText( usage )}${room} stored` );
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
			if ( id === SCROLL.up || id === SCROLL.down ) {
				scroll = Math.max( 0, Math.min( Math.max( 0, range ), scroll + (id === SCROLL.up ? -1 : 1) ) );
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
			if ( id === SCROLL.thumb ) {
				const up = controls.find( c => c.id === SCROLL.up ),
					down = controls.find( c => c.id === SCROLL.down );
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
				id !== SCROLL.thumb && !tabs.flatMap( experimentalRows ).some( row => row.id === id )
			) {
				return "none";
			}
			const click = !dragStepped && dragTravel < EXPERIMENTAL_CLICK_SLOP;
			dragCarry = 0;
			dragTravel = 0;
			dragStepped = false;
			return click && id !== SCROLL.thumb ? "activate" : "consumed";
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
