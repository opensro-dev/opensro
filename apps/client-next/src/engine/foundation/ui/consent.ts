/*
===========================================================================

consent.ts - the questions another player's act opens

A revival, a quest instance, a party summon and the two recalls each ask the
player to agree. They are one box: a few lines over Yes and No, at the size
its kind has. A later one opens over the earlier ones and leaves their answers
usable. consent-hud.ts keeps where the player dragged them and consent-box.ts
draws them.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import { instanceQuestion } from "./instance-proposal";
import { partySummonQuestion } from "./party-summon";
import { GUILD_RECALL_TEXT_WIDTH, guildRecallBoxLayout, recallPromptView } from "./recall-prompt";
import { resurrectionBoxLayout, resurrectionNoteColor, resurrectionQuestion } from "./resurrection-proposal";
import { textLines } from "./text-lines";
import { markupLines, messageBoxLines, textMessageBoxLayout } from "./text-message-box";

// The simple message box centres each line in its row (52A19D); the guild
// recall's text keeps its layout's alignment, centred at the top; the two
// revivals start at the left.
const LEFT_LINES = { vAlign: 0 } as const;
const TOP_LINES = { hAlign: 1, vAlign: 0 } as const;
const CENTRED_LINES = { hAlign: 1, vAlign: 1 } as const;
// The death box and an invitation can be open under any of these questions.
const UNDER_ALL = [ "rebirth-", "invite-" ] as const;
// The order in which the questions open over one another. Only one recall is
// ever asked.
const OPENING_ORDER = {
	resurrection: 0,
	instance: 1,
	"party-summon": 2,
	"party-recall": 3,
	"guild-recall": 3
} as const;

/*
================
ConsentId

A question's name: its controls are "<id>-body", "<id>-drag", "<id>-accept"
and "<id>-refuse".
================
*/
export type ConsentId = keyof typeof OPENING_ORDER;

/*
================
ConsentWords
================
*/
export interface ConsentWords {
	copy( key: string ): string;
	measure( text: string ): number;
}

// Where a question's parts stand on the screen.
interface ConsentLayout {
	readonly frame: UiRect;
	readonly drag: UiRect;
	readonly title: UiRect;
	readonly background: UiRect;
	readonly lines: readonly UiRect[];
	readonly accept: UiRect;
	readonly refuse: UiRect;
}
export type ConsentPosition = readonly [number, number] | null;

/*
================
Consent

One open question. colors names the lines that are not white, style is how
every line sits in its row. box is the window it opens in: the revival's own,
the guild recall's own, or the simple message box, which grows with widths,
the measured widths of the lines.
================
*/
export interface Consent {
	readonly id: ConsentId;
	readonly caption: string;
	readonly lines: readonly string[];
	readonly colors: readonly (UiQuad["color"] | undefined)[];
	readonly style: { readonly hAlign?: 1; readonly vAlign: 0 | 1; };
	readonly box: "revival" | "guild-recall" | "message";
	readonly widths: readonly number[];
}

/*
================
consentKeeps

Whether a control stays usable under this question: its own, those of the
questions that open before it, the death box's and an invitation's.
================
*/
export function consentKeeps( id: ConsentId, control: string | null ) {
	if ( control === null ) return false;
	const open = Object.entries( OPENING_ORDER ).filter( ( [, order] ) => order <= OPENING_ORDER[id] );
	const kept = open.map( ( [name] ) => name + "-" );
	return [ ...UNDER_ALL, ...kept ].some( prefix => control.startsWith( prefix ) );
}

/*
================
consentLayout

The question's parts, where it was dragged to or in the middle.
================
*/
export function consentLayout(
	{ box, widths }: Consent,
	width: number,
	height: number,
	position: ConsentPosition
): ConsentLayout {
	if ( box === "revival" ) return resurrectionBoxLayout( width, height, position );
	if ( box === "guild-recall" ) return guildRecallBoxLayout( width, height, widths.length, position );
	return textMessageBoxLayout( width, height, widths, position );
}

