/*
===========================================================================

pvp-duel.ts - the ranked duel queue as a player receives it

Port-only, custom, off by default (server SRO_PVP_QUEUE, client
Experimental row "PvP queue"). The worker decodes the duel events
(port-only 0x3FE1; runtime/.../pvp-duel/pvp-duel.ts) into this feed;
the gameplay snapshot carries it and the HUD draws the duel icon, the
queue panel and pill, the match's countdown, score and leash warning,
the verdict and the PvP Kings board from it; the worker raises the
duel's news (refusals, match found, rounds, the leash, the verdict) as
top-center banner notices. Until the shard answers a
status ask the feed is unavailable and nothing of the duel shows.

Times are wall-clock instants (Date.now()), fixed when the worker
received the event, so the HUD can count down without another frame.

===========================================================================
*/

/*
================
PvpDuelMode

The rated modes: 1 is 1v1, 2 is 2v2 (the wire's mode byte).
================
*/
export type PvpDuelMode = 1 | 2;

/*
================
PvpDuelStanding

One mode's standing: Elo, wins, losses and the place on the visible
board (0 unrated).
================
*/
export interface PvpDuelStanding {
	readonly rating: number;
	readonly wins: number;
	readonly losses: number;
	readonly rank: number;
}

/*
================
PvpDuelQueue

The queue entry the player is in: its mode, when its wait began and
the server's estimate of the whole wait.
================
*/
export interface PvpDuelQueue {
	readonly mode: PvpDuelMode;
	readonly sinceMs: number;
	readonly estimateMs: number;
}

/*
================
PvpDuelPhase
================
*/
export type PvpDuelPhase = "countdown" | "fight" | "reset" | "over";

/*
================
PvpDuelFighter

One fighter of the running match, on the viewer's side or not.
================
*/
export interface PvpDuelFighter {
	readonly hp?: number;
	readonly maxHp?: number;
	readonly ours: boolean;
	readonly name: string;
	readonly rating: number;
}

/*
================
PvpDuelMatch

The running match: its phase and when it ends, the round, each side's
round wins, the spot (region, x, z) and the leash radius in world
units. held marks the first warmup waiting for both sides to finish
loading after the trip out (the shard sends it with no time left).
================
*/
export interface PvpDuelMatch {
	readonly meter?: { readonly damage: readonly [number, number]; readonly hp: readonly [number, number]; };
	readonly mode: PvpDuelMode;
	readonly phase: PvpDuelPhase;
	readonly phaseEndsAtMs: number;
	readonly held?: boolean;
	readonly round: number;
	readonly ours: number;
	readonly theirs: number;
	readonly region: number;
	readonly x: number;
	readonly z: number;
	readonly radius: number;
	readonly fighters: readonly PvpDuelFighter[];
}

/*
================
PvpDuelReadyCount

This warmup's fighters, how many of them are ready, and whether the
player is one of those.
================
*/
export interface PvpDuelReadyCount {
	readonly mine: boolean;
	readonly ready: number;
	readonly fighters: number;
}

/*
================
PvpDuelResult

The verdict: win, loss or a void draw, and the Elo it moved.
================
*/
export interface PvpDuelResult {
	readonly outcome: "win" | "loss" | "void";
	readonly delta: number;
	readonly rating: number;
}

/*
================
PvpDuelBoardRow
================
*/
export interface PvpDuelBoardRow {
	readonly rank: number;
	readonly name: string;
	readonly level: number;
	readonly rating: number;
	readonly wins: number;
	readonly losses: number;
}

/*
================
PvpDuelBoard

One page of the PvP Kings board (pages count from 0) and the player's
own row, null while unrated.
================
*/
export interface PvpDuelBoard {
	readonly mode: PvpDuelMode;
	readonly page: number;
	readonly pages: number;
	readonly total: number;
	readonly rows: readonly PvpDuelBoardRow[];
	readonly own: PvpDuelBoardRow | null;
}

/*
================
PvpDuelLobby

The division's queue at a glance: players queued per mode (1v1, 2v2)
and the matches running.
================
*/
export interface PvpDuelLobby {
	readonly queued: readonly [number, number];
	readonly matches: number;
}

/*
================
PvpDuelLive

One running match in the spectators' list: its id, mode, phase, round,
each side's round wins (the first side first) and its fighters, whose
ours marks the first side.
================
*/
export interface PvpDuelLive {
	readonly id: number;
	readonly mode: PvpDuelMode;
	readonly phase: PvpDuelPhase;
	readonly round: number;
	readonly wins: readonly [number, number];
	readonly fighters: readonly PvpDuelFighter[];
}

/*
================
PvpDuelLivePage

One page of the running matches (pages count from 0).
================
*/
export interface PvpDuelLivePage {
	readonly page: number;
	readonly pages: number;
	readonly matches: readonly PvpDuelLive[];
}

/*
================
PvpDuelFeed

Everything the HUD draws. available turns true at the first status
answer or lobby word: the shard runs the queue. leashForfeitAtMs is
when staying out forfeits, null while inside. lobby is null until the
shard's first lobby word. ready is null until someone is ready in this
warmup. live is the last page of running matches
asked for, and watching the id of the match the player spectates (0 or
absent: none); while watching, match is that match seen from its first
side.
================
*/
export interface PvpDuelFeed {
	readonly available: boolean;
	readonly standings: readonly [PvpDuelStanding, PvpDuelStanding];
	readonly queue: PvpDuelQueue | null;
	readonly match: PvpDuelMatch | null;
	readonly leashForfeitAtMs: number | null;
	readonly ready?: PvpDuelReadyCount | null;
	readonly result: PvpDuelResult | null;
	readonly resultRevision: number;
	readonly board: PvpDuelBoard | null;
	readonly boards?: Readonly<Partial<Record<PvpDuelMode, PvpDuelBoard>>>;
	readonly lobby: PvpDuelLobby | null;
	readonly live?: PvpDuelLivePage | null;
	readonly watching?: number;
	readonly revision: number;
}
