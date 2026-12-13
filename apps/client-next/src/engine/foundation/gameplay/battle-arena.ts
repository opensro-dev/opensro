/*
===========================================================================

battle-arena.ts - the Battle Arena wire: notices in, requests out

Port-only, not native to v1.150 (#3910, the shard's SRO_BATTLE_ARENA). The
v1.150 client has no Battle Arena; the v1.188 server runs one, and its own
client (VSRO sro_client.exe, sha256 58b9da3a) defines the wire this module
speaks:

  - S->C 0x34D2: one code byte, then the code's body (89F860's switch;
    the 0xFF code's sub byte is 89C940's switch);
  - C->S 0x74D3: apply {1, mode, rule, [guild member ids]} or cancel {2}
    (the rule window 5848A5, the manager talk 703859; the v1.188 server
    reads the same at 51A7E0 -> 669350);
  - the manager's select-reply word (the v1.188 server's 669DD0, appended
    by CGObjNPC_WriteSelectInfo 4A9877): 0x8000 while the character is
    registered, else the open mode (low nibble, 4 none) | the rule mask.

Pure: decoding, request building and the manager's talk rows. The worker
owns the state (gameplay/battle-arena), the HUD owns the windows.

===========================================================================
*/

import type { WireFrame } from "@/engine/contracts/network";
import { viewOf } from "@/engine/foundation/binary/byte-view";

import { MATCH_COUNTDOWN } from "./system-notices";

export const BATTLE_ARENA_NOTICE_OPCODE = 0x34d2;
export const BATTLE_ARENA_REQUEST_OPCODE = 0x74d3;

// The 0x74D3 actions (669350: 1 registers, 2 cancels).
const ACTION_APPLY = 1;
const ACTION_CANCEL = 2;

// The modes (the apply's mode byte; the server's 669480 switch).
export const ARENA_MODE_RANDOM = 0;
export const ARENA_MODE_PARTY = 1;
export const ARENA_MODE_GUILD = 2;
export const ARENA_MODE_JOB = 3;
// The manager word's "no registration open" mode (the server's 6682A0
// writes 4 when participation ends).
export const ARENA_MODE_NONE = 4;

// The rules the rule window offers (584C60: entry byte 1).
export const ARENA_RULE_SCORE = 1;
export const ARENA_RULE_FLAG = 2;

// The rule mask bits (89F860 cases 0-2 test 0x20 then 0x40; 584C60 adds
// the Score entry for 0x20 and the Flag entry for 0x40).
export const ARENA_RULE_MASK_SCORE = 0x20;
export const ARENA_RULE_MASK_FLAG = 0x40;

// The manager word (6F87B0 splits it: 0x8000 registered, & 0xF the
// mode, & 0xF0 the rule mask).
export const ARENA_MANAGER_REGISTERED = 0x8000;
const MANAGER_MODE_BITS = 0x0f;
const MANAGER_RULE_BITS = 0xf0;

// The result's outcome byte (the server's 668E20: 1 win, 2 lose, 3 draw).
export const ARENA_OUTCOME_WIN = 1;
export const ARENA_OUTCOME_LOSE = 2;
export const ARENA_OUTCOME_DRAW = 3;

// The 0x34D2 codes (89F860).
const CODE_OPEN_LAST = 2;
const CODE_CLOSED = 3;
const CODE_ARM = 4;
const CODE_END = 5;
const CODE_IGNORED_FIRST = 6;
const CODE_IGNORED_LAST = 7;
const CODE_START = 8;
const CODE_RESULT = 9;
const CODE_JOIN_ING = 0x0b;
const CODE_JOIN_ING_AGAIN = 0x0c;
const CODE_ALARM_FIVE = 0x0d;
const CODE_ALARM_ONE = 0x0e;
const CODE_PERIOD = 0x0f;
const CODE_GUIDANCE = 0x10;
const CODE_EVENT = 0xff;

// The alarms' minutes (89F860 cases 0xD and 0xE format 5 and 1).
const ALARM_FIVE_MINUTES = 5;
const ALARM_ONE_MINUTE = 1;
// The end guidance's seconds (89C940 case 0xF1 formats 10).
const END_GUIDANCE_SECONDS = 10;
// The gauge a take or placement arms (89C940 case 0x82 pushes 5 to
// 9DAFE0, the local player's timed gauge).
export const ARENA_FLAG_GAUGE_SECONDS = 5;

