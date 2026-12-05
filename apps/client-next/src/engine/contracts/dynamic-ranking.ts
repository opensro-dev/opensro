/*
===========================================================================

dynamic-ranking.ts - the Dynamic Ranking answer a player receives

Port-only, not native, off by default (server SRO_DYNAMIC_RANKING,
client Experimental row). The player asks (port-only 0x7FDC) when the
Dynamic Ranking window opens, picks a board, and asks again while the
window stays open; the worker decodes the answer (0x3FDC) into this
shape (runtime/.../dynamic-ranking/dynamic-ranking.ts); the gameplay
snapshot carries the latest answer and the HUD window draws it.
The boards are the public rankings' level and unique-kills orderings
from the same roster and kill ledger the site reads, so the window
and the site can never disagree.

===========================================================================
*/

/*
================
DynamicRankingBoard

One board the window lists: the shard by level, or by unique kills.
================
*/
export type DynamicRankingBoard = "level" | "uniques";

/*
================
DynamicRankingRow

One ranked player (port-only 0x3FDC; dynamic-ranking.ts): the name as
recorded, the level and the unique kills the ledger counts.
================
*/
export interface DynamicRankingRow {
	readonly name: string;
	readonly level: number;
	readonly uniqueKills: number;
}

/*
================
DynamicRankingFeed

One board's top fifty as last answered by the server, with the
server's clock at composition and a revision that rises with every
answer, so the HUD can tell a fresh answer from the one it drew.
================
*/
export interface DynamicRankingFeed {
	readonly serverNowMs: number;
	readonly board: DynamicRankingBoard;
	readonly rows: readonly DynamicRankingRow[];
	readonly revision: number;
}