/*
================
systemConsent

A question in the simple message box, its lines wrapped as that box wraps.
================
*/
function systemConsent( id: ConsentId, caption: string, body: readonly string[], words: ConsentWords ): Consent {
	const lines = messageBoxLines( body, words.measure );
	return { id, caption, lines, colors: [], style: CENTRED_LINES, box: "message", widths: lines.map( words.measure ) };
}

/*
================
resurrectionConsent

Type 4 is confirm box kind 4 at its native geometry, one system text a line
and the third a note in its own colour. Type 8, a revival with an rmut
skill, is a simple message box: its SML2 body is split at its breaks and
wrapped as 52DB20 lays it out, so its tags never show (#3002). Both carry
the agreement caption (52F460 case 3, 7644E0 case 7).
================
*/
function resurrectionConsent( mutation: boolean, words: ConsentWords ): Consent {
	const caption = words.copy( "UIIT_STT_AGREEMENT_BOX" ), keys = resurrectionQuestion( mutation );
	const asked = { id: "resurrection", caption, style: LEFT_LINES } as const;
	if ( !mutation ) {
		const lines = keys.map( key => words.copy( key ) ), colors = [ undefined, undefined, resurrectionNoteColor() ];
		return { ...asked, lines, colors, box: "revival", widths: [] };
	}
	const lines = messageBoxLines( keys.flatMap( key => markupLines( words.copy( key ) ) ), words.measure );
	return { ...asked, lines, colors: [], box: "message", widths: lines.map( words.measure ) };
}

/*
================
instanceConsent

The quest instance's invitation (0x3393 type 7): the simple message box
around its question (7644E0 -> 6888C0). It can be up while the player is
dead; the gameplay lane refuses that answer (52EDD0), not the box.
================
*/
function instanceConsent( words: ConsentWords ): Consent {
	const caption = words.copy( "UIIT_STT_CONFIRM_BOX" );
	return systemConsent( "instance", caption, instanceQuestion().map( key => words.copy( key ) ), words );
}

/*
================
summonConsent

The party summon's invitation (0xB4C6 kind 2, #3918), naming the leader.
================
*/
function summonConsent( leader: string, words: ConsentWords ): Consent {
	const { key, arg } = partySummonQuestion( leader ), body = words.copy( key ).replace( "%s", () => arg );
	return systemConsent( "party-summon", words.copy( "UIIT_STT_CONFIRM_BOX" ), [ body ], words );
}

/*
================
recallConsent

The member's recall: the Forgotten World's (S->C 0x751A, #4896), a simple
message box (6888C0), or the Guild Recall Scroll's (S->C 0x77C0), a window of
its own (5495A0).
================
*/
export function recallConsent( social: SocialState | undefined, words: ConsentWords ): Consent | null {
	const asked = recallPromptView( social, words.copy );
	if ( !asked ) return null;
	const { id, title: caption, question } = asked;
	if ( id === "party-recall" ) return systemConsent( id, caption, question, words );
	const lines = question.flatMap( line => textLines( line, GUILD_RECALL_TEXT_WIDTH, words.measure ) );
	return {
		id,
		caption,
		lines,
		colors: [],
		style: TOP_LINES,
		box: "guild-recall",
		widths: lines.map( words.measure )
	};
}

/*
================
openConsents

The questions that are open besides a recall, in the order they are drawn.
The server never offers an instance and a party summon at once.
================
*/
export function openConsents( social: SocialState | undefined, words: ConsentWords ): readonly Consent[] {
	const open: Consent[] = [];
	if ( social?.resurrection ) open.push( resurrectionConsent( !!social.resurrection.mutation, words ) );
	if ( social?.instance ) open.push( instanceConsent( words ) );
	if ( social?.summonPrompt ) open.push( summonConsent( social.summonPrompt.name, words ) );
	return open;
}
