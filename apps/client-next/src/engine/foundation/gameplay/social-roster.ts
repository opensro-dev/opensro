import type { GuildWarTerms } from "./guild-war";

/*
===========================================================================

social-roster.ts - immutable party, guild and war roster records

Wire decoding publishes these records; presentation and commands share
their types without owning another roster.

===========================================================================
*/
/*
================
PartyMember
================
*/
export interface PartyMember {
	readonly guild?: string;
	readonly native41?: number;
	// 75DB30 +0x50/+0x54 (mask bit 8): the member's main mastery ids, 0 when untrained.
	readonly primaryMastery?: number;
	readonly secondaryMastery?: number;
	// Resolved from the member's model reference by the world catalog (0 China, 1 Europe).
	readonly country?: number;
	readonly id: number;
	readonly name: string;
	readonly model: number;
	readonly level: number;
	readonly status: number;
	readonly region: number;
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly war: number;
}
/*
================
GuildMember
================
*/
export interface GuildMember {
	readonly warScore?: number;
	readonly warKills?: number;
	readonly warDeaths?: number;
	readonly id: number;
	readonly name: string;
	readonly grade: number;
	readonly level: number;
	readonly donated: number;
	readonly permissions: number;
	readonly grant: string;
	readonly model: number;
	readonly role: number;
	readonly offline: number;
}

/*
================
guildRankSymbol

The text symbol the member slot's grade column (native control 13,
GDR_GMS_GRADE) shows for a grade byte. CIFGuildMemberSlot_PopulateFromMember
(0x5F2ED0) switches on the grade at member+0x25: 0 is the master, 5 a vice
master, 10 an ordinary member, and no other grade is ever given text (the
native switch has no default case, so the column stays empty). The grant
name is not this column: it renders only in the name column's grant mode.
================
*/
export function guildRankSymbol( grade: number ): string | null {
	switch ( grade ) {
		case 0:
			return "UIIT_STT_LEADER";
		case 5:
			return "UIIT_STT_GUILD_STAFF";
		case 10:
			return "UIIT_STT_GUILDSMAN";
		default:
			return null;
	}
}

/*
================
guildMemberTextColor

The colour of every text column in one member row. PopulateFromMember
(0x5F2ED0) writes the font colour slots (0x7817B0: mode 5 writes all four
states, mode 3 writes only the offline state) and the member's offline
byte (member+0x26) picks the render state: a master row (grade 0) is
gold 0xFFFFB541 online, darkening to 0xFFA17233 offline; every other
grade is white 0xFFFFFFFF online and grey 0xFF808080 offline. Returned
as float RGBA for the text board.
================
*/
export function guildMemberTextColor(
	grade: number,
	offline: number
): readonly [number, number, number, number] {
	if ( grade === 0 ) {
		return offline ? [ 0xa1 / 255, 0x72 / 255, 0x33 / 255, 1 ] : [ 1, 0xb5 / 255, 0x41 / 255, 1 ];
	}
	return offline ? [ 0x80 / 255, 0x80 / 255, 0x80 / 255, 1 ] : [ 1, 1, 1, 1 ];
}
// One open guild vote (826610's vote tail, 0x3A6C type 1): the master
// release vote is kind 0. remainingMs is as of its arrival. candidates
// arrive once the vote row asks for them (0x7332 -> 0xB332, 82CEE0).
/*
================
GuildVote
================
*/
export interface GuildVote {
	readonly id: number;
	readonly kind: number;
	readonly remainingMs: number;
	readonly candidates?: readonly GuildVoteCandidate[];
}

