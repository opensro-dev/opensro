/*
===========================================================================

item-mall-layout.ts - native Item Mall page composition

Authored resources own geometry, textures and fonts. This module selects the
sections created by each native owner and describes the programmatic menu.
Premium tab captions use the server's labels, including carried v1.696 tabs.

===========================================================================
*/

import { mallEarnedOnly } from "@/engine/foundation/gameplay/item-mall-catalog";
import type { AuthoredControl, AuthoredLayout } from "./authored-layout";
import type { MallBadge, MallOffer, MallState } from "@/engine/contracts/item-mall";
import type { UiRect } from "@/engine/contracts/ui";
import { RENEWAL_MALL_WIDTH } from "./renewal-mall";
import { mallHonorOffer, mallHonorOutcomeText, mallHonorRows } from "./mall-honor";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { ITEM_MALL_SILK_FIRST_SECTION } from "./native-window-sections";

export const MALL_MENU_COUNT = 8;
export const MALL_ROWS_PER_PAGE = 6;
// The largest page any mall window shows: the renewal window's 2x5 goods
// grid (port-only, foundation/ui/renewal-mall.ts RENEWAL_GOODS_PER_PAGE).
export const MALL_PAGE_SIZE_LIMIT = 10;
// The silk list page's backdrop on the renewal window: CIFSilkBuyList is
// its own window over the mall, so no goods card beneath shows through
// its frame's gaps (owner, 2026-12-12).
export const MALL_SILK_BACKDROP = [ 0, 0, 0, 1 ] as const;
// The phone mall's goods page, port-only: below the action row stand the
// search field, the tabs, the product cards and the pager.
export const COMPACT_MALL_MARGIN = 8;
export const COMPACT_MALL_GAP = 4;
export const COMPACT_MALL_BROWSE_TOP = 124;
const COMPACT_MALL_SEARCH_HEIGHT = 32;
const COMPACT_MALL_SEARCH_PITCH = 36;
const COMPACT_MALL_TAB_PITCH = 28;
const COMPACT_MALL_TAB_WIDTH = 140;
// A tab's caption stands this far in from either side.
const COMPACT_MALL_TAB_INSET = 4;
const COMPACT_MALL_CARD_WIDTH = 240;
export const COMPACT_MALL_CARD_PITCH = 112;
// A card as drawn: its pitch less the gap under it.
export const COMPACT_MALL_CARD_HEIGHT = 108;
export const COMPACT_MALL_PAGER_SIZE = 40;
// The page count's room between the pager's buttons, beside the search.
const COMPACT_MALL_PAGE_COUNT_WIDTH = 48;
const COMPACT_MALL_CARDS = 6;