// The 0xFF event subs (89C940).
const EVENT_ACK = 0x00;
const EVENT_POINTS = 0x40;
const EVENT_SCORES = 0x41;
const EVENT_FLAG_PICKUP_OURS = 0x80;
const EVENT_FLAG_PICKUP_THEIRS = 0x81;
const EVENT_FLAG_ACTION_BEGUN = 0x82;
const EVENT_FLAG_DROP = 0x83;
const EVENT_FLAG_PLACED = 0x84;
const EVENT_FLAG_PLAYER_PICKUP = 0x85;
const EVENT_FLAG_PUTTING_DOWN = 0x86;
const EVENT_FLAG_SAFE_ZONE = 0x87;
const EVENT_FLAG_SCORES = 0x88;
const EVENT_SYNC = 0xf0;
const EVENT_END_GUIDANCE = 0xf1;
const EVENT_INVENTORY_FULL = 0xf2;
// The ack's second byte: 2 cancelled, else registered (89C940 case 0).
const ACK_CANCELLED = 2;
// The error sub a close sends an application it fielded into no match.
const EVENT_GAME_CANCELLED = 6;
const EVENT_NOT_REGISTERED = 1;
const EVENT_NO_WORLD = 7;
const EVENT_ENTRY_FAILED = 8;

// The error subs and their text (89C940 cases 2-0xD; the v1.188 server's
// TryRegisterPlayer 669480 and 668080 raise them).
// Literal keys (shared tables are literal data): 1 is EVENT_NOT_REGISTERED,
// 7 is EVENT_NO_WORLD.
const EVENT_ERRORS = {
	1: "UIIT_MGS_ARENA_UNKNOWN_USER",
	7: "UIIT_MGS_ARENA_NO_WORLD",
	2: "UIIT_MGS_ARENA_ALREADY_JOIN_ERR",
	3: "UIIT_MGS_ARENA_UNKNOWN_USER",
	4: "UIIT_MGS_ARENA_CANT_PARTICIPATE_RIGHT_NOW",
	5: "UIIT_MSG_FLAGWAR_GAME_JOIN_LEVEL_ERORR",
	6: "UIIT_MGS_ARENA_NO_MATCH",
	8: "UIIT_MGS_ARENA_ENTRANCE_FAIL",
	9: "UIIT_MSG_ARENA_GAME_ENTERD_ERORR",
	0x0b: "UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION_PARTY",
	0x0c: "UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION_GUILD",
	// Give the server's group-size refusals visible feedback.
	0x0e: "UIIT_MGS_ARENA_PARTY_TOO_SMALL",
	0x0f: "UIIT_MGS_ARENA_GUILD_TOO_SMALL",
	0x0d: "UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION"
} as const;

// The flag events that carry no body and only print (89C940).
const EVENT_FLAG_LINES = {
	// The keys are EVENT_FLAG_PICKUP_THEIRS, _DROP, _PLAYER_PICKUP,
	// _PUTTING_DOWN, _SAFE_ZONE and _ALREADY_CARRYING (literal keys:
	// shared tables are literal data).
	0x81: "UIIT_MSG_FLAGWAR_PICKUP_FLAG_OTHERTEAM",
	0x83: "UIIT_MSG_FLAGWAR_FLAG_DROP",
	0x85: "UIIT_MSG_FLAGWAR_PLAYER_FLAG_PICKUP",
	0x86: "UIIT_MGS_ARENA_FLAGWAR_PLAYER_PUTDOWN_FLAG",
	0x87: "UIIT_MGS_ARENA_FLAGWAR_ERR_CANT_PICKING_FLAG_IN_SAFEZONE",
	// A carrier who reaches for a second flag (89C940 case 0x89).
	0x89: "UIIT_MGS_ARENA_ERR_FLAG_PICKUP"
} as const;

// The mode and rule names (the client's own UIIT_STT_ARENA_* rows).
const MODE_NAMES = [
	"UIIT_STT_ARENA_RANDOMMATCH",
	"UIIT_STT_ARENA_PARTY",
	"UIIT_STT_ARENA_GUILD",
	"UIIT_STT_ARENA_JOB"
] as const;
const RULE_NAMES = {
	// ARENA_RULE_SCORE and ARENA_RULE_FLAG.
	1: "UIIT_STT_ARENA_SCORE",
	2: "UIIT_STT_ARENA_FLAG"
} as const;

// The team names a flag placement prints (89C940 case 0x84: 0 red).
const TEAM_NAMES = [ "UIIT_MGS_ARENA_FLAGWAR_RED", "UIIT_MGS_ARENA_FLAGWAR_BLUE" ] as const;

/*
================
textOf

One row of a literal key table, or undefined: the shared tables are
literal data, so a lookup by a wire number goes through this view.
================
*/
function textOf( table: Readonly<Record<number, string>>, key: number ): string | undefined {
	return table[key];
}

/*
================
textAt

One entry of a literal name list, or undefined past its end.
================
*/
function textAt( list: readonly string[], index: number ): string | undefined {
	return list[index];
}