// One candidate by option index: the member's jid and the ballots it holds.
/*
================
GuildVoteCandidate
================
*/
export interface GuildVoteCandidate {
	readonly id: number;
	readonly ballots: number;
}
/*
================
Guild
================
*/
export interface Guild {
	readonly votes?: readonly GuildVote[];
	readonly crest?: number;
	readonly flags?: number;
	readonly id: number;
	readonly name: string;
	readonly level: number;
	readonly gp: number;
	readonly subject: string;
	readonly contents: string;
	// The About Guild text (v1.696, #3917): the 0x32C4 block predates
	// it, so the block starts it empty and the port-only 0x3FD9 frame
	// (seeded at entry, fanned on every edit) is its only writer.
	readonly introduce?: string;
	readonly members: readonly GuildMember[];
}
/*
================
GuildGpHistoryRow

One recorded guild-point spend (0xB501, #3917): the spender's name as
it stood, the points, the category byte (guild-introduce.ts owns its
labels) and the spend time in unix seconds, as the frame carries it.
================
*/
export interface GuildGpHistoryRow {
	readonly at: number;
	readonly name: string;
	readonly amount: number;
	readonly category: number;
}
// 75AD90 / 828D50: peer-relative projection; retain opaque native words by offset.
/*
================
GuildWar
================
*/
export interface GuildWar {
	readonly id: number;
	readonly enemyId: number;
	readonly name: string;
	readonly type: number;
	readonly localScore: number;
	readonly enemyScore: number;
	readonly word38: number;
	readonly word3c: number;
	readonly ending?: boolean;
	readonly clockAt?: number;
}