/*
================
compactMallShopLayout

Port-only: where the phone mall's goods page puts its parts; the search
field (#3257) stands above the tabs while a category is open. Where a card
would reach into the pager (a phone on its side under a browser bar), the
search moves between the pager's buttons and the tabs take as few rows as
the card needs, down to one. The basket's pager row holds its own buttons
(pagerTaken), so there the search keeps its row while that fits. One card
row fits from 308 px of height up.
================
*/
export function compactMallShopLayout( options: {
	width: number;
	height: number;
	tabs: number;
	searchable: boolean;
	pagerTaken: boolean;
} ) {
	const contentWidth = options.width - COMPACT_MALL_MARGIN * 2;
	const pagerTop = options.height - COMPACT_MALL_PAGER_SIZE - COMPACT_MALL_MARGIN;
	const top = ( tabColumns: number, searchRow: boolean ) =>
		COMPACT_MALL_BROWSE_TOP + (searchRow ? COMPACT_MALL_SEARCH_PITCH : 0) +
		Math.ceil( options.tabs / tabColumns ) * COMPACT_MALL_TAB_PITCH;
	const fits = ( productTop: number ) => productTop + COMPACT_MALL_CARD_HEIGHT <= pagerTop;
	let tabColumns = Math.max( 1, Math.floor( contentWidth / COMPACT_MALL_TAB_WIDTH ) );
	const searchRow = options.searchable && fits( top( tabColumns, true ) );
	while ( !fits( top( tabColumns, searchRow ) ) && tabColumns < options.tabs ) tabColumns++;
	const productTop = top( tabColumns, searchRow );
	const pagerLeft = COMPACT_MALL_MARGIN + COMPACT_MALL_PAGER_SIZE + COMPACT_MALL_GAP;
	const besideCount = pagerLeft + COMPACT_MALL_PAGE_COUNT_WIDTH + COMPACT_MALL_GAP;
	const row: UiRect = [ COMPACT_MALL_MARGIN, COMPACT_MALL_BROWSE_TOP, contentWidth, COMPACT_MALL_SEARCH_HEIGHT ];
	const inPager: UiRect = [
		besideCount,
		pagerTop + COMPACT_MALL_GAP,
		options.width - pagerLeft - besideCount,
		COMPACT_MALL_SEARCH_HEIGHT
	];
	const columns = Math.max( 1, Math.min( 2, Math.floor( contentWidth / COMPACT_MALL_CARD_WIDTH ) ) );
	const rows = Math.max( 1, Math.floor( (pagerTop - productTop) / COMPACT_MALL_CARD_PITCH ) );
	return {
		search: searchRow ? row : options.searchable && !options.pagerTaken ? inPager : null,
		tabColumns,
		browsingTop: COMPACT_MALL_BROWSE_TOP + (searchRow ? COMPACT_MALL_SEARCH_PITCH : 0),
		productTop,
		columns,
		pageSize: Math.min( COMPACT_MALL_CARDS, columns * rows )
	};
}

/*
================
compactMallTabRects

Port-only: the phone mall's tabs, a row at a time. They share a row
equally; where that would cut a caption, each takes its own caption's
width and an equal part of what is left. captions are the drawn widths.
================
*/
export function compactMallTabRects(
	captions: readonly number[],
	width: number,
	at: { readonly tabColumns: number; readonly browsingTop: number; }
): UiRect[] {
	const room = width - COMPACT_MALL_MARGIN * 2 - COMPACT_MALL_GAP * (at.tabColumns - 1);
	const equal = room / at.tabColumns;
	return captions.map( ( _, index ) => {
		const column = index % at.tabColumns, first = index - column;
		const needs = captions.slice( first, first + at.tabColumns ).map( w => w + COMPACT_MALL_TAB_INSET * 2 );
		const spare = (room - needs.reduce( ( sum, w ) => sum + w, 0 )) / needs.length;
		const own = spare >= 0 && needs.some( w => w > equal );
		const widths = needs.map( w => own ? w + spare : equal );
		return [
			COMPACT_MALL_MARGIN + widths.slice( 0, column ).reduce( ( sum, w ) => sum + w + COMPACT_MALL_GAP, 0 ),
			at.browsingTop + first / at.tabColumns * COMPACT_MALL_TAB_PITCH,
			widths[column]!,
			COMPACT_MALL_TAB_PITCH
		];
	} );
}

/*
================
compactMallBagLayout

Port-only secondary bag: retain native 32px cells and paginate the available
rows instead of shrinking the glyphs or placing slots below a short viewport.
================
*/
export function compactMallBagLayout( options: {
	width: number;
	height: number;
	total: number;
	equipment: number;
	requestedPage: number;
} ) {
	const { width, height, total, equipment, requestedPage } = options;
	const margin = 16, pitch = 36, top = 128, footer = 56;
	const columns = Math.max( 1, Math.min( 8, Math.floor( (width - margin * 2) / pitch ) ) );
	const rows = Math.max( 1, Math.floor( (height - top - footer) / pitch ) );
	const pageSize = Math.min( 32, columns * rows );
	const capacity = Math.max( 0, total - equipment );
	const pages = Math.max( 1, Math.ceil( capacity / pageSize ) );
	const page = Math.max( 0, Math.min( pages - 1, requestedPage ) );
	const left = (width - columns * pitch) / 2;
	return {
		page,
		pages,
		columns,
		rows: Math.ceil( pageSize / columns ),
		left,
		top,
		slots: Array.from( { length: pageSize }, ( _, index ) => ({
			slot: equipment + page * pageSize + index,
			enabled: page * pageSize + index < capacity,
			rect: [ left + index % columns * pitch, top + Math.floor( index / columns ) * pitch, 32, 32 ] as const
		}) )
	};
}
const MENU_X = 12;
const MENU_Y = 84;
const MENU_STEP = 30;
const MENU_WIDTH = 116;
const MENU_HEIGHT = 28;
const ART = "Media/interface/mall/";