// The largest roster a guild apply carries (a 16-a-side match; the
// server reads ids until the packet ends, 669690).
// No fewest: the formation's Confirm (VSRO 580C80) counts nothing, and
// the v1.188 ShardManager refuses fewer than ten ids itself (0x0F).
export const ARENA_GUILD_ROSTER_MAX = 16;

const MAX_ID = 0xffffffff;
const NAME_LENGTH_BYTES = 2;

/*
================
ArenaNotice

A line the HUD prints: a text key, its %d value and its %s arguments,
position by position a text key (localizedArguments) or, where that is
null, a literal (arguments: a player's name). The shape is the HUD's
notice formatter's (notice-text.ts).
================
*/
export interface ArenaNotice {
	readonly nativeType?: 9;
	readonly key: string;
	readonly value: number;
	readonly localizedArguments?: readonly (string | null)[];
	readonly arguments?: readonly string[];
	// The seven-second notice window (67D030) instead of a chat line.
	readonly notificationBanner?: true;
	readonly bannerOnly?: true;
}

/*
================
ArenaRankRow

One rank row of the 0x41 score update: the team, the name, the points.
================
*/
export interface ArenaRankRow {
	readonly team: number;
	readonly name: string;
	readonly points: number;
}

/*
================
ArenaEvent

One decoded 0x34D2 frame: what it does to the arena state, and the lines
it prints.
================
*/
export type ArenaEvent =
	| { readonly kind: "notice"; readonly notices: readonly ArenaNotice[]; }
	| { readonly kind: "arm"; readonly mode: number; readonly rule: number; }
	| { readonly kind: "start"; readonly playMs: number; readonly notices: readonly ArenaNotice[]; }
	| { readonly kind: "end"; readonly notices: readonly ArenaNotice[]; }
	| {
		readonly kind: "result";
		readonly arena: number;
		readonly outcome: number;
		readonly coins: number;
		readonly skillExp: number;
	}
	| {
		readonly kind: "scores";
		readonly scoreA: number;
		readonly scoreB: number;
		readonly ranks?: readonly ArenaRankRow[];
	}
	| {
		readonly kind: "sync";
		// The time left on the match clock (the frame's end clock minus
		// its now clock, 89D1C4).
		readonly leftMs: number;
		readonly mode: number;
		readonly rule: number;
	}
	| {
		readonly kind: "ack";
		readonly mode: number;
		readonly registered: boolean;
		readonly notices: readonly ArenaNotice[];
	}
	| { readonly kind: "released"; readonly notices: readonly ArenaNotice[]; }
	// The reader's flag take or placement began: the gauge runs.
	| { readonly kind: "gauge"; readonly seconds: number; }
	| { readonly kind: "ignored"; };

/*
================
arenaModeName
================
*/
export function arenaModeName( mode: number ): string {
	const name = textAt( MODE_NAMES, mode );
	if ( !name ) throw new Error( "Invalid battle arena mode" );
	return name;
}

/*
================
arenaRuleName
================
*/
export function arenaRuleName( rule: number ): string {
	const name = textOf( RULE_NAMES, rule );
	if ( !name ) throw new Error( "Invalid battle arena rule" );
	return name;
}

/*
================
arenaMaskRules

The rules a mask opens, in the window's order (Score, then Flag).
================
*/
export function arenaMaskRules( mask: number ): number[] {
	const rules: number[] = [];
	if ( mask & ARENA_RULE_MASK_SCORE ) rules.push( ARENA_RULE_SCORE );
	if ( mask & ARENA_RULE_MASK_FLAG ) rules.push( ARENA_RULE_FLAG );
	return rules;
}

/*
================
modeRuleNotices

One "[mode-rule]" line per rule the mask opens (89F860 cases 0-2 and
0xF format the mode's name, then each rule's).
================
*/
function modeRuleNotices( key: string, mode: number, mask: number ): ArenaNotice[] {
	return arenaMaskRules( mask ).map( rule => ({
		key,
		value: 0,
		localizedArguments: [ arenaModeName( mode ), arenaRuleName( rule ) ]
	}) );
}

/*
================
reader

A bounds-checked cursor over a payload.
================
*/
function reader( payload: Uint8Array, at: number ) {
	const view = viewOf( payload );
	let offset = at;
	const need = ( bytes: number ) => {
		if ( offset + bytes > payload.length ) throw new Error( "Truncated battle arena notice" );
	};
	return {
		u8() {
			need( 1 );
			return payload[offset++]!;
		},
		u16() {
			need( 2 );
			const value = view.getUint16( offset, true );
			offset += 2;
			return value;
		},
		u32() {
			need( 4 );
			const value = view.getUint32( offset, true );
			offset += 4;
			return value;
		},
		name() {
			need( NAME_LENGTH_BYTES );
			const length = view.getUint16( offset, true );
			offset += NAME_LENGTH_BYTES;
			need( length );
			let value = "";
			for ( let i = 0; i < length; i++ ) value += String.fromCharCode( payload[offset + i]! );
			offset += length;
			return value;
		},
		done() {
			if ( offset !== payload.length ) throw new Error( "Invalid battle arena notice length" );
		}
	};
}