/*
================
SocialState
================
*/
export interface SocialState {
	readonly soldierAttributeSequence?: number;
	readonly wars?: readonly GuildWar[];
	readonly warPending?: 0 | 1 | 2;
	readonly warCountdown?: { readonly remaining: number; readonly nextAt: number; };
	readonly warResult?: {
		readonly key: string;
		readonly additionalKey?: string;
		readonly names: readonly string[];
		readonly sequence: number;
	};
	readonly crestUpdates?: readonly {
		name: string;
		guildId?: number;
		crest?: number;
		allianceId?: number;
		allianceCrest?: number;
	}[];
	readonly localName: string;
	// The local player's PARTY member id (0xB0D5/0xB452 result); 0 outside a
	// party. The guild roster finds the local player with guildSelf instead.
	readonly self: number;
	readonly leader: number;
	readonly options: number;
	// The job-party flag (SPartyData +0x0C): the local player was dressed in
	// a job suit when the party settings arrived (81B710 from vtable +0xA8).
	// The party window then names every member "*name" with no guild.
	readonly jobParty?: boolean;
	readonly members: readonly PartyMember[];
	readonly guild: Guild | null;
	// The last GP usage history read (0xB501, #3917), newest first;
	// gpHistorySeq counts the answers so a window can tell a standing
	// list from the one its own request brought.
	readonly gpHistory?: readonly GuildGpHistoryRow[];
	readonly gpHistorySeq?: number;
	readonly alliances?: readonly {
		id: number;
		name: string;
		level: number;
		master: string;
		model: number;
		flags: number;
	}[];
	readonly allianceMaster?: number;
	readonly allianceCrests?: readonly [number, number];
	readonly invitation: {
		readonly type: 1 | 2 | 3 | 5 | 6 | 10;
		readonly war?: GuildWarTerms;
		readonly options?: number;
		readonly gid: number;
	} | null;
	// The open resurrection question (0x3393 type 4, box kind 4); its gid is
	// the caster. It has its own slot so it never displaces an invitation
	// and no invitation displaces it.
	readonly resurrection?: { readonly gid: number; readonly mutation?: boolean; };
	// The open quest instance invitation (0x3393 type 7, 0x7644E0's type-7
	// arm); its gid is the party leader. Its own slot for the same reason:
	// the native prompt lives in its own invite struct beside the others.
	readonly instance?: { readonly gid: number; };
	// The party summon window's roster (0xB4C6 kind 1, the later client's
	// interface 214): the authored allowed count, how many members
	// already stand inside, the entry limit's remaining seconds, and one
	// native-shaped row per member {gid, eligibility, entered,
	// remaining}. Eligibility keeps the native status-cell bytes: 2
	// Possible, 3 Impossible. The header fields and the 0xB4C6 kinds are
	// the port's completion (see party_summon.go); the rows are native.
	readonly summon?: {
		// Which of the leader's answers brought this roster (summonAnswers).
		readonly answer: number;
		readonly allowed: number;
		readonly summoned: number;
		readonly limitSeconds: number;
		readonly rows: readonly {
			readonly gid: number;
			readonly eligibility: number;
			readonly entered: boolean;
			readonly remaining: number;
		}[];
	};
	// How many rosters and refusals (0xB4C6 kinds 0, 1 and 3) the server has
	// sent the leader: the window tells the answer to a click from the
	// roster it already held (party-summon-hud.ts).
	readonly summonAnswers?: number;
	// The open party summon invitation (0xB4C6 kind 2): the leader's gid
	// and name for UIIT_STT_PARTY_SUMMON_CONFIRM_BOX. Its own slot, like
	// the instance invitation beside it.
	readonly summonPrompt?: { readonly gid: number; readonly name: string; };
	// The Forgotten World recall roster (0xB519 {1, u8 n, rows}): one row
	// per online member other than the leader, native status 1 in the
	// layer, 2 possible, 3 impossible, and the remaining keeper minutes
	// (temple_attendant.go).
	readonly partyRecall?: {
		readonly rows: readonly {
			readonly gid: number;
			readonly status: number;
			readonly level: number;
			readonly cooldownMinutes: number;
		}[];
	};
	// The member's open recall prompt (S->C 0x751A): the request serial
	// its 0x751C answer echoes, the leader's name for
	// UIIT_STT_GNGWC_PARTY_MEMBER_CALL, and the 20-second deadline after
	// which the box closes and sends nothing.
	readonly partyRecallPrompt?: { readonly serial: number; readonly name: string; readonly expiresAt: number; };
	// The member's open Guild Recall Agreement window (S->C 0x77C0,
	// guild-recall.ts): the two dwords its 0x7178 echoes and the 180 s
	// deadline after which it closes and sends nothing.
	readonly guildRecallPrompt?: import("./guild-recall").GuildRecallPrompt;
	// A one-shot refusal from 0xB519, 0xB51B, 0xB51C or 0xB51D, drained
	// through the GOD 0x1Cxx router beside the notice.
	readonly partyRecallNotice?: { readonly code: number; };
	// A one-shot summon line for the system message board: a refusal
	// code the item-use error router maps (kind 0) or a leader-side
	// UIIT key the worker queues verbatim (kind 3). Drained beside
	// notice and cleared the same way.
	readonly summonNotice?: { readonly code?: number; readonly key?: string; };
	// Native war-proposal replies reach the same system-message board as the
	// fortress announcements. The gameplay owner drains this each frame.
	readonly notice?: import("./system-notices").SystemNotice;
	// The member-delta arm can announce several members in one frame
	// (5F3340 prints per flipped row); drained alongside notice.
	readonly notices?: readonly import("./system-notices").SystemNotice[];
	// A cosmetic step the frame skipped (a member delta naming a member
	// this roster does not hold); the gameplay owner drains it into the
	// world's degraded reports, alongside notice.
	readonly degradation?: { readonly code: string; readonly message: string; };
	// Diagnostic state, not player-facing invented text. These native bodies
	// require a formatted message/modal owner beyond the constant dispatcher.
	readonly unresolvedNotice?: { readonly category: number; readonly code: number; };
	// The war compensation the guild manager quoted (0xB140 [1][u32]); the
	// claim box (5D4050) asks before 0x73F7 collects it.
	readonly compensation?: number;
	readonly error: string | null;
}

/*
================
assertUniqueRosterRows

Every roster the wire publishes is keyed by id: a repeated id, or a
roster past the budget its native reader allows, is a corrupt frame,
and the decode throws rather than guess which row the native client
would keep. Shared by the party and guild lanes (social,
social-guild-union).
================
*/
export function assertUniqueRosterRows<T extends { id: number; }>( rows: readonly T[], max: number ): void {
	if ( rows.length > max || new Set( rows.map( r => r.id ) ).size !== rows.length ) {
		throw Error( "Invalid social roster" );
	}
}

/*
================
guildSelf

The local player's guild member row, by name: the guild roster carries no
party id, and social.self is the party's (0 outside a party), which left a
guild master without a party unable to donate, title, assign roles or
manage the guild.
================
*/
export function guildSelf( social: SocialState | null | undefined ): GuildMember | undefined {
	if ( !social?.guild || !social.localName ) return undefined;
	return social.guild.members.find( member => member.name === social.localName );
}
