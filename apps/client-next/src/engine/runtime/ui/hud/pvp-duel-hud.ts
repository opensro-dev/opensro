/*
===========================================================================

pvp-duel-hud.ts - the ranked duel's HUD state (port-only, custom)

Server SRO_PVP_QUEUE, Experimental row "PvP queue". This owner keeps
what the duel's pictures choose and when the HUD asks: the board's mode
and page, the status ask's cadence, and the verdict card's window. It
routes the duel's control ids into gameplay commands; ui.ts sends them,
admits the panels and paints hud/pvp-duel-view.ts's ops.

The shard names its switch at world entry (gameplay.pvpQueue), so the
HUD asks for the duel status only when the queue window opens, and
again every STATUS_MS while that window stays open or the player is
queued, so the wait estimate stays fresh. Nothing asks otherwise.

While the queue window is open it also asks for its page of running
matches every LIVE_ASK_MS (the spectators' column; owner, 2026-12-12).
Two clicks on one match's row within DOUBLE_CLICK_MS watch it; the
overlay's Stop watching ends the watch.

===========================================================================
*/
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { PvpDuelFeed, PvpDuelMode } from "@/engine/contracts/pvp-duel";
import {
	PVP_BOARD_MODE_ID,
	PVP_BOARD_NEXT_ID,
	PVP_BOARD_PREVIOUS_ID,
	PVP_JOIN_ID,
	PVP_LEAVE_ID,
	PVP_LIVE_NEXT_ID,
	PVP_LIVE_PREVIOUS_ID,
	PVP_LIVE_ROW_ID,
	PVP_PILL_LEAVE_ID,
	PVP_UNWATCH_ID,
	PVP_VERDICT_MS,
	pvpCountPulseStep,
	pvpLobbyQueued
} from "@/engine/foundation/gameplay/pvp-duel";

// The status re-ask's cadence (see the header).
export const STATUS_MS = 10_000;
// The open board's re-ask: a live board, as the Dynamic Ranking window's.
export const BOARD_ASK_MS = 30_000;
// The open queue window's re-ask of the running matches: a live list.
export const LIVE_ASK_MS = 3_000;
// Two clicks on one row this close together are a double-click.
export const DOUBLE_CLICK_MS = 400;

/*
================
pvpMode
================
*/
function pvpMode( value: string ): PvpDuelMode | null {
	if ( value === "1" ) return 1;
	if ( value === "2" ) return 2;
	return null;
}

/*
================
PvpDuelHudOptions

The Experimental row the overlay follows, and the view's measure of
where the overlay ends (pvp-duel-view.ts pvpDuelOverlayBottom, handed
in by ui.ts, which owns both modules).
================
*/
export interface PvpDuelHudOptions {
	experimental: { state(): { readonly saved: { readonly pvpQueue: boolean; }; }; };
	overlayBottom( feed: PvpDuelFeed | null, now: number, resultUntil: number ): number;
}

/*
================
PvpDuelGameplay

The frame's gameplay fields the overlay reads.
================
*/
interface PvpDuelGameplay {
	readonly pvpQueue?: boolean;
	readonly pvpDuel?: PvpDuelFeed | null;
}

