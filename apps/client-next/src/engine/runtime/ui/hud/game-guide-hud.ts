/*
===========================================================================

game-guide-hud.ts - the Game Guide window's state

Owns the chosen tab and article, the open groups, both scroll places, the
index beside the page and where the window sits: the guide keeps its own
origin instead of window-placement.ts's. game-guide-window.ts draws from it
and tells it how much there is to scroll; guide-events-hud.ts owns the
server's guide events.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";

export const GUIDE_WIDTH = 420;
export const GUIDE_HEIGHT = 452;
export const GUIDE_INDEX_ROWS = 11;
// The index bar's thumb travels its whole length.
export const GUIDE_INDEX_TRACK = 282;
// The index opens to the left of the page: its left edge from the window's,
// and the band both take the wheel in.
export const GUIDE_INDEX_LEFT = -206;
export const GUIDE_INDEX_TOP = 45;
const PAGE_TOP = 35;
const BAND_BOTTOM = 435;

const PAGE_STEP = 100;
const WHEEL_STEP = 30;

// The index's scroll bar: its arrows and its thumb.
const INDEX_SCROLL = verticalScrollIds( "guide-index" );
const ARTICLE_PREFIX = "guide-article:";
const GROUP_PREFIX = "guide-group:";
const TAB_PREFIX = "guide-tab:";

export type GuideTab = "general" | "events" | "quests";
type Point = readonly [x: number, y: number];

/*
================
clamp
================
*/
function clamp( value: number, most: number ): number {
	return Math.max( 0, Math.min( most, value ) );
}

/*
================
centre
================
*/
function centre( [width, height]: Point ): Point {
	return [ Math.floor( (width - GUIDE_WIDTH) / 2 ), Math.floor( (height - GUIDE_HEIGHT) / 2 ) ];
}

/*
================
createGameGuideHud
================
*/
export function createGameGuideHud() {
	let tab: GuideTab = "general", article = 0, indexOpen = false;
	const groups = new Set<number>();
	let indexScroll = 0, indexMax = 0;
	let scroll = 0, scrollMax = 0, thumbTravel = 0;
	// null while the window is closed: it opens where it was left, or centred.
	let origin: Point | null = null;
	/*
	================
	choose
	================
	*/
	function choose( id: number ) {
		article = id;
		scroll = 0;
	}
	/*
	================
	chooseTab
	================
	*/
	function chooseTab( next: string ) {
		if ( next !== "general" && next !== "events" && next !== "quests" || next === tab ) return;
		tab = next;
		choose( 0 );
		groups.clear();
		indexScroll = 0;
	}
	/*
	================
	chooseGroup
	================
	*/
	function chooseGroup( id: number ) {
		choose( id );
		if ( !groups.delete( id ) ) groups.add( id );
	}
	return {
		/*
		================
		state
		================
		*/
		state() {
			return { tab, article, indexOpen, groups: groups as ReadonlySet<number>, indexScroll, scroll, thumbTravel };
		},
		/*
		================
		reset
		================
		*/
		reset() {
			tab = "general";
			choose( 0 );
			indexOpen = false;
			groups.clear();
			indexScroll = 0;
			origin = null;
		},
		/*
		================
		show

		Turns to one of the server's event articles.
		================
		*/
		show( event: number ) {
			tab = "events";
			choose( event );
		},
		/*
		================
		press
		================
		*/
		press( id: string ): boolean {
			if ( id.startsWith( ARTICLE_PREFIX ) ) choose( Number( id.slice( ARTICLE_PREFIX.length ) ) );
			else if ( id.startsWith( GROUP_PREFIX ) ) chooseGroup( Number( id.slice( GROUP_PREFIX.length ) ) );
			else if ( id.startsWith( TAB_PREFIX ) ) chooseTab( id.slice( TAB_PREFIX.length ) );
			else if ( id === "guide-sidebar" ) indexOpen = !indexOpen;
			else if ( id === INDEX_SCROLL.down ) indexScroll++;
			else if ( id === INDEX_SCROLL.up ) indexScroll = Math.max( 0, indexScroll - 1 );
			else if ( id === "guide-down" ) scroll += PAGE_STEP;
			else if ( id === "guide-up" ) scroll = Math.max( 0, scroll - PAGE_STEP );
			else return false;
			return true;
		},
		/*
		================
		drag

		A thumb or the window's title. False when the drag moved nothing here.
		================
		*/
		drag( id: string | null, [dx, dy]: Point, screen: Point ): boolean {
			if ( id === INDEX_SCROLL.thumb ) {
				indexScroll = clamp( indexScroll + dy * indexMax / GUIDE_INDEX_TRACK, indexMax );
			} else if ( id === "guide-thumb" && thumbTravel > 0 ) {
				scroll = clamp( scroll + dy * scrollMax / thumbTravel, scrollMax );
			} else if ( id === "guide-drag" ) {
				const [x, y] = origin ?? centre( screen );
				origin = [ clamp( x + dx, screen[0] - GUIDE_WIDTH ), clamp( y + dy, screen[1] - GUIDE_HEIGHT ) ];
			} else return false;
			return true;
		},
		/*
		================
		wheel

		Scrolls the index or the page, whichever is under the pointer.
		================
		*/
		wheel( [px, py]: Point, delta: number, screen: Point ): boolean {
			const [left, top] = origin ?? centre( screen ), x = px - left, y = py - top;
			if ( y >= BAND_BOTTOM ) return false;
			if ( indexOpen && x >= GUIDE_INDEX_LEFT && x < 0 && y >= GUIDE_INDEX_TOP ) {
				indexScroll = Math.max( 0, indexScroll + Math.sign( delta ) );
				return true;
			}
			if ( x < 0 || x >= GUIDE_WIDTH || y < PAGE_TOP ) return false;
			scroll = clamp( scroll + Math.sign( delta ) * WHEEL_STEP, scrollMax );
			return true;
		},
		/*
		================
		fitIndex

		The index has this many rows. Answers the first one to draw.
		================
		*/
		fitIndex( rows: number ): number {
			indexMax = Math.max( 0, rows - GUIDE_INDEX_ROWS );
			indexScroll = Math.min( indexScroll, indexMax );
			return indexScroll;
		},
		/*
		================
		fitPage

		The article runs this far past the page, and its thumb can travel so
		many pixels. Answers how far the page is scrolled.
		================
		*/
		fitPage( overflow: number, travel: number ): number {
			scrollMax = overflow;
			thumbTravel = travel;
			scroll = Math.min( scroll, overflow );
			return scroll;
		},
		/*
		================
		position
		================
		*/
		position(): Point | null {
			return origin;
		},
		/*
		================
		place

		Puts a window that just opened where it was left, or in the middle.
		================
		*/
		place( screen: Point, remembered: () => Point | null ): Point {
			return origin ??= remembered() ?? centre( screen );
		},
		/*
		================
		relay

		A new screen size centres an open guide again.
		================
		*/
		relay( screen: Point ) {
			if ( origin ) origin = centre( screen );
		},
		/*
		================
		close
		================
		*/
		close() {
			origin = null;
		}
	};
}
