/*
===========================================================================

title-window-hud.ts - the Title window's state

The later client's title window (#3502), shipped on: it lists the
character's owned titles from the worker's feed
(contracts/title-window.ts) in grant order, marks the one worn,
and wears the picked one (or untitles) through the worker's
choice. Opening the window asks the server for the owned set
(ui.ts sends the ask on the panel's behalf); the wearer's own
echo keeps the feed's worn id current, so an open window needs
no re-ask.

This owner carries the window's whole behaviour: the picked row,
the list's scroll state, its wheel and thumb routing, and the
choice a Wear or Untitle click sends. ui.ts keeps only the
window admission and the draw-operation loop.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { containsPoint } from "@/engine/foundation/ui/hit-test";
import {
	TITLE_CATEGORY_ALL,
	TITLE_WINDOW_CATEGORY,
	TITLE_WINDOW_ROW,
	TITLE_WINDOW_UNTITLE,
	TITLE_WINDOW_WEAR
} from "./title-window-view";

/*
================
TitleWindowPointerEvent

The pointer shapes the list routes: a wheel turn over it, and its
scrollbar thumb's drags.
================
*/
export interface TitleWindowPointerEvent {
	readonly kind: string;
	readonly id?: string;
	readonly x?: number;
	readonly y?: number;
	readonly delta?: number;
	readonly dy?: number;
}

/*
================
createTitleWindowHud
================
*/
export function createTitleWindowHud() {
	// The picked title's id; 0 while no row is picked.
	let selectedId = 0;
	let firstRow = 0;
	// The chosen category button (E2E9C0 stores it at 0x768); every
	// title lists until one is chosen.
	let category: number = TITLE_CATEGORY_ALL;
	// The list the last frame drew (its rect, rows, page), the ids
	// its visible rows carried, and how far its scrollbar thumb
	// travels: the pointer and the row picks route against these.
	let drawnList: { readonly rect: UiRect; readonly total: number; readonly page: number; } | null = null;
	let drawnIds: readonly number[] = [];
	let thumbTravel = 0;
	// The choice a Wear or Untitle click armed, for ui.ts to send;
	// null while neither was clicked (or the click could not send).
	let choice: number | null = null;

	/*
================
scroll

Moves the first visible row by whole rows, clamped to the list.
================
	*/
	function scroll( delta: number, total: number, page: number ) {
		firstRow = Math.min( Math.max( 0, total - page ), Math.max( 0, firstRow + delta ) );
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
		firstRow = Math.min( range, Math.max( 0, Math.round( firstRow + dy * range / thumbTravel ) ) );
	}
	return {
		/*
================
state

What the window draws: the picked title's id and the first
visible row. (The window itself is the "Title" panel; ui.ts owns
its opening.)
================
		*/
		state: () => ({ selectedId, firstRow, category }),
		/*
================
click

One control of the window, by its id: a category button (lists that
category from its top), a row pick, Wear (arms the
picked title's choice), Untitle (arms the untitle choice), or a
scroll step. True when the id is this window's; takeChoice reads
the armed choice out.
================
		*/
		click( id: string ): boolean {
			if ( id.startsWith( TITLE_WINDOW_CATEGORY ) ) {
				category = Number( id.slice( TITLE_WINDOW_CATEGORY.length ) );
				firstRow = 0;
				return true;
			}
			if ( id.startsWith( TITLE_WINDOW_ROW ) ) {
				const at = Number( id.slice( TITLE_WINDOW_ROW.length ) );
				const picked = drawnIds[at];
				if ( picked !== undefined ) selectedId = picked;
				return true;
			}
			if ( id === TITLE_WINDOW_WEAR ) {
				if ( selectedId ) choice = selectedId;
				return true;
			}
			if ( id === TITLE_WINDOW_UNTITLE ) {
				choice = 0;
				return true;
			}
			if ( id === "title-window-scroll-up" || id === "title-window-scroll-down" ) {
				scroll( id === "title-window-scroll-up" ? -1 : 1, drawnList?.total ?? 0, drawnList?.page ?? 0 );
				return true;
			}
			return false;
		},
		/*
================
takeChoice

The choice the last Wear or Untitle click armed (a title id, or
0 to untitle), once; null when no click armed one - a Wear with
no row picked arms nothing.
================
		*/
		takeChoice(): number | null {
			const armed = choice;
			choice = null;
			return armed;
		},
		/*
================
pointer

The wheel over the drawn list and its thumb's drags, against the
geometry the last frame drew. True when the event was the list's
(whether or not the position moved).
================
		*/
		pointer( event: TitleWindowPointerEvent ): boolean {
			if ( event.kind === "scroll" ) {
				if ( !drawnList || !containsPoint( drawnList.rect, event.x ?? -1, event.y ?? -1 ) ) {
					return false;
				}
				scroll( Math.sign( event.delta ?? 0 ), drawnList.total, drawnList.page );
				return true;
			}
			if ( event.id === "title-window-scroll-thumb" && drawnList ) {
				if ( event.kind === "drag" ) dragThumb( event.dy ?? 0, drawnList.total, drawnList.page );
				return true;
			}
			return false;
		},
		/*
================
noteDrawn

Records what the last frame drew of the list: its geometry, the
ids its visible rows carried (the row picks read them), and its
scrollbar thumb's travel when a bar was drawn.
================
		*/
		noteDrawn(
			list: { readonly rect: UiRect; readonly total: number; readonly page: number; },
			ids: readonly number[],
			travel?: number
		) {
			drawnList = list;
			drawnIds = ids;
			if ( travel !== undefined ) thumbTravel = travel;
		},
		/*
================
reset

Leaving the world forgets the pick and the drawn list: the next
world's window starts unpicked at the top.
================
		*/
		reset() {
			selectedId = 0;
			firstRow = 0;
			category = TITLE_CATEGORY_ALL;
			drawnList = null;
			drawnIds = [];
			thumbTravel = 0;
			choice = null;
		}
	};
}