// The two rails are fixed readonly tables, one copy each, so the frame
// that reads a rail allocates nothing for it.
const MALL_CATEGORIES = [
	{ key: "hot", text: "HOT_STORE", icon: "hot" },
	{ key: "MALL_CONSUME", text: "CONSUMPTION", icon: "consum" },
	{ key: "MALL_AVATAR", text: "AVATA", icon: "avatar" },
	{ key: "MALL_PET", text: "PET", icon: "pet" },
	{ key: "package", text: "PACKAGE", icon: "bundle" },
	{ key: "MALL_PREMIUM", text: "PREMIUM", icon: "premium" },
	{ key: "MALL_ARCHEMY", text: "ARCHEMY", icon: "alchemy" },
	{ key: "basket", text: "SHOPPING_BASKET_LIST", icon: "choicelist" }
] as const;

const MALL_CATEGORIES_LATER = [
	{ key: "MALL_CONSUME", text: "CONSUMPTION", icon: "consum" },
	{ key: "MALL_AVATAR", text: "AVATA", icon: "avatar" },
	{ key: "MALL_PET", text: "PET", icon: "pet" },
	{ key: "MALL_PREMIUM", text: "PREMIUM", icon: "premium" },
	{ key: "MALL_ARCHEMY", text: "ARCHEMY", icon: "alchemy" },
	{ key: "MALL_HOT", text: "HOT_STORE", icon: "hot" },
	{ key: "basket", text: "SHOPPING_BASKET_LIST", icon: "choicelist" }
] as const;

/*
================
mallCategories
================
*/
export function mallCategories() {
	return MALL_CATEGORIES;
}

/*
================
mallCategoriesLater

The later client's rail (issue #3257): Expendables, Avatar, Pet,
Premium, Alchemy and the HOT shop, then the basket. It is the rail
every mall window browses (#3916: the v1.696 client's own layout);
the native rail above stands as the v1.150 layout's record, and a
server running SRO_MALL_CATEGORIES=off still ships its catalogue
under the five category codes the two rails share.
================
*/
export function mallCategoriesLater() {
	return MALL_CATEGORIES_LATER;
}

/*
================
MallCategoryList

One rail entry list, native or later: mallCategories() or
mallCategoriesLater().
================
*/
export type MallCategoryList = readonly { key: string; text: string; icon: string; }[];

/*
================
mallMenuControl

CIFItemMall_OnCreate (6BBFA0) creates eight 116x28 tabs at a 30-pixel pitch.
The eighth tab uses the second texture family. 6BC2A5 and 6BC33E establish
the text insets separately from the icon; 6BC466 selects centered text.
categories is the rail list in force (the later one, #3916); the
native list is the default only so a caller naming no rail reads the
v1.150 layout's record. The later rail has seven entries, so the
basket takes the second texture family as the eighth did.
================
*/
export function mallMenuControl(
	template: AuthoredControl,
	index: number,
	selected: boolean,
	disabled = false,
	categories: MallCategoryList = mallCategoriesLater()
): AuthoredControl {
	if ( !Number.isInteger( index ) || index < 0 || index >= categories.length ) {
		throw Error( "Invalid Item Mall category" );
	}
	return {
		...template,
		name: "item-mall-category:" + index,
		id: index,
		client: [ 33, 8, 19, 0 ],
		hAlign: 1,
		vAlign: 0,
		text: "UIIT_STT_SILKMALL_" + categories[index]!.text,
		rect: [ MENU_X, MENU_Y + index * MENU_STEP, MENU_WIDTH, MENU_HEIGHT ],
		texture: disabled ?
			nativeImage( ART + "mall_tab_disable.ddj" ) :
			nativeImageState(
				ART + (index === categories.length - 1 ? "mall_tab2" : "mall_tab") + ".ddj",
				selected ? "_on" : "_off"
			)
	};
}

