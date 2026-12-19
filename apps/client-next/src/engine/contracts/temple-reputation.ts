/*
===========================================================================

temple-reputation.ts - the Egypt temple area-point window's feed (port-only)

Port-only, not native to v1.150 (#5994): the v1.696 client's Temple area
Point window asks the shard (0x74DF {1}) and the server answers 0xB4DF
with the two associations' gate states, schedule stamps and totals. The
worker decodes that answer into this shape (runtime/.../temple-reputation)
and the HUD window draws it.

The two areas are the window's own slot order: Anubis first, Haroeris
second. Each state is the server's gate byte (0 Not Possible, 1 Hunter
Guild, 2 Thief Guild, 3 Show all); each schedule stamp is four bytes
month, day, hour, minute, all zero until the schedule source is wired.

===========================================================================
*/

/*
================
TempleReputationStamp

One four-byte schedule stamp: month, day, hour and minute, as the
v1.188 shard server fills them (define 13 Anubis, define 14 Haroeris).
All zeros means no schedule time is advertised.
================
*/
export interface TempleReputationStamp {
	readonly month: number;
	readonly day: number;
	readonly hour: number;
	readonly minute: number;
}

/*
================
TempleReputationArea

One association's row: its gate-state byte, the next entering stamp,
the AP period's second stamp, and the Trader/Hunter and Robber totals.
================
*/
export interface TempleReputationArea {
	readonly state: number;
	readonly start: TempleReputationStamp;
	readonly end: TempleReputationStamp;
	readonly hunter: number;
	readonly robber: number;
}

/*
================
TempleReputationFeed

Both associations as last answered, one revision per accepted answer
(0xB4DF or 0xB4E0) so the window tells a fresh state from the one it
drew.
================
*/
export interface TempleReputationFeed {
	readonly anubis: TempleReputationArea;
	readonly haroeris: TempleReputationArea;
	readonly revision: number;
}
