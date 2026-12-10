/*
===========================================================================

guild-recall.ts - the Guild Recall Scroll, as the members and master see it

The server (action/guildrecall.go) spends the master's scroll and asks
every online member with 0x77C0 {u32 echoA, u32 echoB, u32 seconds}
(second host 766BB0). The member's CIFGuildSummonReq (5495A0) is an
Agreement window asking UIIT_MSG_GUILD_RECALL_ANSWER; it stores the two
dwords (549110) and closes itself after 180 s (timer 1, 5491D0) without
sending. Accept (549140) sends 0x7178 {echoA, echoB, u8 1}, but only
while neither dword reads zero; Decline (549190) sends the same with 0.
The answer's 0xB178 (766C80) closes the window whatever it says, and
result 2 {u8 code} prints through category 1 (UIIT_MSG_GUILD_RECALL_ERROR).

Result 1 natively also starts a "Guild member recall" row in CIFDelayInfo
for the window's seconds (766CB3). The port's server moves the member
the moment it answers (guildrecall.go's recorded collapse), so a
countdown after the move would announce a recall already done; the row
is not drawn and the seconds are read and dropped.

The master's side is one box: once 0xB5BD answers the scroll's use, the
Confirm box says the recall was requested (755E40, 7565BE).

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import { constantNativeNotice } from "./native-notice";
import type { SystemNotice } from "./system-notices";

// 766BB0, 549140 / 549190 (NetClient_SendGuildRecallAnswer7178), 766C80.
export const GUILD_RECALL_SUMMON_OPCODE = 0x77c0;
export const GUILD_RECALL_RESULT_OPCODE = 0xb178;
const GUILD_RECALL_ANSWER_OPCODE = 0x7178;
const ANSWER_BYTES = 9;
const ANSWER_ACCEPT = 1;
const ANSWER_DECLINE = 0;
// 5495A0 schedules timer 1 at 0x2BF20 ms; 5491D0 closes the window.
export const GUILD_RECALL_PROMPT_MS = 0x2bf20;
// 766C80: result 2 carries a code for CGInterface_ShowSystemNotification 1.
export const GUILD_RECALL_REFUSED = 2;
const REFUSAL_CATEGORY = 1;
// 5495A0's title and body.
export const GUILD_RECALL_PROMPT_TITLE = "UIIT_STT_AGREEMENT_BOX";
export const GUILD_RECALL_PROMPT_LINE = "UIIT_MSG_GUILD_RECALL_ANSWER";
// 7565B4 / 7565BE: the master's box once the use is answered.
const REQUESTED_TITLE = "UIIT_STT_CONFIRM_BOX";
const REQUESTED_LINE = "UIIT_MSG_GUILD_RECALL_CONFIRM";
// 5508B0: the scroll's packed type word, 3/3/12/3, named as mall-use.ts
// names it: bit 1 marks a non-item, TID1 3 sits in bits 2-4, TID2 3 in
// bits 5-6, TID3 12 in bits 7-10, TID4 3 from bit 11.
const TYPE_NOT_ITEM_BIT = 0x2;
const TYPE_TID1_MASK = 0x1c;
const TYPE_TID1_ETC = 0xc;
const TYPE_TID2_MASK = 0x60;
const TYPE_TID2_ETC = 0x60;
const TYPE_TID3_MASK = 0x780;
const TYPE_TID3_GUILD = 0x600;
const TYPE_TID4_SHIFT = 11;
const TID4_RECALL = 3;

/*
================
GuildRecallPrompt

The member's open Agreement window: the two dwords it echoes and when
it closes on its own.
================
*/
export interface GuildRecallPrompt {
	readonly echoA: number;
	readonly echoB: number;
	readonly expiresAt: number;
}

/*
================
guildRecallAnswerRequest

The 0x7178 answer, or null for an Accept the window refuses to send
(549140 returns while either dword reads zero, leaving the window open).
================
*/
export function guildRecallAnswerRequest( prompt: GuildRecallPrompt, accept: boolean ): WireFrame | null {
	if ( accept && (!prompt.echoA || !prompt.echoB) ) return null;
	const payload = new Uint8Array( ANSWER_BYTES );
	const view = new DataView( payload.buffer );
	view.setUint32( 0, prompt.echoA, true );
	view.setUint32( 4, prompt.echoB, true );
	payload[8] = accept ? ANSWER_ACCEPT : ANSWER_DECLINE;
	return { opcode: GUILD_RECALL_ANSWER_OPCODE, payload };
}

/*
================
guildRecallRefusal

The line 0xB178 result 2 prints for its code (category 1).
================
*/
export function guildRecallRefusal( code: number ): SystemNotice | null {
	return constantNativeNotice( REFUSAL_CATEGORY, code );
}

/*
================
isGuildRecallScroll

Whether a type word is the Guild Recall Scroll's (5508B0).
================
*/
export function isGuildRecallScroll( word: number ): boolean {
	return !(word & TYPE_NOT_ITEM_BIT) && (word & TYPE_TID1_MASK) === TYPE_TID1_ETC &&
		(word & TYPE_TID2_MASK) === TYPE_TID2_ETC && (word & TYPE_TID3_MASK) === TYPE_TID3_GUILD &&
		word >>> TYPE_TID4_SHIFT === TID4_RECALL;
}

/*
================
guildRecallRequestedNotice

The master's Confirm box once the scroll's use is answered.
================
*/
export function guildRecallRequestedNotice(): SystemNotice {
	return { key: "", value: 0, bannerOnly: true, dialog: { title: REQUESTED_TITLE, lines: [ REQUESTED_LINE ] } };
}