/*
================
mallDescription

Native 6C17D0 / 6C2390 / 6C29D0 / 6C6350 / 6C6840 switch on
wire tab indices. Translations contain PML and use the common guide renderer.
================
*/
export function mallDescription( category: string, tab: number ): string {
	const prefix = "UIIT_STT_SILKMALL_MAIN_CONSUMPTION_SUBTITLE_";
	switch ( category ) {
		case "MALL_CONSUME":
			return tab >= 0 && tab < 5 ? prefix + [ "SPECIAL", "ORDER_SHEET", "POTION", "COMMUNITY", "TOOL" ][tab] : "";
		case "MALL_AVATAR":
			return tab >= 0 && tab < 4 ? prefix + [ "FLEAMARKET", "DRESS", "HAT", "ATTACH" ][tab] : "";
		case "MALL_PET":
			return tab === 0 ? prefix + "COSETC" : "UIIT_STT_SILKMALL_PET_CONSUME";
		case "MALL_PREMIUM":
			return "UIIT_STT_SILKMALL_MAIN_PREMIUM";
		case "MALL_ARCHEMY":
			// Tab 2 (Others) exists only with the later categories;
			// natively the shop has tabs 0 and 1 alone.
			return tab === 0 ?
				"UIIT_STT_SILKMALL_MAIN_SUB_ARCHEMY_ASTRAL" :
				tab === 1 ?
				"UIIT_STT_SILKMALL_MAIN_SUB_ARCHEMY_ATHANASIA" :
				"";
		default:
			return "";
	}
}

/*
================
mallHotTabBadge

The later client's HOT shop sub-tabs (issue #6102; native v1.696
CIFNewItemMallShopSlot fill 0x7de360 and sub-tab builder 0x7da6d0):
each lists the catalogue offers whose package carries the refpackageitem
column 4 mark it filters by - bit 1 New item, bit 2 Best item (the
port's "hot"), bit 8 Recommend - and the server labels the tab with
that mark's string key. The catalogue adds no listing for them.
================
*/
export function mallHotTabBadge( category: string, label: string ): MallBadge | undefined {
	if ( category !== "MALL_HOT" ) return undefined;
	switch ( label ) {
		case "UIIT_STT_SILKMALL_UPDATE_ITEM":
			return "new";
		case "UIIT_STT_SILKMALL_BESTSELLER_ITEM":
			return "hot";
		case "UILM_STT_DIVISION_RECOMMENDATION":
			return "recommended";
		default:
			return undefined;
	}
}

/*
================
mallTabCaptionLater

The later tabs' captions (issue #3257; native v1.696, #3916): the
later mall names its sub-categories, and v1.150 carries no string for
them, so the captions are the port's literals. category, position and
label are the tab's shop codename, its index within it and the
server's label; a tab the later mall does not rename answers undefined
and the renderer falls back to the server's label. The HOT sub-tabs
answer the v1.696 English names (the v1.696 textdata
UIIT_STT_SILKMALL_UPDATE_ITEM / _BESTSELLER_ITEM /
UILM_STT_DIVISION_RECOMMENDATION, issue #6102). Premium always uses
the server's labels: its optional v1.696 Awakening Item and Others
tabs keep their own names and order.
================
*/
export function mallTabCaptionLater(
	tab: { readonly category: string; readonly label: string; },
	position: number
): string | undefined {
	switch ( mallHotTabBadge( tab.category, tab.label ) ) {
		case "new":
			return "New item";
		case "hot":
			return "Best item";
		case "recommended":
			return "Recommend";
		default:
			break;
	}
	if ( tab.category === "MALL_ARCHEMY" ) {
		return [ undefined, undefined, "Others" ][position];
	}
	return undefined;
}