/*
================
decodeArenaEvent

The 0xFF code's sub switch (89C940).
================
*/
function decodeArenaEvent( read: ReturnType<typeof reader> ): ArenaEvent {
	const sub = read.u8();
	if ( sub === EVENT_ACK ) {
		const mode = read.u8(), action = read.u8();
		read.done();
		const registered = action !== ACK_CANCELLED;
		return {
			kind: "ack",
			mode,
			registered,
			notices: [ {
				key: registered ? "UIIT_MGS_ARENA_JOIN_WINDOW_COMPLETION_DISPLAY" : "UIIT_MGS_ARENA_CANCEL_DISPLAY",
				value: 0,
				localizedArguments: [ arenaModeName( mode ) ]
			} ]
		};
	}
	const error = textOf( EVENT_ERRORS, sub );
	if ( error ) {
		read.done();
		// A close that seats an application nowhere (case 6) ends it: the
		// manager's menu word offers the registration again.
		if ( sub === EVENT_GAME_CANCELLED || sub === EVENT_NO_WORLD || sub === EVENT_ENTRY_FAILED ) {
			return { kind: "released", notices: [ { ...MATCH_COUNTDOWN, key: error, value: 0 } ] };
		}
		if ( sub === EVENT_NOT_REGISTERED ) {
			return { kind: "released", notices: [ { key: error, value: 0 } ] };
		}
		return { kind: "notice", notices: [ { key: error, value: 0 } ] };
	}
	if ( sub === EVENT_POINTS ) {
		const points = read.u32();
		read.done();
		return { kind: "notice", notices: [ { key: "UIIT_MGS_ARENA_SCORE_ACQUISITION", value: points } ] };
	}
	if ( sub === EVENT_SCORES ) {
		const scoreA = read.u32(), scoreB = read.u32(), count = read.u8();
		const ranks: ArenaRankRow[] = [];
		for ( let i = 0; i < count; i++ ) {
			const team = read.u8(), name = read.name(), points = read.u32();
			ranks.push( { team, name, points } );
		}
		read.done();
		return { kind: "scores", scoreA, scoreB, ranks };
	}
	if ( sub === EVENT_FLAG_SCORES ) {
		const scoreA = read.u32(), scoreB = read.u32();
		read.done();
		return { kind: "scores", scoreA, scoreB };
	}
	if ( sub === EVENT_FLAG_PICKUP_OURS ) {
		const name = read.name();
		read.done();
		return {
			kind: "notice",
			notices: [ { key: "UIIT_MSG_FLAGWAR_PICKUP_FLAG_OURTEAM", value: 0, arguments: [ name ] } ]
		};
	}
	if ( sub === EVENT_FLAG_PLACED ) {
		const team = read.u8(), name = read.name();
		read.done();
		const teamName = textAt( TEAM_NAMES, team );
		if ( !teamName ) throw new Error( "Invalid battle arena team" );
		return {
			kind: "notice",
			notices: [ {
				key: "UIIT_MGS_ARENA_FLAGWAR_INSTALLED_DISPLAY",
				value: 0,
				localizedArguments: [ teamName, null ],
				arguments: [ "", name ]
			} ]
		};
	}
	if ( sub === EVENT_FLAG_ACTION_BEGUN ) {
		// No body and no line: the case only arms the gauge.
		read.done();
		return { kind: "gauge", seconds: ARENA_FLAG_GAUGE_SECONDS };
	}
	const flagLine = textOf( EVENT_FLAG_LINES, sub );
	if ( flagLine ) {
		read.done();
		return { kind: "notice", notices: [ { key: flagLine, value: 0 } ] };
	}
	if ( sub === EVENT_SYNC ) {
		// {u32 end clock}{u32 now clock}{u8 mode}{u8 rule}: 89D0CC reads
		// them in this order and arms the timer plate with the first less
		// the second (89D1C4 -> 566240); no team score rides here.
		const endMs = read.u32(), nowMs = read.u32(), mode = read.u8(), rule = read.u8();
		read.done();
		return { kind: "sync", leftMs: (endMs - nowMs) >>> 0, mode, rule };
	}
	if ( sub === EVENT_END_GUIDANCE ) {
		read.done();
		return { kind: "notice", notices: [ { key: "UIIT_MGS_ARENA_END_GUIDANCE", value: END_GUIDANCE_SECONDS } ] };
	}
	if ( sub === EVENT_INVENTORY_FULL ) {
		read.done();
		return { kind: "notice", notices: [ { key: "UIIT_MSG_ARENA_REWARD_MESSAGE_ERR", value: 0 } ] };
	}
	// 89C940's default prints nothing (0x20's occupancy counts land here).
	return { kind: "ignored" };
}

