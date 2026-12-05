/*
===========================================================================

unique-history.ts - the Unique History answer a player receives

Port-only, not native, off by default (server SRO_UNIQUE_HISTORY,
client Experimental row). The player asks (port-only 0x7FDA) when the
Unique History window opens and the worker decodes the answer
(0x3FDA) into this shape (runtime/.../unique-history/unique-history.ts);
the gameplay snapshot carries the latest answer and the HUD window
draws it.
The kills are the shard ledger's latest, newest first - the same
record the public API's uniques page reads. A kill names the unique,
the killer the ledger recorded at kill time, and the time. Never a
respawn time: when a dead unique returns stays secret.

===========================================================================
*/

/*
================
UniqueHistoryKill

One recorded unique kill (port-only 0x3FDA; unique-history.ts). The
name is empty only when the template no longer knows the unique.
================
*/
export interface UniqueHistoryKill {
	readonly refObjId: number;
	readonly name: string;
	readonly killer: string;
	readonly atMs: number;
}

/*
================
UniqueHistoryFeed

The latest kills as last answered by the server, with the server's
clock at composition (the window's times are server time) and a
revision that rises with every answer, so the HUD can tell a fresh
answer from the one it already drew.
================
*/
export interface UniqueHistoryFeed {
	readonly serverNowMs: number;
	readonly kills: readonly UniqueHistoryKill[];
	readonly revision: number;
}
