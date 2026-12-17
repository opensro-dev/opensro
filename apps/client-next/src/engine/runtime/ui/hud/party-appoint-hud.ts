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
		!social?.leader || selected === 0 || selected === social.self ||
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
	social: SocialState | undefined,
	selected: number,
	frame: UiRect,
	copy: ( key: string ) => string,
	button: (
		id: string,
		value: string,
		x: number,
		y: number,
		width?: number,
		disabled?: boolean
	) => void
): void {
	if ( !social?.leader || social.self !== social.leader ) return;
	const underY = frame[1] + frame[3] + 4;
	button( "party-summon-open", copy( "UIIT_CTL_PARTY_SUMMON" ), frame[0] + 8, underY, 96 );
	const canAppoint = partyAppointReady( social, selected );
	button(
		canAppoint ? "party-appoint" : "party-appoint-disabled",
		copy( "UIIT_CTL_PARTY_APPOINT_MASTER" ) || "Appoint",
		frame[0] + 112,
		underY,
		96,
		!canAppoint
	);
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
target fills an empty pick on the v1.150 chrome.
================
		*/
		sync( social: SocialState | undefined, targetGid?: number ) {
			selected = partyAppointSelection( social, selected );
			if ( !selected && targetGid ) selected = partyAppointSelection( social, targetGid );
			return selected;
		},
		/*
================
activate

Handles party-member-select:* and party-appoint.
================
		*/
		activate(
			id: string,
			social: SocialState | undefined,
			send: ( command: { kind: "party-appoint"; id: number; } ) => void
		): boolean {
			if ( id.startsWith( "party-member-select:" ) ) {
				selected = Number( id.slice( 20 ) );
				return true;
			}
			if ( id !== "party-appoint" ) return false;
			const memberId = partyAppointSelection( social, selected );
			if ( memberId ) {
				send( { kind: "party-appoint", id: memberId } );
				selected = 0;
			}
			return true;
		}
	};
}
