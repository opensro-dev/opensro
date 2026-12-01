/*
===========================================================================

party-recall-hud.ts - the Forgotten World recall roster's visibility

The roster itself lives in the social state (0xB519); this owner holds
only whether the window is up. A request arms the window for the *next*
roster, never the one already held, so reopening the attendant cannot
flash the previous rows. The window closes when the roster goes away, when
the local player stops leading the party, or when the leader closes it.

===========================================================================
*/
import type { SocialState } from "@/engine/foundation/gameplay/social";

/*
================
createPartyRecallHud
================
*/
export function createPartyRecallHud() {
	let shown = false;
	let requested = false;
	// The roster the request must replace: the one already held when the
	// player asked. Undefined means no roster is held, so any answer opens.
	let awaiting: SocialState["partyRecall"] | undefined;
	let held: SocialState["partyRecall"] | undefined;
	return {
		/*
================
request

The attendant's Summon party row: arm the window for the next roster.
================
		*/
		request() {
			requested = true;
			awaiting = held;
		},
		/*
================
sync

Reconcile with the social state: open on a roster newer than the one held
at request time, otherwise close when the roster goes away or the local
player no longer leads the party. Reports a visibility change.
================
		*/
		sync( social: SocialState | null | undefined ): boolean {
			const was = shown,
				leader = !!social?.leader && social.self === social.leader,
				roster = leader ? social?.partyRecall : undefined;
			if ( requested && roster && roster !== awaiting ) {
				shown = true;
				requested = false;
				awaiting = undefined;
			}
			if ( !roster ) {
				shown = false;
			}
			held = roster;
			return shown !== was;
		},
		/*
================
visible
================
		*/
		visible() {
			return shown;
		},
		/*
================
close
================
		*/
		close() {
			shown = false;
			requested = false;
			awaiting = undefined;
		}
	};
}