/*
================
decodeArenaNotice

One 0x34D2 frame (89F860). A malformed frame is a protocol error.
================
*/
export function decodeArenaNotice( payload: Uint8Array ): ArenaEvent {
	const read = reader( payload, 0 );
	const code = read.u8();
	if ( code <= CODE_OPEN_LAST ) {
		const mode = read.u8(), mask = read.u16();
		read.done();
		return {
			kind: "notice",
			notices: [
				...modeRuleNotices( "UIIT_MGS_ARENA_JOIN_GUIDANCE_DISPLAY", mode, mask ),
				// The VSRO client's one announcement in the notice window:
				// 89FC5F calls 777BF0 (v1.150 ShowNoticeText 67D030), no chat
				// line; every other arena line is a chat system line (7781B0).
				{
					key: "UIIT_MGS_ARENA_JOIN_GUIDANCE_DISPLAY_NOTIFY",
					value: 0,
					notificationBanner: true,
					bannerOnly: true
				},
				{ key: "UIIT_MGS_ARENA_JOIN_GUIDANCE", value: 0 }
			]
		};
	}
	if ( code === CODE_CLOSED ) {
		read.u8();
		read.u16();
		read.done();
		return { kind: "notice", notices: [ { key: "UIIT_MGS_ARENA_JOIN_WINDOW_COMPLETION", value: 0 } ] };
	}
	if ( code === CODE_ARM ) {
		const mode = read.u8(), rule = read.u8();
		read.done();
		return { kind: "arm", mode, rule };
	}
	if ( code === CODE_END ) {
		read.u8();
		read.done();
		return { kind: "end", notices: [ { key: "UIIT_MGS_ARENA_END", value: 0 } ] };
	}
	if ( code >= CODE_IGNORED_FIRST && code <= CODE_IGNORED_LAST ) {
		read.u8();
		read.done();
		return { kind: "ignored" };
	}
	if ( code === CODE_START ) {
		// The play time: 89FE64 arms the timer plate with it (566240,
		// 566970) as the match begins.
		const playMs = read.u32();
		read.done();
		return { kind: "start", playMs, notices: [ { key: "UIIT_MGS_ARENA_START", value: 0 } ] };
	}
	if ( code === CODE_RESULT ) {
		const arena = read.u8(), outcome = read.u8(), coins = read.u8(), skillExp = read.u32();
		read.done();
		if ( outcome < ARENA_OUTCOME_WIN || outcome > ARENA_OUTCOME_DRAW ) {
			throw new Error( "Invalid battle arena outcome" );
		}
		return { kind: "result", arena, outcome, coins, skillExp };
	}
	if ( code === CODE_JOIN_ING || code === CODE_JOIN_ING_AGAIN ) {
		read.u8();
		read.done();
		return { kind: "notice", notices: [ { key: "UIIT_MGS_ARENA_JOIN_ING", value: 0 } ] };
	}
	if ( code === CODE_ALARM_FIVE || code === CODE_ALARM_ONE ) {
		read.u8();
		read.u16();
		read.done();
		return {
			kind: "notice",
			// 8A0169 prints the alarm, 8A018D/8A01A2 the entry conditions line.
			notices: [ {
				...MATCH_COUNTDOWN,
				key: code === CODE_ALARM_ONE ? "UIIT_MGS_ARENA_START_ALARM_ONE" : "UIIT_MGS_ARENA_START_ALARM",
				value: code === CODE_ALARM_FIVE ? ALARM_FIVE_MINUTES : ALARM_ONE_MINUTE
			}, { key: "UIIT_MSG_ARENA_GAME_ENTERD_ERORR", value: 0 } ]
		};
	}
	if ( code === CODE_PERIOD ) {
		const mode = read.u8(), mask = read.u16();
		read.done();
		// One line per rule (8A04A6), then the guidance (8A056D).
		return {
			kind: "notice",
			notices: [
				...modeRuleNotices( "UIIT_MGS_ARENA_JOIN_ING2", mode, mask ),
				{ key: "UIIT_MGS_ARENA_JOIN_GUIDANCE", value: 0 }
			]
		};
	}
	if ( code === CODE_GUIDANCE ) {
		// 8A0660 sends 0x10 to the 6/7 case (89FE51): one byte read,
		// nothing printed.
		read.u8();
		read.done();
		return { kind: "ignored" };
	}
	if ( code === CODE_EVENT ) return decodeArenaEvent( read );
	// 89F860's default (code 0xA and any other) does nothing.
	return { kind: "ignored" };
}

