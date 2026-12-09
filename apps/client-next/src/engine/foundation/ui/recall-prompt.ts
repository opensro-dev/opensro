/*
===========================================================================

recall-prompt.ts - the member's recall asks, as one two-button box

Two asks share the proposal box geometry: the Forgotten World party
recall (S->C 0x751A, a Confirm box naming the leader) and the Guild
Recall Scroll (S->C 0x77C0, CIFGuildSummonReq 5495A0, an Agreement
window). Only one is shown; the party's, which lives 20 s, goes first.

===========================================================================
*/
import type { SocialState } from "@/engine/foundation/gameplay/social";
import { GUILD_RECALL_PROMPT_LINE, GUILD_RECALL_PROMPT_TITLE } from "@/engine/foundation/gameplay/guild-recall";

// The party recall's title and question (finding claim 3.4).
const PARTY_RECALL_TITLE = "UIIT_STT_CONFIRM_BOX";
const PARTY_RECALL_LINE = "UIIT_STT_GNGWC_PARTY_MEMBER_CALL";
const NAME_FIELD = "%s";
// The glyph layout skips a newline (ui-glyphs.ts drawableGlyph), so the
// box draws the question's lines one under another, this far apart (the
// question rect is one 12 px line of the proposal geometry).
const LINE_BREAK = "\n";
export const RECALL_PROMPT_LINE_PITCH = 16;

/*
================
RecallPromptView

The open ask: its control id prefix ("<id>-accept", "<id>-refuse",
"<id>-body"), its title and its question's lines, already localized.
================
*/
export interface RecallPromptView {
	readonly id: "party-recall" | "guild-recall";
	readonly title: string;
	readonly question: readonly string[];
}

/*
================
recallPromptView

The recall ask to draw, or null when neither is open.
================
*/
export function recallPromptView(
	social: SocialState | undefined,
	copy: ( symbol: string ) => string
): RecallPromptView | null {
	const party = social?.partyRecallPrompt;
	if ( party ) {
		return {
			id: "party-recall",
			title: copy( PARTY_RECALL_TITLE ),
			question: copy( PARTY_RECALL_LINE ).replace( NAME_FIELD, party.name ).split( LINE_BREAK )
		};
	}
	if ( !social?.guildRecallPrompt ) return null;
	return {
		id: "guild-recall",
		title: copy( GUILD_RECALL_PROMPT_TITLE ),
		question: copy( GUILD_RECALL_PROMPT_LINE ).split( LINE_BREAK )
	};
}