/*
================
mallBadgeMark

The N/H/R mark on the goods (issue #3257; native v1.696, #3916): the
letter and the chip colour the classic window's offer rows draw at
the icon's top-right corner, for a badge the catalogue stamps.
Colours are the port's own; the later client draws its authored art,
which v1.150 does not ship (the renewal window draws that art).
================
*/
export function mallBadgeMark(
	badge: import("@/engine/contracts/item-mall").MallBadge | undefined
): { letter: string; color: readonly [number, number, number, number]; } | undefined {
	switch ( badge ) {
		case "new":
			return { letter: "N", color: [ 0.16, 0.62, 0.28, 1 ] };
		case "hot":
			return { letter: "H", color: [ 0.85, 0.3, 0.15, 1 ] };
		case "recommended":
			return { letter: "R", color: [ 0.85, 0.65, 0.1, 1 ] };
		default:
			return undefined;
	}
}

/*
================
mallMenuArtwork
================
*/
export function mallMenuArtwork(): readonly string[] {
	return [
		...mallCategoriesLater().flatMap( category => [
			nativeImage( ART + "mall_" + category.icon + "_icon.ddj" ),
			...(category.key === "basket" ?
				[] :
				[ nativeImageState( ART + "mall_" + category.icon + "_icon.ddj", "_disable" ) ])
		] ),
		...[ "mall_tab", "mall_tab2" ].flatMap( family =>
			[ "_on", "_off" ].map( state => nativeImageState( ART + family + ".ddj", state ) )
		),
		nativeImage( ART + "mall_tab_disable.ddj" )
	];
}

/*
================
mallSilkPageNode

Whether a classic shop control belongs to the silk list page: its
sections stand after the shop's own (native-window-sections.ts).
================
*/
export function mallSilkPageNode( node: AuthoredControl ): boolean {
	return (node.creationSection ?? 0) >= ITEM_MALL_SILK_FIRST_SECTION;
}

/*
================
mallSilkPagePlace

Where the silk list page stands on the renewal window: its authored frame
(the classic shop's silk sections, mallSilkPageNode) centred on the window,
as the native list is its own window over the mall. Returns the shop origin
to draw at and the page's screen rect, which blocks input and takes the
backdrop; no rect when the layout holds no silk section. height is the
window's (renewal-mall-wallet.ts).
================
*/
export function mallSilkPagePlace( shop: AuthoredLayout, origin: readonly [number, number], height: number ) {
	let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
	for ( const node of Object.values( shop ) ) {
		if ( !mallSilkPageNode( node ) ) continue;
		left = Math.min( left, node.rect[0] );
		top = Math.min( top, node.rect[1] );
		right = Math.max( right, node.rect[0] + node.rect[2] );
		bottom = Math.max( bottom, node.rect[1] + node.rect[3] );
	}
	if ( !Number.isFinite( left ) ) return { sx: origin[0], sy: origin[1], block: null };
	const sx = origin[0] + Math.round( (RENEWAL_MALL_WIDTH - (right - left)) / 2 ) - left;
	const sy = origin[1] + Math.round( (height - (bottom - top)) / 2 ) - top;
	const block: UiRect = [ sx + left, sy + top, right - left, bottom - top ];
	return { sx, sy, block };
}

/*
================
mallControl

Control IDs are local to their native owner. Never search across layouts,
where the same number can refer to an unrelated widget.
================
*/
export function mallControl( layout: AuthoredLayout, id: number ): AuthoredControl {
	const node = Object.values( layout ).find( control => control.id === id );
	if ( !node ) throw Error( "Missing native Item Mall control " + id );
	return node;
}

/*
================
mallTabControl

6C7760..6C77A8 creates 60x24 tabs at (18,6), advancing x by 62.
================
*/
export function mallTabControl( template: AuthoredControl, index: number, selected: boolean ): AuthoredControl {
	const TAB_X = 18, TAB_Y = 6, TAB_WIDTH = 60, TAB_HEIGHT = 24, TAB_STEP = 62;
	return {
		...template,
		name: "item-mall-tab:" + index,
		id: 201 + index,
		rect: [ TAB_X + index * TAB_STEP, TAB_Y, TAB_WIDTH, TAB_HEIGHT ],
		client: [ 4, 7, 6, 0 ],
		hAlign: 1,
		vAlign: 0,
		texture: nativeImageState( "Media/interface/ifcommon/com_tab.ddj", selected ? "_on" : "_off" )
	};
}

