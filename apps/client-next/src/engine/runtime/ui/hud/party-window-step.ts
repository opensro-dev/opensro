/*
===========================================================================

party-window-step.ts - draws the Party panel step

The Party panel step: its later-client layout request, the native or v1.696
party window, the party settings box and the appoint bar. ui.ts keeps the
party state and passes the per-frame inputs.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { effectivePartyOptions } from "@/engine/foundation/ui/party-options";
import { partyPortraitGid } from "@/engine/foundation/ui/party-overlay";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import type { HudData, UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";
import { drawPartySettingsBox } from "./party-settings-window";
import { drawPartyPage, drawPartyPortrait, type PartyPaint } from "./party-window";
import type { createPartySettingsHud } from "./party-settings-hud";
import type { PartyWindowInput } from "./party-window-v1696";

// The Party window's own Set button: its id shares the box's prefix, but the box covers it.
const SETTINGS_LAUNCHER = "party-settings";

type PartyWindowOwner = {
	draw( frame: UiAuthoredFrame, input: PartyWindowInput ): UiRect;
};

type PartyWindowStepPaint =
	& PartyPaint
	& Parameters<typeof drawPartySettingsBox>[1]
	& Pick<WindowButtonPaint, "button">;

/*
================
PartyWindowStepView

One frame of the Party panel step.
================
*/
export interface PartyWindowStepView {
	readonly draw: PartyWindowStepPaint;
	readonly frame: UiAuthoredFrame;
	readonly hudData: HudData;
	readonly game: GameplayState | null | undefined;
	readonly compact: boolean;
	readonly v1696: boolean;
	readonly characterLevel: number | undefined;
	readonly sessionCharacter: string | undefined;
	readonly local: GameplayState["vitals"][number] | undefined;
	readonly partyWindow: PartyWindowOwner;
	readonly partySettings: ReturnType<typeof createPartySettingsHud>;
	readonly partyAppoint: {
		sync( social: GameplayState["social"], target: number | undefined ): number | undefined;
	};
	readonly appointUnderBar: (
		frame: UiAuthoredFrame,
		draw: PartyWindowStepPaint,
		social: GameplayState["social"],
		selected: number | undefined,
		party: UiRect
	) => void;
	readonly flexible: boolean;
	readonly requestLayout: () => void;
	readonly takeLayout: () => ResLayout | null;
	readonly popup: () => { readonly frame: UiRect; readonly pane: UiRect; };
	readonly mainPopup: ( popup: { readonly frame: UiRect; readonly pane: UiRect; } ) => void;
	readonly endWindow: ( mark: readonly [number, number, number, number] ) => void;
	readonly copy: ( key: string ) => string;
}

/*
================
drawPartyWindowStep
================
*/
export function drawPartyWindowStep( view: PartyWindowStepView ) {
	const { frame, draw, hudData, game } = view;
	// Port-only, not native (v1.696 interface, #5118): load the party layout only while open.
	// With the index's shared stems (#5148): a layout requested before them
	// resolves shared art to the v1.696 root, which does not publish it.
	if ( !view.compact && view.v1696 ) view.requestLayout();
	const laterParty = !view.compact && view.v1696 ? view.takeLayout() : null;
	const admission = draw.beginWindow( frame );
	const popup = view.popup(),
		social = game?.social;
	const face = hudData.popupArt.portrait,
		localLevel = game?.progression?.level ?? view.characterLevel,
		displayOptions = effectivePartyOptions( social, view.partySettings.chosen() ),
		partyAppointMember = view.partyAppoint.sync(
			game?.v1696Social ? social : undefined,
			laterParty ? undefined : game?.target ?? 0
		);
	const partyFrame = laterParty ?
		view.partyWindow.draw( frame, {
			layout: laterParty,
			social,
			local: view.local,
			localName: view.sessionCharacter ?? social?.localName ?? "",
			localLevel,
			localCountry: game?.guide?.country,
			options: displayOptions,
			ownListing: !!game?.partyMatching?.own,
			appointments: game?.v1696Social === true,
			memberPortrait: ( id, rect ) =>
				drawPartyPortrait( frame, {
					gid: id === 0 || id === social?.self ? game?.localGid : partyPortraitGid( id ),
					rect,
					face
				} ),
			hudCopy: view.copy
		} ) :
		popup.frame;
	if ( !laterParty ) {
		view.mainPopup( popup );
		drawPartyPage( frame, draw, {
			page: hudData.windows.ifparty!,
			slot: hudData.windows.ifpartyslot!,
			pane: popup.pane,
			social,
			local: view.local,
			level: localLevel,
			options: displayOptions,
			ownListing: !!game?.partyMatching?.own,
			face,
			localGid: game?.localGid
		} );
	}
	const draft = view.partySettings.draft();
	if ( draft !== null ) {
		drawPartySettingsBox( frame, draw, { layout: hudData.windows.ifsetpartymode!, draft } );
	}
	view.endWindow( admission );
	if ( draft !== null && !view.flexible ) {
		// In place: ui.ts holds the same array.
		const kept = frame.controls.filter( c => c.id.startsWith( "party-setting" ) && c.id !== SETTINGS_LAUNCHER );
		frame.controls.splice( 0, frame.controls.length, ...kept );
		frame.blocks.push( frame.full );
	}
	if ( draft === null ) {
		view.appointUnderBar(
			frame,
			draw,
			social,
			!laterParty && game?.v1696Social ? partyAppointMember : undefined,
			partyFrame
		);
	}
}
