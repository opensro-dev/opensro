/*
===========================================================================

join-progress-hud.ts - how long a join request has been waiting

A request to join a party, or an Academy, is answered within ten seconds or
given up. Both show the same box (CIFPartyJoinProgress; the Academy's is
GDR_MENTORMATCH_JOIN_PROGRESS, the same class and layout, #6205), which
join-progress-window.ts draws. Owns the gauge's step, so a wait of either
kind moves it.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import { academyJoinLabel } from "@/engine/foundation/gameplay/academy";

// 62E820: the gauge fills over 0x2710 ms in 200 ms steps.
export const JOIN_WAIT_MS = 10_000;
export const JOIN_STEP_MS = 200;
const NOT_WAITING = -1;

type Game = GameplayState | null | undefined;

/*
================
JoinProgress
================
*/
export interface JoinProgress {
	readonly name: string;
	readonly elapsed: number;
}

/*
================
startedJoin

The request under way: the party's first, then the Academy's.
================
*/
function startedJoin( game: Game ): { readonly name: string; readonly since: number; } | null {
	const party = game?.partyMatching?.joining;
	if ( party ) return party;
	const academy = game?.academy, since = academy?.joinStarted;
	const label = academy && since !== undefined ? academyJoinLabel( academy ) : null;
	return label && since !== undefined ? { name: label.campName, since } : null;
}

/*
================
joinProgress

Null once the wait is over.
================
*/
export function joinProgress( game: Game, now: number ): JoinProgress | null {
	const join = startedJoin( game );
	if ( !join ) return null;
	const elapsed = Math.max( 0, now - join.since );
	return elapsed < JOIN_WAIT_MS ? { name: join.name, elapsed } : null;
}

/*
================
createJoinProgressHud
================
*/
export function createJoinProgressHud() {
	let shown = NOT_WAITING;
	return {
		/*
		================
		advance

		True when the gauge moved, or the box came or went.
		================
		*/
		advance( game: Game, now: number ): boolean {
			const progress = joinProgress( game, now );
			const step = progress ? Math.floor( progress.elapsed / JOIN_STEP_MS ) : NOT_WAITING;
			if ( step === shown ) return false;
			shown = step;
			return true;
		}
	};
}