/*
================
createPvpDuelHud
================
*/
export function createPvpDuelHud( options: PvpDuelHudOptions ) {
	let boardMode: PvpDuelMode = 1;
	let boardPage = 0;
	let statusAskedAt = Number.NEGATIVE_INFINITY;
	let boardAskedAt = Number.NEGATIVE_INFINITY;
	let resultRevision = 0;
	let resultUntil = 0;
	// The last pulse step the duel icon's count was drawn at.
	let pulseStep = -1;
	// The running matches' page, when it was last asked, and the last row
	// click (its id and time) a second click may complete.
	let livePage = 0;
	let liveAskedAt = Number.NEGATIVE_INFINITY;
	let rowClick = { id: "", at: Number.NEGATIVE_INFINITY };

	/*
================
boardAsk
================
	*/
	function boardAsk( now: number ): GameplayCommand {
		boardAskedAt = now;
		return { kind: "pvp-duel-board", mode: boardMode, page: boardPage };
	}

	/*
================
liveAsk
================
	*/
	function liveAsk( now: number ): GameplayCommand {
		liveAskedAt = now;
		return { kind: "pvp-duel-matches", page: livePage };
	}

	/*
================
rowPress

A press on a running match's row: the watch on the second press within
DOUBLE_CLICK_MS, else null (the first press is remembered).
================
	*/
	function rowPress( id: string, now: number ): GameplayCommand | null {
		const match = Number( id.slice( PVP_LIVE_ROW_ID.length ) );
		const second = rowClick.id === id && now - rowClick.at <= DOUBLE_CLICK_MS;
		rowClick = second ? { id: "", at: Number.NEGATIVE_INFINITY } : { id, at: now };
		return second && match > 0 ? { kind: "pvp-duel-watch", id: match } : null;
	}

	/*
================
statusDue

The status re-ask when it is due (see statusAsk), else null.
================
	*/
	function statusDue( feed: PvpDuelFeed | null, queueOpen: boolean, now: number ): GameplayCommand | null {
		if ( !queueOpen && !feed?.queue && feed?.lobby ) return null;
		if ( now - statusAskedAt < STATUS_MS ) return null;
		statusAskedAt = now;
		return { kind: "pvp-duel-status" };
	}

	return {
		/*
================
state

The board's mode and page, and when the verdict card goes.
================
		*/
		state: () => ({ boardMode, boardPage, resultUntil }),
		/*
================
countPulse

Whether the duel icon's queue count stepped its pulse since the last
ask (guide-icons-hud.ts drawDuelIcon): ui.ts redraws then. False while
the row is off, the shard runs no queue or nobody queues, so an idle
HUD stays idle.
================
		*/
		countPulse( gameplay: PvpDuelGameplay | null | undefined, now: number ): boolean {
			if ( !options.experimental.state().saved.pvpQueue || gameplay?.pvpQueue !== true ) return false;
			if ( pvpLobbyQueued( gameplay.pvpDuel?.lobby ) <= 0 ) return false;
			const step = pvpCountPulseStep( now );
			if ( step === pulseStep ) return false;
			pulseStep = step;
			return true;
		},
		/*
================
overlayBottom

Where the top-center overlay ends for this frame's gameplay, its gap
included (PvpDuelHudOptions overlayBottom); 0 while the row is off or
the shard runs no queue. The target window stands below it.
================
		*/
		overlayBottom( gameplay: PvpDuelGameplay | null | undefined, now: number ): number {
			if ( !options.experimental.state().saved.pvpQueue || gameplay?.pvpQueue !== true ) return 0;
			return options.overlayBottom( gameplay.pvpDuel ?? null, now, resultUntil );
		},
		/*
================
click

One of the duel's controls by id: the command to send, or null.
================
		*/
		click( id: string, now: number ): GameplayCommand | null {
			if ( id.startsWith( PVP_JOIN_ID ) ) {
				const mode = pvpMode( id.slice( PVP_JOIN_ID.length ) );
				return mode ? { kind: "pvp-duel-join", mode } : null;
			}
			if ( id === PVP_LEAVE_ID || id === PVP_PILL_LEAVE_ID ) return { kind: "pvp-duel-leave" };
			if ( id.startsWith( PVP_BOARD_MODE_ID ) ) {
				boardMode = pvpMode( id.slice( PVP_BOARD_MODE_ID.length ) ) ?? boardMode;
				boardPage = 0;
				return boardAsk( now );
			}
			if ( id === PVP_BOARD_PREVIOUS_ID || id === PVP_BOARD_NEXT_ID ) {
				boardPage = Math.max( 0, boardPage + (id === PVP_BOARD_NEXT_ID ? 1 : -1) );
				return boardAsk( now );
			}
			if ( id.startsWith( PVP_LIVE_ROW_ID ) ) return rowPress( id, now );
			if ( id === PVP_LIVE_PREVIOUS_ID || id === PVP_LIVE_NEXT_ID ) {
				livePage = Math.max( 0, livePage + (id === PVP_LIVE_NEXT_ID ? 1 : -1) );
				return liveAsk( now );
			}
			if ( id === PVP_UNWATCH_ID ) return { kind: "pvp-duel-unwatch" };
			return null;
		},
		/*
================
statusOpened

The queue window opened: ask for the status now.
================
		*/
		statusOpened( now: number ): GameplayCommand {
			statusAskedAt = now;
			// The running matches follow on the next frame (statusAsk).
			liveAskedAt = Number.NEGATIVE_INFINITY;
			return { kind: "pvp-duel-status" };
		},
		/*
================
statusAsk

The status re-ask when it is due (the queue window open or the player
queued), else null. Until the shard first answers, it asks too, so a
player who just entered the world reads the queue's count on the duel
icon at once (the lobby word rides the status answer). With nothing of
that due and the window open, the running matches' re-ask when it is
due (LIVE_ASK_MS).
================
		*/
		statusAsk( feed: PvpDuelFeed | null, queueOpen: boolean, now: number ): GameplayCommand | null {
			const status = statusDue( feed, queueOpen, now );
			if ( status ) return status;
			return queueOpen && now - liveAskedAt >= LIVE_ASK_MS ? liveAsk( now ) : null;
		},
		/*
================
boardOpened

The board window opened: ask for its page now.
================
		*/
		boardOpened: ( now: number ) => boardAsk( now ),
		/*
================
boardAskDue

The open board's re-ask when it is due, else null.
================
		*/
		boardAskDue: ( now: number ) => now - boardAskedAt >= BOARD_ASK_MS ? boardAsk( now ) : null,
		/*
================
noteFeed

A new verdict opens the card's window; a board answered at an earlier
page than the one asked (the shard's last) moves the pager there.
================
		*/
		noteFeed( feed: PvpDuelFeed | null, now: number ) {
			// The board shrank under the open window: the shard answered its
			// last page, and the pager goes on from there.
			const board = feed?.board;
			if ( board && board.mode === boardMode && boardPage >= Math.max( 1, board.pages ) ) boardPage = board.page;
			const live = feed?.live;
			if ( live && livePage >= Math.max( 1, live.pages ) ) livePage = live.page;
			if ( !feed || feed.resultRevision === resultRevision ) return;
			resultRevision = feed.resultRevision;
			if ( feed.result ) resultUntil = now + PVP_VERDICT_MS;
		},
		/*
================
reset

Leaving the world: the next one asks again from the start.
================
		*/
		reset() {
			boardMode = 1;
			boardPage = 0;
			livePage = 0;
			statusAskedAt = boardAskedAt = liveAskedAt = Number.NEGATIVE_INFINITY;
			rowClick = { id: "", at: Number.NEGATIVE_INFINITY };
			resultUntil = 0;
		}
	};
}
