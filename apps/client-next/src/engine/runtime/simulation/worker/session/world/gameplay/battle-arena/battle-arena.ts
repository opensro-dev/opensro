/*
===========================================================================

battle-arena.ts - the Battle Arena lane: native 0x34D2 into the feed

Port-only, not native to v1.150 (#3910). While the shard runs the arena
(SRO_BATTLE_ARENA) the worker reads the v1.188 server's Battle Arena notices
(foundation/gameplay/battle-arena.ts decodes them) into the match, the
latched result and the notice lines. With it off the lane consumes
nothing: the frame falls through the receive chain as an unknown opcode,
which is what the v1.150 client does with it.

===========================================================================
*/
import type { BattleArenaFeed, BattleArenaMatch, BattleArenaResult } from "@/engine/contracts/battle-arena";
import type { WireFrame } from "@/engine/contracts/network";
import {
	type ArenaNotice,
	BATTLE_ARENA_NOTICE_OPCODE,
	decodeArenaNotice
} from "@/engine/foundation/gameplay/battle-arena";

// A registration ack's "nothing standing" mode.
const NO_MODE = -1;

/*
================
createBattleArena
================
*/
export function createBattleArena() {
	let enabled = false;
	let match: BattleArenaMatch | null = null;
	let result: BattleArenaResult | null = null;
	let registeredMode = NO_MODE;
	let gauge: { readonly seconds: number; readonly startedAtMs: number; } | undefined;
	let resultSequence = 0;
	// The last team scores, kept past the end: the result window shows
	// them (the VSRO client reads them back from its score window, 89FF88).
	let lastScores: readonly [number, number] = [ 0, 0 ];
	// Never reset (styria.ts's reason): a restarting revision would look
	// like the feed standing still to the windows.
	let revision = 0;

	/*
 ================
 receive

 Consumes a 0x34D2 frame while the arena is on and returns the lines it
 prints; null for any other frame, and for every frame while off.
 ================
 */
	function receive( frame: WireFrame, nowMs: number ): readonly ArenaNotice[] | null {
		if ( !enabled || frame.opcode !== BATTLE_ARENA_NOTICE_OPCODE ) return null;
		const event = decodeArenaNotice( frame.payload );
		revision++;
		if ( event.kind === "arm" ) {
			// 89FCE0: the arm opens the score windows; the timer waits for
			// the begin or a match state.
			match = {
				mode: event.mode,
				rule: event.rule,
				started: false,
				scoreA: 0,
				scoreB: 0,
				ranks: [],
				timerEndsAt: 0
			};
			lastScores = [ 0, 0 ];
			registeredMode = NO_MODE;
			return [];
		}
		if ( event.kind === "start" ) {
			if ( match ) match = { ...match, started: true, timerEndsAt: nowMs + event.playMs };
			return event.notices;
		}
		if ( event.kind === "end" ) {
			match = null;
			return event.notices;
		}
		if ( event.kind === "scores" ) {
			lastScores = [ event.scoreA, event.scoreB ];
			if ( match ) {
				match = { ...match, scoreA: event.scoreA, scoreB: event.scoreB, ranks: event.ranks ?? match.ranks };
			}
			return [];
		}
		if ( event.kind === "sync" ) {
			// 89D0CC: entering the arena (and every ten seconds of play)
			// re-arms the windows and the timer plate; the team score
			// arrives on its own frame.
			match = {
				mode: event.mode,
				rule: event.rule,
				started: true,
				scoreA: match?.scoreA ?? 0,
				scoreB: match?.scoreB ?? 0,
				ranks: match?.ranks ?? [],
				timerEndsAt: nowMs + event.leftMs
			};
			return [];
		}
		if ( event.kind === "result" ) {
			result = {
				arena: event.arena,
				outcome: event.outcome,
				coins: event.coins,
				skillExp: event.skillExp,
				scoreA: lastScores[0],
				scoreB: lastScores[1],
				sequence: ++resultSequence
			};
			return [];
		}
		if ( event.kind === "ack" ) {
			registeredMode = event.registered ? event.mode : NO_MODE;
			return event.notices;
		}
		if ( event.kind === "released" ) {
			registeredMode = NO_MODE;
			return event.notices;
		}
		if ( event.kind === "notice" ) return event.notices;
		if ( event.kind === "gauge" ) {
			gauge = { seconds: event.seconds, startedAtMs: nowMs };
			return [];
		}
		return [];
	}

	return {
		receive,
		/*
 ================
 setEnabled

 The shard's SRO_BATTLE_ARENA switch. Turning it off forgets the
 arena, so a later turn-on starts from the server's next frames.
 ================
 */
		setEnabled( value: boolean ) {
			if ( enabled && !value ) {
				match = null;
				result = null;
				lastScores = [ 0, 0 ];
				registeredMode = NO_MODE;
				gauge = undefined;
				revision++;
			}
			enabled = value;
		},
		enabled: () => enabled,
		/*
 ================
 current

 The feed, or null while the arena is off.
 ================
 */
		current(): BattleArenaFeed | null {
			if ( !enabled ) return null;
			return { match, result, registeredMode, revision, ...(gauge ? { gauge } : {}) };
		},
		/*
 ================
 leave

 A world entry: a login, a teleport or a world transfer. The result
 belongs to the arena session it was earned in (the owner's rule,
 2026-11-26), so any way out of that session closes it; a later match
 never opens on the last one's verdict. The arena's own transfers in and
 out are world entries too, and a result only arrives after the clock,
 so no entry inside a session can drop one still due there.
 ================
 */
		leave() {
			if ( !result ) return;
			result = null;
			revision++;
		},
		/*
 ================
 clear

 A new character: the arena is forgotten, the revision kept.
 ================
 */
		clear() {
			match = null;
			result = null;
			lastScores = [ 0, 0 ];
			registeredMode = NO_MODE;
			gauge = undefined;
			revision++;
		}
	};
}