/*
================
ArenaApply

An application: the mode the manager opened, the rule the window chose
and, for a guild, the roster the master picked.
================
*/
export interface ArenaApply {
	readonly mode: number;
	readonly rule: number;
	readonly members?: readonly number[];
}

/*
================
arenaApplyRequest

0x74D3 {1, mode, rule, [u32 member ids]} (5848A5; the server's 669350
reads the two bytes, 669690 the ids until the packet ends).
================
*/
export function arenaApplyRequest( apply: ArenaApply ): WireFrame {
	arenaModeName( apply.mode );
	arenaRuleName( apply.rule );
	const members = apply.members ?? [];
	if ( apply.mode === ARENA_MODE_GUILD ) {
		if ( members.length > ARENA_GUILD_ROSTER_MAX ) {
			throw new Error( "Invalid battle arena guild roster" );
		}
	} else if ( members.length ) throw new Error( "Only a guild apply carries a roster" );
	for ( const id of members ) {
		if ( !Number.isSafeInteger( id ) || id <= 0 || id > MAX_ID ) throw new Error( "Invalid battle arena member" );
	}
	const payload = new Uint8Array( 3 + 4 * members.length ), view = viewOf( payload );
	payload[0] = ACTION_APPLY;
	payload[1] = apply.mode;
	payload[2] = apply.rule;
	members.forEach( ( id, i ) => view.setUint32( 3 + 4 * i, id, true ) );
	return { opcode: BATTLE_ARENA_REQUEST_OPCODE, payload };
}

/*
================
arenaCancelRequest

0x74D3 {2} (the manager talk's cancel row, 703859).
================
*/
export function arenaCancelRequest(): WireFrame {
	return { opcode: BATTLE_ARENA_REQUEST_OPCODE, payload: Uint8Array.of( ACTION_CANCEL ) };
}

/*
================
ArenaManagerRow

The manager's talk row (6F87B0): cancel while registered, else the open
mode's row carrying the rules its mask opens; none while nothing is open.
================
*/
export type ArenaManagerRow =
	| { readonly kind: "cancel"; readonly label: string; }
	| { readonly kind: "join"; readonly label: string; readonly mode: number; readonly mask: number; };

/*
================
arenaManagerRow
================
*/
export function arenaManagerRow( word: number ): ArenaManagerRow | null {
	if ( word & ARENA_MANAGER_REGISTERED ) return { kind: "cancel", label: "UIIT_STT_ARENA_NPC_CANCEL" };
	const mode = word & MANAGER_MODE_BITS, mask = word & MANAGER_RULE_BITS;
	if ( mode > ARENA_MODE_JOB || !arenaMaskRules( mask ).length ) return null;
	return { kind: "join", label: arenaModeName( mode ), mode, mask };
}

/*
================
ARENA_MANAGER_GREETING

The manager's npcchat base line (npcchat NPC_BATTLE_ARENA_MANAGER), the
text over the first talk page the official guide pictures: "Are you
interested in the Arena, too? ..." above the mode row.
================
*/
export const ARENA_MANAGER_GREETING = "SN_NPC_SD_ARENA_MANAGER_BS";

// The mode row's explanation page (VSRO 7037DC: row +0x10 picks the
// line by mode, 0 random ... 3 job).
const MODE_EXPLANATIONS = [
	"SN_NPC_BATTLE_ARENA_MANAGER_RANDOMMATCH_BS",
	"SN_NPC_BATTLE_ARENA_MANAGER_PARTY_BS",
	"SN_NPC_BATTLE_ARENA_MANAGER_GUILD_BS",
	"SN_NPC_BATTLE_ARENA_MANAGER_JOB_BS"
] as const;

/*
================
ArenaManagerPage

The second talk page a mode row opens: the mode's explanation and the
one register row ahead of the end row the talk window always adds.
================
*/
export interface ArenaManagerPage {
	readonly prompt: string;
	readonly rows: readonly { readonly id: string; readonly label: string; }[];
}

/*
================
arenaManagerPage

VSRO 7037DC (talk action 0x3A, the mode row 6F87B0 lists): the page's
text becomes the mode's SN_NPC_BATTLE_ARENA_MANAGER_*_BS line, the rows
are replaced by one action-0x3B row "1. UIIT_STT_ARENA_NPC_JOIN" carrying
the row's mode and rule mask, and 7001A0 closes the page with the end
row. Only that 0x3B row opens the arena window (703A2B). The cancel row
(row +0x10 = 4) shares the action but sends 0x74D3 {2} at once (703859).
================
*/
export function arenaManagerPage( mode: number ): ArenaManagerPage {
	const prompt = textAt( MODE_EXPLANATIONS, mode );
	if ( !prompt ) throw new Error( "Invalid battle arena mode" );
	return { prompt, rows: [ { id: "npc-battle-arena-join", label: "UIIT_STT_ARENA_NPC_JOIN" } ] };
}

