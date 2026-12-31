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
(0xB4DF or a temple notice) so the window tells a fresh state from the one it
drew.
================
*/
export interface TempleReputationFeed {
	readonly anubis: TempleReputationArea;
	readonly haroeris: TempleReputationArea;
	readonly revision: number;
}

/*
================
Temple event notice kinds

The later server sends the shrine notices on 0x300C subcodes 0x0C17
(alarm), 0x0C18 (union entrance) and 0x0C19 (close reset). The port
carries them on the v1.150 0x3058 event notice: the existing countdown
stays on kind 0x18 so old v1.150 tabs keep reading it, while the new
union entrance and close use kinds 0x17 and 0x19, which v1.150's
0x3058 handler ignores silently.
================
*/
export const TEMPLE_NOTICE_COUNTDOWN = 0x18;
export const TEMPLE_NOTICE_UNION = 0x17;
export const TEMPLE_NOTICE_CLOSE = 0x19;

// The pair byte in the v1.696 client's 0x0C17/0x0C18 handlers: 0 Anubis
// & Isis, 1 Haroeris & Seth, 2 Selkis & Neith (not the schedule order).
export const TEMPLE_PAIR_ANUBIS = 0;
export const TEMPLE_PAIR_HAROERIS = 1;
export const TEMPLE_PAIR_SELKIS = 2;
