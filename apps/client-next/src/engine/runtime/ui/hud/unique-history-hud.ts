/*
===========================================================================

unique-history-hud.ts - the Unique History window's state (port-only)

Port-only, not native (#4961). The window lists the shard's latest
unique kills from the worker's feed (contracts/unique-history.ts):
the unique, the killer the ledger recorded, and the time. Opening the
window asks the server for a fresh answer (ui.ts sends the request on
the panel's behalf); with the shard's flag off no answer ever comes
and the window only waits.

This owner carries the window's whole behaviour: the list's scroll
state, its wheel and thumb routing, and the server clock run forward
between answers. ui.ts keeps only the window admission and the
draw-operation loop.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import { dragRow } from "@/engine/foundation/ui/row-drag";
import type { UiRect } from "@/engine/contracts/ui";
import type { UniqueHistoryFeed } from "@/engine/contracts/unique-history";
import { containsPoint } from "@/engine/foundation/ui/hit-test";

// The list's scroll bar: its arrows and its thumb.
const SCROLL = verticalScrollIds( "unique-history-scroll" );

/*
================
UniqueHistoryPointerEvent

The pointer shapes the list routes: a wheel turn over it, and its
scrollbar thumb's drags.
================
*/
export interface UniqueHistoryPointerEvent {
	readonly kind: string;
	readonly id?: string;
	readonly x?: number;
	readonly y?: number;
	readonly delta?: number;
	readonly dy?: number;
}

/*
================
createUniqueHistoryHud
================
*/
export function createUniqueHistoryHud() {
	let firstRow = 0;
	// The list the last frame drew (its rect, rows, page) and how far
	// its scrollbar thumb travels: the pointer routes against these.
	let drawnList: { readonly rect: UiRect; readonly total: number; readonly page: number; } | null = null;
	let thumbTravel = 0;
	// The server's clock at the last answer, run forward locally.
	let clockRevision = -1;
	let clockBase = { serverMs: 0, atMs: 0 };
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

What the window draws: the first visible row. (The window itself is
the "Unique History" panel; ui.ts owns its opening.)
================
		*/
		state: () => ({ firstRow: Math.round( firstRow ) }),
		/*
================
click

One control of the window, by its id: steps the list. True when the
id is this window's.
================
		*/
		click( id: string ): boolean {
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
		pointer( event: UniqueHistoryPointerEvent ): boolean {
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
serverNowMs

The server's clock at `atMs`: the last answer's time run forward by
the local one, so "50 min ago" keeps moving between answers. An
answer revision rebases it; no answer reads as 0.
================
		*/
		serverNowMs( feed: UniqueHistoryFeed | null, atMs: number ): number {
			if ( !feed ) return 0;
			if ( feed.revision !== clockRevision ) {
				clockRevision = feed.revision;
				clockBase = { serverMs: feed.serverNowMs, atMs };
			}
			return clockBase.serverMs + Math.max( 0, atMs - clockBase.atMs );
		},
		/*
================
reset

Leaving the world forgets the drawn list and the clock: the next
world's first answer starts a fresh one.
================
		*/
		reset() {
			firstRow = 0;
			drawnList = null;
			thumbTravel = 0;
			clockRevision = -1;
			clockBase = { serverMs: 0, atMs: 0 };
		}
	};
}
