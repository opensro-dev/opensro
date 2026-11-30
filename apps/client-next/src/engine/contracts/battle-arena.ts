/*
===========================================================================

battle-arena.ts - the Battle Arena feed's shapes (port-only)

#3910, the shard's SRO_BATTLE_ARENA: what the worker publishes from the
native 0x34D2 frames for the windows. The match is the arena the server
armed (code 4) with its running team scores and rank rows; the result
is the last result (code 9), latched until the player dismisses it.
Teams are 0 and 1 as the server numbers them; nothing here is a
client-side reckoning.

===========================================================================
*/

import type { ArenaRankRow } from "@/engine/foundation/gameplay/battle-arena";

/*
================
BattleArenaMatch
================
*/
export interface BattleArenaMatch {
	readonly mode: number;
	readonly rule: number;
	readonly started: boolean;
	readonly scoreA: number;
	readonly scoreB: number;
	readonly ranks: readonly ArenaRankRow[];
	// When the timer plate (CIFTimerWnd) reaches zero, on the worker's
	// clock; 0 while unarmed. The begin (code 8) and every match state
	// ({0xFF, 0xF0}) arm it.
	readonly timerEndsAt: number;
}

/*
================
BattleArenaResult
================
*/
export interface BattleArenaResult {
	readonly arena: number;
	// 1 win, 2 lose, 3 draw.
	readonly outcome: number;
	readonly coins: number;
	readonly skillExp: number;
	// The team scores the score window last held (the VSRO client's
	// result window reads them back from it, 89FF88 -> 583260).
	readonly scoreA: number;
	readonly scoreB: number;
	// Rises with every result, so the HUD opens the window once per result.
	readonly sequence: number;
}

/*
================
BattleArenaFeed
================
*/
export interface BattleArenaFeed {
	readonly match: BattleArenaMatch | null;
	readonly result: BattleArenaResult | null;
	// The mode of the last registration ack while it stands; -1 none.
	readonly registeredMode: number;
	readonly revision: number;
	// The local player's timed gauge a flag take or placement starts
	// (89C940 case 0x82 arms the player's 5-second gauge, 9DAFE0); the
	// HUD draws it as the dress bar. Absent until the first one.
	readonly gauge?: { readonly seconds: number; readonly startedAtMs: number; };
}

// The panel's windows. The score and rank windows are HUD, not pages.
export type BattleArenaPage = "roster" | "rule" | "result";

/*
================
BattleArenaHudState

What the windows draw: the page, the registration the manager opened
(mode and rule mask), the chosen rule and roster, each formation list's
picked member (the arrows move the left pick in, the right pick out),
each list's scroll, whether the confirm stands, and the worker's feed.
================
*/
export interface BattleArenaHudState {
	readonly page: BattleArenaPage | null;
	readonly mode: number;
	readonly rules: readonly number[];
	readonly rule: number;
	readonly roster: ReadonlySet<number>;
	// Each formation list's picked member (left, right): the VSRO window
	// keeps one selection per list (+0x834, +0x838).
	readonly picks: readonly [number | null, number | null];
	// Each formation list's first shown row (left, right).
	readonly rosterTop: readonly [number, number];
	readonly confirming: boolean;
	readonly feed: BattleArenaFeed | null;
}
