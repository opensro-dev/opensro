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
import { OTHER_PLAYER_EFFECTS_STEPS } from "@/engine/foundation/animation/effect-owner";
import { type PetGearFilter, petGearFilter } from "@/engine/foundation/gameplay/pet-gear-filter";
import type { SessionState } from "@/engine/contracts/session";
import type { BackgroundInstallPauseReason, BackgroundInstallStatus } from "@/engine/contracts/assets";
import {
	EXPERIMENTAL_TABS,
	type ExperimentalRow,
	type ExperimentalTab
} from "@/engine/foundation/ui/experimental-tabs";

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
		changed ? "Unsaved change. Press OK to keep this setting." : "",
		installStatus
	].filter( Boolean ).join( "\n" );
}