/*
================
mallCategoryIcon
================
*/
export function mallCategoryIcon(
	template: AuthoredControl,
	index: number,
	disabled = false,
	categories: MallCategoryList = mallCategoriesLater()
): AuthoredControl {
	const ICON_X = 6, ICON_Y = 5, ICON_SIZE = 20;
	return {
		...template,
		type: "CIFStatic",
		rect: [ template.rect[0] + ICON_X, template.rect[1] + ICON_Y, ICON_SIZE, ICON_SIZE ],
		texture: nativeImageState(
			ART + "mall_" + categories[index]!.icon + "_icon.ddj",
			disabled ? "_disable" : ""
		)
	};
}

/*
================
mallPageLayout

The mall's page manager over its offer count (pageManagerLayout).
================
*/
export function mallPageLayout( rect: readonly [number, number, number, number], page: number, offers: number ) {
	return pageManagerLayout( rect, page, Math.ceil( offers / MALL_ROWS_PER_PAGE ) );
}

/*
================
pageManagerLayout

A CIFPageManager in groups of four pages at 20 pixels each, as the mall
(6C8CDE) and the stall network (5ABE5B: InitializePages 1, 4, 0x14)
configure it. 5335D0 centers the numbers in the manager rectangle;
decorations are four pixels wide and the arrows sit thirteen pixels
beyond their outside edges.
================
*/
export function pageManagerLayout( rect: readonly [number, number, number, number], page: number, pages: number ) {
	const PAGE_GROUP = 4, PAGE_WIDTH = 20, TEXT_HEIGHT = 14, DECORATION_WIDTH = 4, ARROW_GAP = 13;
	const first = Math.floor( page / PAGE_GROUP ) * PAGE_GROUP;
	const count = Math.min( PAGE_GROUP, pages - first );
	const x = rect[0] + Math.floor( rect[2] / 2 ) - Math.floor( count * PAGE_WIDTH / 2 );
	const y = rect[1] + Math.floor( rect[3] / 2 ) - TEXT_HEIGHT / 2;
	return {
		first,
		count,
		pages,
		x,
		y,
		width: PAGE_WIDTH,
		height: TEXT_HEIGHT,
		left: x - DECORATION_WIDTH - ARROW_GAP,
		right: x + count * PAGE_WIDTH + DECORATION_WIDTH + ARROW_GAP,
		previous: first - PAGE_GROUP,
		next: first + PAGE_GROUP
	};
}

/*
================
mallPageNumberPresentation

How one page number of the manager draws. The page manager is born with
three colours (its constructor defaults): white for a plain page, and
0xFFFF9951 for both the styled face and the current page. Drawing a page
(CIFPageManager_SetCurrentPage) gives the current page the third colour
and the styled font face, and every other page the white and the plain
face; the mall never recolours them.
================
*/
export function mallPageNumberPresentation( page: number, current: number ): {
	color: AuthoredControl["color"] | undefined;
	fontStyle: number;
} {
	return page === current ?
		{ color: [ 1, 0x99 / 255, 0x51 / 255, 1 ], fontStyle: 2 } :
		{ color: undefined, fontStyle: 0 };
}

