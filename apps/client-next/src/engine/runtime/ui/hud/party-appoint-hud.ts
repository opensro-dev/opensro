/*
===========================================================================

party-appoint-hud.ts - party master appoint pick and v1.150 under-bar

Port-only, later-native (v1.696): holds the leader's pick for 0x706E,
draws Summon + Appoint under the v1.150 party frame, and accepts the
later window's slot select. The v1.150 pick also follows the world
target when it names a fellow member.

===========================================================================
*/
import type { SocialState } from "@/engine/foundation/gameplay/social";
import type { UiRect } from "@/engine/contracts/ui";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudDrawPrimitives } from "./hud-draw";

/*
================
partyAppointSelection

Keeps the pick only while the leader still has that non-self member.
================
*/
export function partyAppointSelection(
	social: SocialState | undefined,
	selected: number
): number {
	if (
		!social?.leader || social.leader !== social.self || selected === 0 || selected === social.self ||
		!social.members.some( m => m.id === selected )
	) {
		return 0;
	}
	return selected;
}

/*
================
partyAppointReady
================
*/
export function partyAppointReady( social: SocialState | undefined, selected: number ): boolean {
	return partyAppointSelection( social, selected ) !== 0 &&
		!!social?.leader && social.self === social.leader;
}

/*
================
partyAppointUnderBar

Summon + Appoint tabs under the v1.150 party frame (port-drawn).
================
*/
export function partyAppointUnderBar(
	frame: UiAuthoredFrame,
	draw: Pick<HudDrawPrimitives, "button">,
	social: SocialState | undefined,
	selected: number | undefined,
	party: UiRect
): void {
	if ( !social?.leader || social.self !== social.leader ) return;
	const underY = party[1] + party[3] + 4;
	draw.button( frame, {
		id: "party-summon-open",
		value: frame.copy( "UIIT_CTL_PARTY_SUMMON" ),
		x: party[0] + 8,
		y: underY,
		width: 96
	} );
	if ( selected === undefined ) return;
	const canAppoint = partyAppointReady( social, selected );
	draw.button( frame, {
		id: "party-appoint",
		value: frame.copy( "UIIT_CTL_PARTY_APPOINT_MASTER" ) || "Appoint",
		x: party[0] + 112,
		y: underY,
		width: 96,
		disabled: !canAppoint
	} );
}

/*
================
createPartyAppointHud
================
*/
export function createPartyAppointHud() {
	let selected = 0;
	return {
		/*
================
selected
================
		*/
		selected() {
			return selected;
		},
		/*
================
sync

Drops a stale pick when the party or member goes away. The world
target is the current pick on the v1.150 chrome.
================
		*/
		sync( social: SocialState | undefined, targetGid?: number ) {
			selected = partyAppointSelection( social, targetGid ?? selected );
			return selected;
		},
		/*
================
activate

Handles party-member-select:* and party-appoint.
================
		*/
		activate( id: string, social: SocialState | undefined ): number {
			if ( id.startsWith( "party-member-select:" ) ) {
				selected = partyAppointSelection( social, Number( id.slice( "party-member-select:".length ) ) );
				return 0;
			}
			return id === "party-appoint" ? partyAppointSelection( social, selected ) : 0;
		}
	};
}
