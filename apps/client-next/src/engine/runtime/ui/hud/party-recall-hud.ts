/*
===========================================================================

party-recall-hud.ts - the Forgotten World recall roster's window state

The roster itself lives in the social state (0xB519); this owner holds
whether the window is up, the row the leader selected and the rows still
waiting on a pick. A request arms the window for the *next* roster, never
the one already held, so reopening the attendant cannot flash the previous
rows. The window closes when the roster goes away, when the local player
stops leading the party, or when the leader closes it.

The selection and the wait are the v1.188 client's CNIFSummonPartyUserWnd
rules (finding forgotten-world-party-recall-exit-v1188.md, claim 5): a
click selects a row (6096E0), Summon sends the selected member (607C80)
and holds that row for 20 s (607C20 arms timer 100 for 20000 ms, 607C50
releases it), and Summon is enabled only for a selected row whose status
is possible and that is not waiting (607730).

===========================================================================
*/
import type { SocialState } from "@/engine/foundation/gameplay/social";
import { RECALL_POSSIBLE } from "@/engine/foundation/gameplay/party-recall";

// 607C20: the slot's timer 100 runs 0x4E20 ms after a pick.
export const RECALL_PICK_WAIT_MS = 20000;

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
	// The selected member's id (the window's +0x7C0 slot), or 0.
	let selected = 0;
	// Member id -> the time its pick wait ends (each slot's +0x4F8 flag).
	const waits = new Map<number, number>();
	/*
	================
	reset
	================
	*/
	function reset() {
		selected = 0;
		waits.clear();
	}
	/*
	================
	canSummon

	607730: a selected row whose status is possible and that is not waiting.
	================
	*/
	function canSummon( now: number ): boolean {
		const row = held?.rows.find( candidate => candidate.gid === selected );
		return !!row && row.status === RECALL_POSSIBLE && !((waits.get( selected ) ?? 0) > now);
	}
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
player no longer leads the party. A selected member who left the roster
is unselected. Reports a visibility change.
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
				reset();
			} else if ( selected && !roster.rows.some( row => row.gid === selected ) ) {
				selected = 0;
			}
			held = roster;
			return shown !== was;
		},
		/*
================
tick

Releases every wait that ended by now (607C50). Reports a change, so the
Summon button redraws enabled.
================
		*/
		tick( now: number ): boolean {
			let changed = false;
			for ( const [gid, until] of waits ) {
				if ( until > now ) continue;
				waits.delete( gid );
				changed = true;
			}
			return changed;
		},
		/*
================
select
================
		*/
		select( gid: number ) {
			selected = gid;
		},
		/*
================
selected
================
		*/
		selected() {
			return selected;
		},
		canSummon,
		/*
================
summon

The Summon click (607C80): the member to send, now held for
RECALL_PICK_WAIT_MS, or 0 when Summon is disabled.
================
		*/
		summon( now: number ): number {
			if ( !canSummon( now ) ) return 0;
			waits.set( selected, now + RECALL_PICK_WAIT_MS );
			return selected;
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
			reset();
		}
	};
}