/*
================
mallCurrencyRows

6BF320 starts y at 80, advances 22 before each mall row and grows the
window by 22 for Silk/points, but by 20 for Gift Silk (6BF625). The
window takes its final height from the accumulated growth (6BF8DA) and
the buttons sit at height - 40 (6BF92A/6BF956). Zero-cost rows are
still present when their authored currency bit is set. The port-only
outcome line (#4133) takes one more such step under the last currency
row and the window grows for it too, so the notice never lands on a
currency row and the buttons stay below it (#4424). An Honor Shop good
(port-only, mall-honor.ts) authors no currency bit: its gold and honor
rows take the Silk row's step instead.
================
*/
export function mallCurrencyRows( offer: MallOffer, quantity: number, points: number ) {
	const ROW_START = 80, ROW_STEP = 22, GIFT_GROWTH = 20, BASE_HEIGHT = 155;
	const rows: { y: number; amount: number; label: string; points: boolean; }[] = [];
	let y = ROW_START, height = BASE_HEIGHT;
	const honor = mallHonorOffer( offer ) ? mallHonorRows( offer, quantity ) : [];
	for ( const row of honor ) {
		y += ROW_STEP;
		height += ROW_STEP;
		rows.push( { y, amount: row.amount, label: row.label, points: false } );
	}
	for ( const currency of [ 2, 4, 16 ] ) {
		if ( !(offer.currencyMask & currency) ) continue;
		y += ROW_STEP;
		height += currency === 4 ? GIFT_GROWTH : ROW_STEP;
		rows.push( {
			y,
			amount: currency === 2 ?
				offer.silk * quantity - points :
				currency === 4 ?
				offer.giftSilk * quantity :
				points,
			label: currency === 2 ?
				"UIIT_STT_SILKMALL_SILK" :
				currency === 4 ?
				"UIIT_CTL_SILK_INQUIRY_GIFT_SILK" :
				"UIIT_STT_SILKMALL_P_POINT",
			points: currency === 16
		} );
	}
	y += ROW_STEP;
	height += ROW_STEP;
	return { rows, height, growth: height - BASE_HEIGHT, noticeY: y };
}

/*
================
mallPurchaseTradable

Whether a purchase with these totals comes out tradable (#4133): the
shard allows it (SRO_EARNED_SILK_TRADABLE), silk is the only currency
spent, and the earned balance alone covers it - the store draws earned
first, so the whole purchase is earned-paid. Anything else is
account-bound. The confirm dialogs print this before the player buys;
the server's bound flag at delivery is the authority.
================
*/
export function mallPurchaseTradable(
	state: MallState,
	silkTotal: number,
	giftSilkTotal: number,
	points: number
): boolean {
	return state.earnedTradable && silkTotal > 0 && giftSilkTotal === 0 && points === 0 &&
		silkTotal <= state.earnedSilk;
}

/*
================
mallPurchaseOutcomeText

The one confirm sentence (#4133): what mallPurchaseTradable decides,
stated before the player buys, for quantity of each of offers with
points spent. Every confirm dialog prints this and nothing else words
the outcome, so the sentence cannot drift from the rule it reports.
Honor Shop goods are bound to the character instead (mall-honor.ts).
================
*/
export function mallPurchaseOutcomeText(
	state: MallState,
	offers: readonly MallOffer[],
	quantity: number,
	points: number,
	many: boolean
): string {
	const first = offers[0];
	if ( !many && first && mallEarnedOnly( first ) && first.silk * quantity > state.earnedSilk ) {
		return `Earned Silk: ${state.earnedSilk} / ${first.silk * quantity} needed`;
	}
	const honor = mallHonorOutcomeText( offers, many );
	if ( honor !== undefined ) return honor;
	const silkTotal = offers.reduce( ( sum, offer ) => sum + offer.silk * quantity, 0 );
	const giftSilkTotal = offers.reduce( ( sum, offer ) => sum + offer.giftSilk * quantity, 0 );
	const tradable = mallPurchaseTradable( state, silkTotal, giftSilkTotal, points );
	if ( many ) {
		return tradable ?
			"Paid with Earned Silk: these items will be tradable" :
			"These items will be account-bound";
	}
	return tradable ? "Paid with Earned Silk: this item will be tradable" : "This item will be account-bound";
}

