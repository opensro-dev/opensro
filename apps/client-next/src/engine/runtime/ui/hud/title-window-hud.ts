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

The Achievement tab (#6176) shows the achievement page instead; each
page keeps its own pick, category and scroll, so a tab switch
returns to the list as it was left. Showing the Achievement page
arms one ask for the achievement snapshot (0x7FE0), which ui.ts sends;
the server pushes a fresh snapshot after a completion.

This owner carries the window's whole behaviour: the page on show,
each page's picked row and scroll state, the wheel and thumb routing,
and the choice a Wear or Untitle click sends. ui.ts keeps only the
window admission and the draw-operation loop.

===========================================================================
*/
import { dragRow } from "@/engine/foundation/ui/row-drag";
import type { UiRect } from "@/engine/contracts/ui";
import { containsPoint } from "@/engine/foundation/ui/hit-test";
import {
	ACHIEVEMENT_CATEGORY_FIRST,
	ACHIEVEMENT_PAGE_CATEGORY,
	ACHIEVEMENT_PAGE_ROW,
	ACHIEVEMENT_PAGE_SCROLL
} from "./achievement-page-view";
import {
	ACHIEVEMENT_PAGE,
	TITLE_CATEGORY_ALL,
	TITLE_PAGE,
	TITLE_WINDOW_CATEGORY,
	TITLE_WINDOW_ROW,
	TITLE_WINDOW_TAB,
	TITLE_WINDOW_UNTITLE,
	TITLE_WINDOW_WEAR
} from "./title-window-view";

// The title page's scrollbar id (title-window-view.ts) and the parts
// chatScrollbar names below a bar's id.
const TITLE_SCROLL = "title-window-scroll";
const SCROLL_UP = "-up";
const SCROLL_DOWN = "-down";
const SCROLL_THUMB = "-thumb";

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
PageList

One page's list: the picked row's id (0 while none is picked), the
first visible row, and the chosen category (E2E9C0 stores the title
page's at 0x768; every row lists until one is chosen).
================
*/
interface PageList {
	selectedId: number;
	firstRow: number;
	category: number;
}

/*
================
PageRoutes

The control ids that act on one page's list.
================
*/
interface PageRoutes {
	readonly list: PageList;
	readonly category: string;
	readonly row: string;
	readonly scroll: string;
}

/*
================
createTitleWindowHud
================
*/
export function createTitleWindowHud() {
	let page = TITLE_PAGE;
	const titles: PageList = { selectedId: 0, firstRow: 0, category: TITLE_CATEGORY_ALL };
	const feats: PageList = { selectedId: 0, firstRow: 0, category: ACHIEVEMENT_CATEGORY_FIRST };
	const routes: readonly PageRoutes[] = [
		{ list: titles, category: TITLE_WINDOW_CATEGORY, row: TITLE_WINDOW_ROW, scroll: TITLE_SCROLL },
		{ list: feats, category: ACHIEVEMENT_PAGE_CATEGORY, row: ACHIEVEMENT_PAGE_ROW, scroll: ACHIEVEMENT_PAGE_SCROLL }
	];
	// The list the last frame drew (its rect, rows, page), the ids
	// its visible rows carried, and how far its scrollbar thumb
	// travels: the pointer and the row picks route against these.
	let drawnList: { readonly rect: UiRect; readonly total: number; readonly page: number; } | null = null;
	let drawnIds: readonly number[] = [];
	let thumbTravel = 0;
	// The choice a Wear or Untitle click armed, for ui.ts to send;
	// null while neither was clicked (or the click could not send).
	let choice: number | null = null;
	// Whether showing the Achievement page armed its snapshot ask.
	let achievementAsk = false;

	/*
================
current

The list of the page on show.
================
	*/
	function current(): PageList {
		return page === ACHIEVEMENT_PAGE ? feats : titles;
	}
	/*
================
show

Puts a page on show; the drawn list is the other page's until the
next frame. The Achievement page arms its ask.
================
	*/
	function show( next: number ) {
		if ( next !== page ) {
			drawnList = null;
			drawnIds = [];
		}
		page = next;
		if ( page === ACHIEVEMENT_PAGE ) achievementAsk = true;
	}
	/*
================
scroll

Moves a list's first visible row by whole rows, clamped to it.
================
	*/
	function scroll( list: PageList, delta: number, total: number, rows: number ) {
		list.firstRow = Math.min( Math.max( 0, total - rows ), Math.max( 0, Math.round( list.firstRow ) + delta ) );
	}
	/*
================
dragThumb

The scrollbar thumb dragged by dy pixels over its travel.
================
	*/
	function dragThumb( dy: number, total: number, rows: number ) {
		if ( thumbTravel <= 0 ) return;
		const range = Math.max( 0, total - rows );
		const list = current();
		list.firstRow = dragRow( list.firstRow, dy, range, thumbTravel );
	}
	/*
================
clickList

A category, row or scroll-step click on one page's list; false when
the id is none of that page's.
================
	*/
	function clickList( route: PageRoutes, id: string ): boolean {
		const { list } = route;
		if ( id.startsWith( route.category ) ) {
			list.category = Number( id.slice( route.category.length ) );
			if ( list === titles ) list.selectedId = 0;
			drawnIds = [];
			list.firstRow = 0;
			return true;
		}
		if ( id.startsWith( route.row ) ) {
			const picked = drawnIds[Number( id.slice( route.row.length ) )];
			if ( picked !== undefined ) list.selectedId = picked;
			return true;
		}
		if ( id !== route.scroll + SCROLL_UP && id !== route.scroll + SCROLL_DOWN ) return false;
		scroll( list, id === route.scroll + SCROLL_UP ? -1 : 1, drawnList?.total ?? 0, drawnList?.page ?? 0 );
		return true;
	}
	return {
		/*
================
state

What the window draws: the page on show and each page's picked
row, category and first visible row. (The window itself is the
"Title" panel; ui.ts owns its opening.)
================
		*/
		state: () => ({
			page,
			selectedId: titles.selectedId,
			firstRow: Math.round( titles.firstRow ),
			category: titles.category,
			achievement: {
				selectedId: feats.selectedId,
				firstRow: Math.round( feats.firstRow ),
				category: feats.category
			}
		}),
		/*
================
click

One control of the window, by its id: a tab, a category button
(lists that category from its top), a row pick, Wear (arms the
picked title's choice), Untitle (arms the untitle choice), or a
scroll step. True when the id is this window's; takeChoice reads
the armed choice out.
================
		*/
		click( id: string ): boolean {
			if ( id.startsWith( TITLE_WINDOW_TAB ) ) {
				show( Number( id.slice( TITLE_WINDOW_TAB.length ) ) );
				return true;
			}
			if ( id === TITLE_WINDOW_WEAR ) {
				if ( titles.selectedId ) choice = titles.selectedId;
				return true;
			}
			if ( id === TITLE_WINDOW_UNTITLE ) {
				choice = 0;
				return true;
			}
			return routes.some( route => clickList( route, id ) );
		},
		/*
================
noteOpened

The window opened: on the Achievement page it asks again, since
the snapshot may be stale since it last showed.
================
		*/
		noteOpened() {
			if ( page === ACHIEVEMENT_PAGE ) achievementAsk = true;
		},
		/*
================
openOn

Puts a page on show before the window opens (the Features menu's
Achievements entry opens it on the Achievement page).
================
		*/
		openOn( next: number ) {
			show( next );
		},
		/*
================
takeAchievementAsk

Whether the Achievement page's ask is armed, once.
================
		*/
		takeAchievementAsk(): boolean {
			const armed = achievementAsk;
			achievementAsk = false;
			return armed;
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
				scroll( current(), Math.sign( event.delta ?? 0 ), drawnList.total, drawnList.page );
				return true;
			}
			const thumb = routes[page]!.scroll + SCROLL_THUMB;
			if ( event.id !== thumb || !drawnList ) return false;
			if ( event.kind === "drag" ) dragThumb( event.dy ?? 0, drawnList.total, drawnList.page );
			return true;
		},
		/*
================
noteDrawn

Records what the last frame drew of the list on show: its geometry,
the ids its visible rows carried (the row picks read them), and its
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

Leaving the world forgets the picks and the drawn list: the next
world's window starts on the Title page, unpicked at the top.
================
		*/
		reset() {
			page = TITLE_PAGE;
			Object.assign( titles, { selectedId: 0, firstRow: 0, category: TITLE_CATEGORY_ALL } );
			Object.assign( feats, { selectedId: 0, firstRow: 0, category: ACHIEVEMENT_CATEGORY_FIRST } );
			drawnList = null;
			drawnIds = [];
			thumbTravel = 0;
			choice = null;
			achievementAsk = false;
		}
	};
}
