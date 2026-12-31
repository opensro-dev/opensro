/*
===========================================================================

dynamic-ranking-hud.ts - the Dynamic Ranking window's state (port-only)

Port-only, not native (#4960). The window lists the shard's top
players from the worker's feed (contracts/dynamic-ranking.ts) on two
boards: by level and by unique kills. Opening the window asks the
server for a board's answer (ui.ts sends the request on the panel's
behalf), a board pick asks again, and an open window re-asks on a
cadence so the board stays live; with the shard's flag off no answer
ever comes and the window only waits.

This owner carries the window's whole behaviour: the board on show,
the list's scroll state, its wheel and thumb routing, and the ask
cadence. ui.ts keeps only the window admission and the draw-operation
loop.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import { dragRow } from "@/engine/foundation/ui/row-drag";
import type { UiRect } from "@/engine/contracts/ui";
import type { DynamicRankingBoard } from "@/engine/contracts/dynamic-ranking";
import { containsPoint } from "@/engine/foundation/ui/hit-test";

// The list's scroll bar: its arrows and its thumb.
const SCROLL = verticalScrollIds( "dynamic-ranking-scroll" );

// The open window's re-ask cadence: a live board, not the snapshot
// from the moment it opened (the playbook's 30-second refresh rule).
export const DYNAMIC_RANKING_ASK_MS = 30_000;

/*
================
DynamicRankingPointerEvent

The pointer shapes the list routes: a wheel turn over it, and its
scrollbar thumb's drags.
================
*/
export interface DynamicRankingPointerEvent {
	readonly kind: string;
	readonly id?: string;
	readonly x?: number;
	readonly y?: number;
	readonly delta?: number;
	readonly dy?: number;
}

/*
================
createDynamicRankingHud
================
*/
export function createDynamicRankingHud() {
	let board: DynamicRankingBoard = "level";
	let firstRow = 0;
	let askedAt = Number.NEGATIVE_INFINITY;
	// The list the last frame drew (its rect, rows, page) and how far
	// its scrollbar thumb travels: the pointer routes against these.
	let drawnList: { readonly rect: UiRect; readonly total: number; readonly page: number; } | null = null;
	let thumbTravel = 0;
	/*
================
scroll

Moves the first visible row by whole rows, clamped to the list.
================
	*/
	function scroll( delta: number, total: number, page: number ) {
		firstRow = Math.min( Math.max( 0, total - page ), Math.max( 0, Math.round( firstRow ) + delta ) );
	}
	/*
================
dragThumb

The scrollbar thumb dragged by dy pixels over its travel.
================
	*/
	function dragThumb( dy: number, total: number, page: number ) {
		if ( thumbTravel <= 0 ) return;
		const range = Math.max( 0, total - page );
		firstRow = dragRow( firstRow, dy, range, thumbTravel );
	}
	return {
		/*
================
state

What the window draws: the board on show and the first visible row.
(The window itself is the "Dynamic Ranking" panel; ui.ts owns its
opening.)
================
		*/
		state: () => ({ board, firstRow: Math.round( firstRow ) }),
		/*
================
click

One control of the window, by its id: a board tab (the caller re-asks
for it; the list restarts at the top) or a scroll step. True when the
id is this window's.
================
		*/
		click( id: string ): boolean {
			if ( id === "dynamic-ranking-board-level" || id === "dynamic-ranking-board-uniques" ) {
				board = id === "dynamic-ranking-board-level" ? "level" : "uniques";
				firstRow = 0;
				return true;
			}
			if ( id === SCROLL.up || id === SCROLL.down ) {
				scroll( id === SCROLL.up ? -1 : 1, drawnList?.total ?? 0, drawnList?.page ?? 0 );
				return true;
			}
			return false;
		},
		/*
================
pointer

The wheel over the drawn list and its thumb's drags, against the
geometry the last frame drew. True when the event was the list's
(whether or not the position moved).
================
		*/
		pointer( event: DynamicRankingPointerEvent ): boolean {
			if ( event.kind === "scroll" ) {
				if ( !drawnList || !containsPoint( drawnList.rect, event.x ?? -1, event.y ?? -1 ) ) {
					return false;
				}
				scroll( Math.sign( event.delta ?? 0 ), drawnList.total, drawnList.page );
				return true;
			}
			if ( event.id === SCROLL.thumb && drawnList ) {
				if ( event.kind === "drag" ) dragThumb( event.dy ?? 0, drawnList.total, drawnList.page );
				return true;
			}
			return false;
		},
		/*
================
noteDrawn

Records what the last frame drew of the list: its geometry, and its
scrollbar thumb's travel when a bar was drawn.
================
		*/
		noteDrawn(
			list: { readonly rect: UiRect; readonly total: number; readonly page: number; },
			travel?: number
		) {
			drawnList = list;
			if ( travel !== undefined ) thumbTravel = travel;
		},
		/*
================
noteAsked

Records when the window last asked (an open, a board pick, or the
while-open re-ask), starting the cadence clock.
================
		*/
		noteAsked( now: number ) {
			askedAt = now;
		},
		/*
================
askDue

True when the open window is due its while-open re-ask.
================
		*/
		askDue: ( now: number ) => now - askedAt >= DYNAMIC_RANKING_ASK_MS,
		/*
================
reset

Leaving the world forgets the drawn list and the asks: the next
world's window starts on the level board.
================
		*/
		reset() {
			board = "level";
			firstRow = 0;
			askedAt = Number.NEGATIVE_INFINITY;
			drawnList = null;
			thumbTravel = 0;
		}
	};
}
