/*
===========================================================================

recall-prompt.ts - the member's recall asks: their words, and the guild's box

The Forgotten World party recall (S->C 0x751A) is a simple message box
naming the leader (512F30 -> 6888C0). The Guild Recall Scroll's (S->C
0x77C0) is a window of its own, CIFGuildSummonReq 5495A0. Only one is
shown; the party's, which lives 20 s, goes first.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import { GUILD_RECALL_PROMPT_LINE, GUILD_RECALL_PROMPT_TITLE } from "@/engine/foundation/gameplay/guild-recall";
import { messageBox } from "./message-box";

// The party recall's title and question (finding claim 3.4).
const PARTY_RECALL_TITLE = "UIIT_STT_CONFIRM_BOX";
const PARTY_RECALL_LINE = "UIIT_STT_GNGWC_PARTY_MEMBER_CALL";
const NAME_FIELD = "%s";
// The glyph layout skips a newline (ui-glyphs.ts drawableGlyph), so the
// question is split into lines.
const LINE_BREAK = "\n";

// The guild's window: 360x160 (ginterface GuildSummonReq). 5495A0 resizes the
// background tile to 330x110 (549690) and moves the message box's own parts:
// Yes (5496AE), No (5496CC) and the text (54971F).
const GUILD_WIDTH = 360;
const GUILD_HEIGHT = 160;
const GUILD_TILE = { x: 16, y: 40, width: 0x14a, height: 0x6e } as const;
const GUILD_TEXT_X = 0x3c;
const GUILD_TEXT_Y = 0x38;
const GUILD_YES_X = 0x5c;
const GUILD_NO_X = 0xc0;
const GUILD_BUTTON_Y = 0x74;
const GUILD_BUTTON_WIDTH = 76;
const GUILD_BUTTON_HEIGHT = 24;
// The text box is 240 wide (ifmessagebox MsgBoxSimple) and keeps the line
// height every text box starts with (524308).
export const GUILD_RECALL_TEXT_WIDTH = 240;
const GUILD_LINE_HEIGHT = 0x17;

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
			question: copy( PARTY_RECALL_LINE ).replace( NAME_FIELD, () => party.name ).split( LINE_BREAK )
		};
	}
	if ( !social?.guildRecallPrompt ) return null;
	return {
		id: "guild-recall",
		title: copy( GUILD_RECALL_PROMPT_TITLE ),
		question: copy( GUILD_RECALL_PROMPT_LINE ).split( LINE_BREAK )
	};
}

/*
================
guildRecallBoxLayout

The guild recall's window for a question of so many lines. The original drags
it by the title's 12 pixels (549670); the port keeps every message box's
taller strip around them, which a finger can hit.
================
*/
export function guildRecallBoxLayout(
	width: number,
	height: number,
	lineCount: number,
	position: readonly [number, number] | null = null
) {
	const box = messageBox( width, height, GUILD_WIDTH, GUILD_HEIGHT, position ), [x, y] = box.frame;
	const at = ( dx: number, dy: number, w: number, h: number ): UiRect => [ x + dx, y + dy, w, h ];
	return {
		...box,
		background: at( GUILD_TILE.x, GUILD_TILE.y, GUILD_TILE.width, GUILD_TILE.height ),
		lines: Array.from(
			{ length: lineCount },
			( _, row ) =>
				at( GUILD_TEXT_X, GUILD_TEXT_Y + row * GUILD_LINE_HEIGHT, GUILD_RECALL_TEXT_WIDTH, GUILD_LINE_HEIGHT )
		),
		accept: at( GUILD_YES_X, GUILD_BUTTON_Y, GUILD_BUTTON_WIDTH, GUILD_BUTTON_HEIGHT ),
		refuse: at( GUILD_NO_X, GUILD_BUTTON_Y, GUILD_BUTTON_WIDTH, GUILD_BUTTON_HEIGHT )
	};
}