/*
================
BATTLE_ARENA_COPY

The windows' and notices' text. The v1.150 system-text catalogue has no
arena rows, so the HUD serves these keys; every wording is the v1.696
client's own textuisystem English, carried as it stands.
================
*/
export const BATTLE_ARENA_COPY = {
	UIIT_STT_ARENA_RANDOMMATCH: "Random matching Arena",
	UIIT_STT_ARENA_PARTY: "Party collision Arena",
	UIIT_STT_ARENA_GUILD: "Guild collision Arena",
	UIIT_STT_ARENA_JOB: "Job collision Arena",
	UIIT_STT_ARENA_SCORE: "Score",
	UIIT_STT_ARENA_FLAG: "Capture the flag",
	UIIT_STT_ARENA_RANDOM: "Random",
	UIIT_STT_ARENA_NPC_JOIN: "Arena Registration",
	// The manager's talk pages (npcchat greeting, then one explanation
	// per mode: the VSRO textquest_speech&name English, v1.696 rows 302
	// and 329-332, whose random-match English cell is empty).
	SN_NPC_SD_ARENA_MANAGER_BS:
		"Are you interested in the Arena, too?  If you are full of youthful energy in you, then you should jump in! If you go see an operator for Item Exchange in Hotan with Arena coin, you can buy good item.",
	SN_NPC_BATTLE_ARENA_MANAGER_RANDOMMATCH_BS:
		"You can participate in this Battle Arena by yourself. Once the match begins teams are created at random.",
	SN_NPC_BATTLE_ARENA_MANAGER_PARTY_BS:
		"Teams may participate in this Battle Arena. However, only the Party Leader may register a team. Once the party leader registers a team, all the party members will be registered. Please be advised that once a team registers to participate, they are unable to replace their party members and if the Party Leader leaves the party, they will not be able to participate in the Battle Arena.",
	SN_NPC_BATTLE_ARENA_MANAGER_GUILD_BS:
		"Guilds may participate in this Battle Arena. However, only the Guild Master may register a guild. The Guild Master needs to select up to 16 guild members to participate in this Battle Arena. Make sure you select the best guild member and prove to the world that your guild is the best.",
	SN_NPC_BATTLE_ARENA_MANAGER_JOB_BS:
		"At this arena,  Hunters Guild will fight against the Thieves Guild.  If you have bones to pick with your enemy Guild, put on your profession outfit and step up to the challenge.",
	UIIT_STT_ARENA_NPC_CANCEL: "Cancel Registration",
	UIIT_STT_ARENA_JOIN_WINDOW: "Arena Registration",
	UIIT_STT_ARENA_JOIN_WINDOW_RULE: "Conflict Rules / Battle Rules",
	UIIT_STT_ARENA_JOIN_WINDOW_DESCRIPTION: "Arena description",
	UIIT_STT_ARENA_RESULT_WINDOW: "Battle Arena Result",
	UIIT_STT_ARENA_CONSTITUTION_WINDOW: "Formation for participant",
	UIIT_STT_ARENA_CONSTITUTION_WINDOW_ARENA_ENTRY: "Arena participant (%d/%d)",
	UIIT_STT_ARENA_CONSTITUTION_WINDOW_GUILDSMAN: "Guild member (%d/%d)",
	UIIT_STT_ARENA_CONSTITUTION_WINDOW_CHARACTER_NAME: "Character name",
	UIIT_CTL_ARENA_JOIN_WINDOW_COMPLETION: "Registration Completed.",
	UIIT_MSG_ARENA_JOIN_WINDOW_CONFIRMATION: "Do you want to enter [%s-%s]?",
	UIIT_MSG_ARENA_JOIN_WINDOW_DESCRIPTION_SCORE:
		"Earn points in a limited time by killing players and monsters. The team with the most points wins the match. (Player kill: 6 Points / Normal Monster Kill: 1 Point / Champion Monster Kill: 3 Points / Giant Monster Kill: 8 Points / Elite Monster Kill: 60 Points)",
	UIIT_MSG_ARENA_JOIN_WINDOW_DESCRIPTION_FLAG:
		"Place the flag in your team's flagpole. The team with the most points wins. (One flag is 1000 Points. One Player Kill is 1 Point)",
	UIIT_MSG_ARENA_RESULT_WINDOW_COMPENSATION: "Battle Arena Reward.",
	UIIT_MSG_ARENA_RESULT_WINDOW_HONORMEDAL: "Arena Coin : %d",
	UIIT_MSG_ARENA_RESULT_WINDOW_SKILLPOINT: "Skill exp : %d",
	UIIT_MSG_ARENA_REWARD_MESSAGE_ERR: "Inventory is full. Unable to acquire reward.",
	// The coin store (#3910 slice 6): the currency's word and its refusal.
	UIIT_MSG_ARENA_HONORMEDAL: "Arena Coin",
	UIIT_MGS_ARENA_NOT_ENOUGH_COIN: "Not enough coin to purchase that item",
	// The original entry string ends at a colon without listing any conditions.
	UIIT_MSG_ARENA_GAME_ENTERD_ERORR:
		"Be alive, on foot and in the open world. Remove your PvP cape and close your stall.",
	UIIT_MGS_ARENA_NO_MATCH: "Battle Arena could not form a match for you.",
	UIIT_MGS_ARENA_NO_WORLD: "Battle Arena could not open a match. Your registration has been cleared.",
	UIIT_MGS_ARENA_PARTY_TOO_SMALL: "Battle Arena requires at least 5 party members.",
	UIIT_MGS_ARENA_GUILD_TOO_SMALL: "Select at least 10 guild members for Battle Arena.",
	UIIT_MGS_ARENA_JOIN_GUIDANCE_DISPLAY: "Battle Arena [%s-%s] registration has begun.",
	UIIT_MGS_ARENA_JOIN_GUIDANCE_DISPLAY_NOTIFY: "Battle Arena registration is now open.",
	UIIT_MGS_ARENA_JOIN_GUIDANCE: "To participate, please speak with the town's Battle Arena NPC.",
	UIIT_MGS_ARENA_JOIN_WINDOW_COMPLETION: "Battle Arena registration has closed.",
	UIIT_MGS_ARENA_JOIN_WINDOW_COMPLETION_DISPLAY: "[%s] Registration has been completed.",
	UIIT_MGS_ARENA_CANCEL_DISPLAY: "[%s] Registration has been canceled.",
	UIIT_MGS_ARENA_ALREADY_JOIN_ERR:
		'You have already registered. If you wish to cancel your registration, please select "Cancel."',
	UIIT_MGS_ARENA_UNKNOWN_USER: "You are not registered.",
	UIIT_MGS_ARENA_CANT_PARTICIPATE_RIGHT_NOW: "Registration is currently closed.",
	UIIT_MGS_ARENA_ENTRANCE_FAIL: "Failed to enter Arena.",
	UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION:
		"Wear a job suit for Job matches only. Remove it for Random, Guild or Party matches.",
	UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION_PARTY: "Unable to register. You are not in a party.",
	UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION_GUILD: "Unable to register. You are not in a guild.",
	UIIT_MGS_ARENA_JOIN_ING: "Battle Arena registration is open.",
	UIIT_MGS_ARENA_JOIN_ING2: "[%s-%s] Battle Arena registration period.",
	UIIT_MGS_ARENA_START_ALARM: "Battle Arena will begin in %d minutes.",
	UIIT_MGS_ARENA_START_ALARM_ONE: "Battle Arena will begin in %d minute.",
	UIIT_MGS_ARENA_START: "The Battle Arena has started.",
	UIIT_MGS_ARENA_END: "The Battle Arena has ended.",
	UIIT_MGS_ARENA_END_GUIDANCE: "You will now be moved to the starting point of the Battle Arena in %d sec(s).",
	UIIT_MGS_ARENA_SCORE_ACQUISITION: "Earn [%d]points.",
	UIIT_MGS_ARENA_FLAGWAR_RED: "Red Team",
	UIIT_MGS_ARENA_FLAGWAR_BLUE: "Blue Team",
	UIIT_MGS_ARENA_FLAGWAR_INSTALLED_DISPLAY: "[%s]  [%s] placed a flag in flagpole.",
	UIIT_MGS_ARENA_FLAGWAR_PLAYER_PUTDOWN_FLAG: "Other player is placing a flag.",
	UIIT_MGS_ARENA_FLAGWAR_ERR_CANT_PICKING_FLAG_IN_SAFEZONE: "Unable to capture the flag while in the Safe Zone.",
	// v1.696 textuisystem row 4099.
	UIIT_MGS_ARENA_ERR_FLAG_PICKUP: "You already have a flag."
} as const;

/*
================
battleArenaCopy

The arena text for one key, or undefined when the key is not an arena
row (the caller then falls back to the client's own catalogue).
================
*/
export function battleArenaCopy( key: string ): string | undefined {
	const copy: Readonly<Record<string, string>> = BATTLE_ARENA_COPY;
	return copy[key];
}
