/*
===========================================================================

collection-book-hud.ts - the Collection Book window's state

#4898, a v1.188 port: the selected theme, the story slot the player
opened, and the bag row the use-confirm box asks about. The feed arrives
over the worker lane (0x3FD4) only while the shard runs the book, and the
catalogue comes from the asset build; with either missing the window is
not offered and reconcile drops what it held, so a later switch-on never
shows a stale book.

===========================================================================
*/

import type {
	CollectionBookAsk,
	CollectionBookCatalog,
	CollectionBookFeed,
	CollectionBookHudState,
	CollectionBookModel
} from "@/engine/contracts/collection-book";
import { collectionBookModel, collectionBookTheme } from "@/engine/foundation/ui/collection-book";

/*
================
createCollectionBookHud
================
*/
export function createCollectionBookHud() {
	let catalog: CollectionBookCatalog | null = null;
	let feed: CollectionBookFeed | null = null;
	let model: CollectionBookModel | null = null;
	let theme = 0;
	let story: number | null = null;
	let ask: CollectionBookAsk | null = null;

	/*
	================
	selectable

	The theme the window shows: the chosen one while the model still
	holds it, else the catalogue's first.
	================
	*/
	function selectable( wanted: number, next: CollectionBookModel | null ): number {
		if ( !next?.themes.length ) return 0;
		return collectionBookTheme( next, wanted )?.id ?? next.themes[0]!.id;
	}

	/*
	================
	storyOpen

	The open story slot, dropped when its theme or slot leaves the book.
	================
	*/
	function storyOpen( next: CollectionBookModel | null, wantedTheme: number, wantedSlot: number | null ) {
		if ( wantedSlot === null ) return null;
		const slots = collectionBookTheme( next, wantedTheme )?.slots ?? [];
		return slots.some( slot => slot.slot === wantedSlot && slot.registered ) ? wantedSlot : null;
	}

	/*
	================
	state
	================
	*/
	function state(): CollectionBookHudState {
		return { catalog, model, theme, story, ask };
	}

	/*
	================
	reconcile

	One frame: the shard's feed and the published catalogue. Returns
	whether what the window draws changed. Either source going away
	clears the model and the open story, so nothing stale stands.
	================
	*/
	function reconcile(
		nextFeed: CollectionBookFeed | null | undefined,
		nextCatalog: CollectionBookCatalog | null
	): boolean {
		const feedNow = nextFeed ?? null;
		if ( feedNow === feed && nextCatalog === catalog ) return false;
		feed = feedNow;
		catalog = nextCatalog;
		model = feed && catalog ? collectionBookModel( catalog, feed.themes ) : null;
		theme = selectable( theme, model );
		story = storyOpen( model, theme, story );
		if ( ask && !catalog ) ask = null;
		return true;
	}

	/*
	================
	on

	The shard runs the book: its snapshot arrived and the catalogue is
	published. The menu entry is offered only then.
	================
	*/
	function on(): boolean {
		return feed !== null && catalog !== null;
	}

	/*
	================
	selectTheme

	The theme list's row: the open story is a slot of the old theme, so
	it closes.
	================
	*/
	function selectTheme( id: number ) {
		if ( !collectionBookTheme( model, id ) ) return;
		theme = id;
		story = null;
	}

	/*
	================
	openStory

	A registered slot's story; an unregistered slot opens nothing.
	================
	*/
	function openStory( slot: number ) {
		story = storyOpen( model, theme, slot );
	}

	/*
	================
	closeStory
	================
	*/
	function closeStory() {
		story = null;
	}

	/*
	================
	askUse

	The item-use click on a talisman holds the row here until the box
	answers.
	================
	*/
	function askUse( slot: number, refObjId: number ) {
		ask = { slot, refObjId };
	}

	/*
	================
	takeAsk

	The box's answer: the row it asked about, and the ask is retired.
	================
	*/
	function takeAsk(): CollectionBookAsk | null {
		const held = ask;
		ask = null;
		return held;
	}

	/*
	================
	dropAsk

	The box dies with its bag row or the world.
	================
	*/
	function dropAsk() {
		ask = null;
	}

	/*
	================
	reset

	Leaving the session forgets the feed, the catalogue and the window's
	choices.
	================
	*/
	function reset() {
		catalog = null;
		feed = null;
		model = null;
		theme = 0;
		story = null;
		ask = null;
	}

	return {
		state,
		reconcile,
		on,
		selectTheme,
		openStory,
		closeStory,
		askUse,
		takeAsk,
		dropAsk,
		reset
	};
}
