/*
===========================================================================

store-page.ts - the mall as a shard's store page gets it, and what it asks

Port-only, custom (SRO_STORE_PAGE). The list is every offer with its texts,
shelves and prices resolved; how they are grouped, sorted and shown is the
page's business. What the page sends is checked here field by field: it is
another program's word.

===========================================================================
*/
import type { MallOffer, MallState, MallTab } from "@/engine/contracts/item-mall";
import type { StorePageAction, StorePageCategory, StorePageGood, StorePagePart } from "@/engine/contracts/store-page";
import { BALLOON_SLOT } from "../gameplay/avatar-socket";
import { iconPath } from "./icon";
import { mallCategoriesLater, mallHotTabBadge, mallPurchaseOutcomeText, mallTabCaptionLater } from "./item-mall-layout";
import { type MallShelf, mallShelfHolds, mallShelves } from "./mall-shelves";
import { tooltipDescription } from "./tooltip-description";

// The bounds of what a page may ask.
const MAX_TEXT = 256;
const MAX_CALL = 900;
const MAX_PICTURES = 1024;
const MAX_QUANTITY = 0xffff;
const MAX_CALL_ID = 0xffffffff;
const HISTORY_PERIODS = 4;
// Where an avatar is worn, by its socket (avatar-socket.ts); partOf adds the
// balloon's.
const PARTS = [ "hat", "dress", "attachment", "flag" ] as const;

/*
================
storePageGoodId

An offer by its place in the mall and its package. The package's id follows
its price, so an id never buys at a price the page did not show.
================
*/
export function storePageGoodId( offer: MallOffer ): string {
	return [ offer.shop, offer.tab, offer.slot, offer.packageId ].join( ":" );
}

/*
================
shelfHolds

The HOT shop's shelves show the marked goods of all the others.
================
*/
function shelfHolds( shelf: MallShelf, offer: MallOffer ): boolean {
	const badge = mallHotTabBadge( shelf.category, shelf.label );
	return badge ? offer.badge === badge : mallShelfHolds( shelf, offer );
}

/*
================
shelfId
================
*/
function shelfId( shelf: MallTab ): string {
	return `${shelf.shop}:${shelf.tab}`;
}

/*
================
partOf
================
*/
function partOf( socket: number | undefined ): StorePagePart | undefined {
	return socket === BALLOON_SLOT ? "balloon" : PARTS[socket ?? -1];
}

/*
================
storePageList

lookup reads the client's text table and gives the key back for a missing one.
Goods keep the mall's order. A category without a tab, such as the native
basket, is left out. sockets are the avatar items' (MallPreviewState).
================
*/
export function storePageList(
	state: MallState,
	lookup: ( key: string ) => string,
	sockets: Readonly<Record<number, number>> = {}
): {
	readonly categories: readonly StorePageCategory[];
	readonly goods: readonly StorePageGood[];
} {
	const shelves = mallCategoriesLater().flatMap( category =>
		mallShelves( state.tabs.filter( tab => tab.category === category.key ) )
	);
	const keys = [ ...new Set( shelves.map( shelf => shelf.category ) ) ];
	const categories = keys.map( key => ({
		key,
		shelves: shelves.filter( shelf => shelf.category === key ).map( ( shelf, position ) => ({
			id: shelfId( shelf ),
			label: mallTabCaptionLater( shelf, position ) ?? lookup( shelf.label )
		}) )
	}) );
	const category = new Map( state.tabs.map( tab => [ shelfId( tab ), tab.category ] ) );
	const goods = state.offers.map( ( offer ): StorePageGood => ({
		id: storePageGoodId( offer ),
		name: offer.name,
		title: lookup( offer.name ),
		description: tooltipDescription( lookup( offer.description ) ).map( row => row.value ).join( "\n" ).trim(),
		icon: iconPath( offer.icon ),
		category: category.get( `${offer.shop}:${offer.tab}` ) ?? "",
		shelves: shelves.filter( shelf => shelfHolds( shelf, offer ) ).map( shelfId ),
		silk: offer.silk,
		bonus: offer.giftSilk,
		honor: offer.honor ?? 0,
		gold: offer.gold ?? 0,
		limit: offer.purchaseLimit,
		count: offer.count ?? 0,
		days: offer.rentDays ?? 0,
		items: offer.itemIds,
		gender: offer.gender,
		part: partOf( sockets[offer.itemIds[0] ?? -1] ),
		badge: offer.badge,
		...(offer.worth === undefined ? {} : { worth: offer.worth }),
		outcome: mallPurchaseOutcomeText( state, [ offer ], 1, 0, false )
	}) );
	return { categories, goods };
}

/*
================
text
================
*/
function text( value: unknown, limit: number ): value is string {
	return typeof value === "string" && value.length <= limit;
}

/*
================
whole
================
*/
function whole( value: unknown, least: number, most: number ): value is number {
	return Number.isInteger( value ) && (value as number) >= least && (value as number) <= most;
}

/*
================
stageRect

A rectangle of finite numbers, or null for none.
================
*/
function stageRect( value: unknown ): StorePageAction | null {
	if ( value === null ) return { kind: "stage", rect: null };
	if ( !Array.isArray( value ) || value.length !== 4 || !value.every( Number.isFinite ) ) return null;
	return { kind: "stage", rect: [ value[0], value[1], value[2], value[3] ] };
}

/*
================
callAction
================
*/
function callAction( id: unknown, body: unknown ): StorePageAction | null {
	if ( !whole( id, 0, MAX_CALL_ID ) || !text( body, MAX_CALL ) ) return null;
	try {
		JSON.parse( body );
	} catch {
		return null;
	}
	return { kind: "call", id, body };
}

/*
================
storePageAction

The page's message as an action, or null for anything that is not one.
================
*/
export function storePageAction( data: unknown ): StorePageAction | null {
	if ( !data || typeof data !== "object" ) return null;
	const { kind, good, quantity, list, period, id, body, rect, by, paths } = data as Record<string, unknown>;
	switch ( kind ) {
		case "ready":
		case "close":
		case "dismiss":
		case "take-off":
			return { kind };
		case "buy":
			return text( good, MAX_TEXT ) && whole( quantity, 1, MAX_QUANTITY ) ? { kind, good, quantity } : null;
		case "wear":
			return text( good, MAX_TEXT ) ? { kind, good } : null;
		case "history":
			if ( list !== "buy" && list !== "receive" || !whole( period, 0, HISTORY_PERIODS - 1 ) ) return null;
			return { kind, list, period };
		case "call":
			return callAction( id, body );
		case "stage":
			return stageRect( rect );
		case "turn":
		case "zoom":
			return Number.isFinite( by ) ? { kind, by: by as number } : null;
		case "pictures":
			if ( !Array.isArray( paths ) || paths.length > MAX_PICTURES ) return null;
			return paths.every( path => text( path, MAX_TEXT ) ) ? { kind, paths: paths as string[] } : null;
		default:
			return null;
	}
}
