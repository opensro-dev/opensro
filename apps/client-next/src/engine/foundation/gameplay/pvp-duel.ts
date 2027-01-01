/*
===========================================================================

pvp-duel.ts - the ranked duel's shared names (port-only, custom)

Server SRO_PVP_QUEUE. The panel names, control ids and the verdict
card's time that the duel's HUD owner (runtime/ui/hud/pvp-duel-hud.ts)
and its view (runtime/ui/hud/pvp-duel-view.ts) both read; ui.ts admits
the panels by these names. The queue count's pulse on the duel icon
(guide-icons-hud.ts) and the redraw that animates it (pvp-duel-hud.ts)
share its steps here.

===========================================================================
*/
import type { PvpDuelFeed, PvpDuelLobby, PvpDuelMatch } from "@/engine/contracts/pvp-duel";

// The panels' names (ui.ts's panel and windowOrigin keys).
export const PVP_QUEUE_PANEL = "PvP Queue";
export const PVP_KINGS_PANEL = "PvP Kings";

// The control ids: every one starts with PVP_DUEL_ID_PREFIX, which ui.ts
// routes to the HUD owner.
export const PVP_DUEL_ID_PREFIX = "pvp-duel-";
export const PVP_AD_ID = "pvp-duel-ad:";
export const PVP_JOIN_ID = "pvp-duel-join:";
export const PVP_LEAVE_ID = "pvp-duel-leave";
// The queue pill's own Leave: the queue window's Leave stands on screen
// with it while the player waits, and the UI refuses two controls of one
// identity ("Duplicate UI control identity: pvp-duel-leave").
export const PVP_PILL_LEAVE_ID = "pvp-duel-pill-leave";
export const PVP_RANK_PAGE_ID = "pvp-duel-rank-page:";
export const QUEUE_RANK_ROWS = 5, BOARD_ROWS = 10;
export const PVP_BOARD_MODE_ID = "pvp-duel-board-mode:";
export const PVP_BOARD_PREVIOUS_ID = "pvp-duel-board-previous";
export const PVP_BOARD_NEXT_ID = "pvp-duel-board-next";
// The queue window's third column, the running matches (owner,
// 2026-12-12): a row by its match id, a double-click watches it; the
// list's pager; the overlay's button that stops watching.
export const PVP_LIVE_ROW_ID = "pvp-duel-live:";
export const PVP_LIVE_PREVIOUS_ID = "pvp-duel-live-previous";
export const PVP_LIVE_NEXT_ID = "pvp-duel-live-next";
export const PVP_UNWATCH_ID = "pvp-duel-unwatch";
// The overlay's button that gives the match up, and how long its first
// press waits for the second, which sends it.
export const PVP_SURRENDER_ID = "pvp-duel-surrender";
export const PVP_SURRENDER_CONFIRM_MS = 4000;
// The overlay's button that says the player is ready for the round.
export const PVP_READY_ID = "pvp-duel-ready";

// How long the verdict card stays after the result arrives.
export const PVP_VERDICT_MS = 6000;

// The queue count breathes between PVP_COUNT_PULSE_LOW and full alpha
// over PVP_COUNT_PULSE_MS, in PVP_COUNT_PULSE_STEPS steps: a redraw five
// times a second while anyone queues, none while nobody does (owner,
// 2026-12-12: "it should pulse but not so distracting").
const PVP_COUNT_PULSE_LOW = 0.45, PVP_COUNT_PULSE_MS = 2400, PVP_COUNT_PULSE_STEPS = 12;

/*
================
pvpLobbyQueued

The players queued in both modes, 0 before the shard's first lobby word.
================
*/
export function pvpLobbyQueued( lobby: PvpDuelLobby | null | undefined ): number {
	return lobby ? lobby.queued[0] + lobby.queued[1] : 0;
}

/*
================
pvpCountPulseStep

The pulse's step at now; a new step is a redraw.
================
*/
export function pvpCountPulseStep( now: number ): number {
	return Math.floor( now * PVP_COUNT_PULSE_STEPS / PVP_COUNT_PULSE_MS );
}

/*
================
pvpCountPulseAlpha

The count's alpha at now, held for the whole step so the drawn count
only changes at a redraw.
================
*/
export function pvpCountPulseAlpha( now: number ): number {
	const phase = pvpCountPulseStep( now ) / PVP_COUNT_PULSE_STEPS;
	const wave = 0.5 + 0.5 * Math.sin( 2 * Math.PI * phase );
	return PVP_COUNT_PULSE_LOW + (1 - PVP_COUNT_PULSE_LOW) * wave;
}

/*
================
pvpDuelLiveMatch

The feed's match while it stands: an over match past its end is gone
(the server sent everyone home).
================
*/
export function pvpDuelLiveMatch( feed: PvpDuelFeed | null | undefined, now: number ): PvpDuelMatch | null {
	const match = feed?.match ?? null;
	if ( !match || (match.phase === "over" && match.phaseEndsAtMs <= now) ) return null;
	return match;
}

/*
================
pvpDuelSurrenderOpen

Whether the player may give the match up now: a fighter, not a
spectator, from the first fight on (the shard refuses it before) until
the verdict.
================
*/
export function pvpDuelSurrenderOpen( feed: PvpDuelFeed | null | undefined, now: number ): boolean {
	const match = pvpDuelLiveMatch( feed, now );
	if ( !match || feed?.watching || match.phase === "over" ) return false;
	return match.round > 1 || match.phase !== "countdown";
}

/*
================
pvpDuelReadyOpen

Whether the player may say they are ready now: a fighter, not a
spectator, in a warmup whose clock runs.
================
*/
export function pvpDuelReadyOpen( feed: PvpDuelFeed | null | undefined, now: number ): boolean {
	const match = pvpDuelLiveMatch( feed, now );
	if ( !match || feed?.watching || match.held ) return false;
	return match.phase === "countdown" && match.phaseEndsAtMs > now;
}