/*
================
mallQuestionLayout

528920 configures reservation and bulk confirmations. 52859D creates worn
name/cost pairs at y=100 with a 16-pixel pitch; the sentinel row anchors the
native total, points, buttons and final height. On the two boxes that draw
a total row (worn 529846, basket 529BE7) the total control (+0x89C) is
captioned UIIT_MSG_QUESTION_SILKMALL_ZZIM_LUMP_BUY_TOTAL. The worn and
basket boxes grow one more band (NOTICE_GROWTH over the native height and
button row) for the port-only outcome line (#4133) on noticeY, between the
points row and the buttons (#4424); the reservation and removal boxes print
no outcome line and keep their native heights.
================
*/
export function mallQuestionLayout( kind: "reserve" | "remove" | "worn" | "basket", count: number ) {
	const WIDTH = 300, ROW_START = 100, ROW_PITCH = 16, NOTICE_GROWTH = 20;
	const totalY = ROW_START + count * ROW_PITCH;
	return {
		width: WIDTH,
		height: kind === "reserve" ? 203 : kind === "remove" ? 183 : kind === "basket" ?
			150 + NOTICE_GROWTH :
			totalY + 100 + NOTICE_GROWTH,
		buttonY: kind === "reserve" ? 167 : kind === "remove" ? 147 : kind === "basket" ?
			116 + NOTICE_GROWTH :
			totalY + 50 + NOTICE_GROWTH,
		buttonX: kind === "reserve" || kind === "remove" ? 72 : 70,
		caption: kind === "reserve" ? "UIIT_STT_SILKMALL_DO_ZZIM" : kind === "remove" ?
			"UIIT_STT_CONFIRM_BOX" :
			kind === "worn" ?
			"UIIT_STT_SILKMALL_PUT_ON_CLOSE_BUY" :
			"UIIT_STT_SILKMALL_ZZIM_LUMP_BUY",
		message: kind === "reserve" ? "UIIT_MSG_SILKMALL_ZZIM_CONFIRM" : kind === "remove" ?
			"UIIT_MSG_SILKMALL_ZZIM_DELITE" :
			kind === "worn" ?
			"UIIT_MSG_AVATAR_SILKMALL_LUMP_BUY" :
			"UIIT_MSG_QUESTION_SILKMALL_ZZIM_LUMP_BUY",
		confirm: kind === "reserve" ?
			"UIIT_STT_SILKMALL_ZZIM" :
			kind === "remove" ?
			"UIIT_STT_SILKMALL_DEL" :
			"UIIT_STT_BUY",
		messageRect: kind === "reserve" ? [ 19, 107, 263, 55 ] as const : kind === "remove" ?
			[ 19, 100, 263, 55 ] as const :
			[ 12, 49, 276, 14 ] as const,
		rowStart: ROW_START,
		rowPitch: ROW_PITCH,
		totalY: kind === "basket" ? 74 : totalY + 4,
		pointY: kind === "basket" ? 92 : totalY + 22,
		// The port-only outcome line's own row (#4133), one step under the
		// points row; 0 where no outcome line prints (reserve/remove).
		noticeY: kind === "basket" ? 114 : kind === "worn" ? totalY + 44 : 0,
		totalCaption: kind === "worn" || kind === "basket" ?
			"UIIT_MSG_QUESTION_SILKMALL_ZZIM_LUMP_BUY_TOTAL" :
			undefined
	};
}

/*
================
mallSilkPeriodTexts

The Buying list's period combo entries, in the order CIFSilkBuyList
OnCreate (0x6CED10) appends them: 1 day, 7 days, 1 month, 3 months. The
index is the inquiry's whole input (contracts/item-mall.ts).
================
*/
export const mallSilkPeriodTexts = [
	"UIIT_CTL_SILK_INQUIRY_ONEDAY",
	"UIIT_CTL_SILK_INQUIRY_WEEK",
	"UIIT_CTL_SILK_INQUIRY_MONTH",
	"UIIT_CTL_SILK_INQUIRY_THREE_MONTH"
] as const;

/*
================
mallSilkHistoryDate

One history row's date, "YYYY-MM-DD HH:MM" in local time. The native
window never renders a row (its inquiry is an empty stub, 0x6CE6F0), so
the column format is the port's recorded inference (#2269).
================
*/
export function mallSilkHistoryDate( atSeconds: number ): string {
	const date = new Date( atSeconds * 1000 );
	const pad = ( value: number ) => String( value ).padStart( 2, "0" );
	return `${date.getFullYear()}-${pad( date.getMonth() + 1 )}-${pad( date.getDate() )} ` +
		`${pad( date.getHours() )}:${pad( date.getMinutes() )}`;
}
