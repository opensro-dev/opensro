/*
===========================================================================

party-summon-hud.ts - the party summon window's visibility

The roster itself lives in the social state (0xB4C6 kind 1); this
owner holds only whether the window is up.
The leader asks for the roster from the party window; the window opens
when that answer lands, however many frames it takes, and never on the
roster held from before the click. A refusal ends the wait. The window
closes when the party or its lead goes away (nothing is left to summon
into) or the leader closes it; a refreshed roster while it is up just
redraws it.

===========================================================================
*/
import type { SocialState } from "@/engine/foundation/gameplay/social";

/*
================
createPartySummonHud
================
*/
export function createPartySummonHud() {
	let shown = false;
	let awaiting = false;
	// The server's answers seen by the last frame, and by the last click.
	let answers = 0;
	let answersAtClick = 0;
	return {
		/*
================
request

The party window's Summon click: the roster is on its way.
================
		*/
		request() {
			awaiting = true;
			answersAtClick = answers;
		},
		/*
================
sync

Reconcile with the social state: open on the awaited roster, close
when the party, its lead or the roster goes away. Reports a visibility
change.
================
		*/
		sync( social: SocialState | null | undefined ): boolean {
			const was = shown, leads = !!social?.leader && social.self === social.leader;
			const roster = leads ? social.summon : undefined;
			answers = social?.summonAnswers ?? 0;
			if ( !leads ) awaiting = false;
			if ( !roster ) shown = false;
			if ( awaiting && answers !== answersAtClick ) {
				awaiting = false;
				shown = shown || !!roster && roster.answer > answersAtClick;
			}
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
			awaiting = false;
		}
	};
}
