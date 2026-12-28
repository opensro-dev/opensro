/*
===========================================================================

stall-network-window.ts - draws the stall network, under both skins

CIFStallNetwork (ginterface GDR_STALL_NETWORK, resinfo ifstallnetwork.txt):
the category combos (41..43) and search button (51), fifteen
ifstallnetworkslot result rows (100..114) under the sort buttons (60..64),
the page manager (80), the carried gold (55) and the purchase button (50).
Under the v1.696 interface (#5118, port-only) the later window
(stall-network-v1696.ts) shows the same search with the same click ids.
stall-hud.ts keeps the search being composed.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { STALL_NETWORK_PAGE_ROWS, type StallListing, type StallState } from "@/engine/foundation/gameplay/stall";
import {
	authoredControl,
	type AuthoredControl,
	type AuthoredLayout,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { moneyPresentation } from "@/engine/foundation/ui/money-presentation";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import {
	STALL_COMBO_LARGE,
	STALL_COMBO_ROWS,
	stallListingLevel,
	type StallNetworkCombo,
	stallNetworkCombos,
	type StallNetworkDraft,
	stallNetworkOrder,
	type StallNetworkSort
} from "@/engine/foundation/ui/stall-network";
import type { StallNetworkCategory } from "@/engine/foundation/ui/stall-network-categories";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { drawComboPopupList } from "./combo-popup-list";
import type { HudItemSlotContext } from "./hud-view";
import { drawPageManager, type PageManagerPaint } from "./page-manager";
import { type createStallNetworkV1696Views, STALL_V1696_COMBO_LABELS } from "./stall-network-v1696";
import { drawStallItem, type StallItemPaint } from "./stall-window";

// ifstallnetwork.txt: the combos' captions stand in the combos' order.
const COMBO_CAPTION_ID = 44, CAPTION_IDS = [ 44, 45, 46, 47, 52, 53 ] as const;
const BUY_ID = 50, SEARCH_ID = 51, GOLD_ID = 55, ITEM_HEAD_ID = 65, PAGES_ID = 80, FIRST_ROW_ID = 100;
const SORT_BUTTONS: readonly (readonly [number, StallNetworkSort])[] = [
	[ 60, "number" ],
	[ 61, "name" ],
	[ 62, "quantity" ],
	[ 63, "level" ],
	[ 64, "price" ]
];
// The controls drawn below with live values, or later than the page, besides
// the result rows.
const PAGE_SKIP = [ 41, 42, 43, 44, 45, 46, 47, 50, 51, 52, 53, 55, 60, 61, 62, 63, 64, 65, 80 ] as const;
// ifstallnetworkslot.txt
const NUMBER_ID = 11, ICON_ID = 12, NAME_ID = 13, QUANTITY_ID = 14, LEVEL_ID = 15, PRICE_ID = 16;
const ROW_SKIP = [ NUMBER_ID, ICON_ID, NAME_ID, QUANTITY_ID, LEVEL_ID, PRICE_ID ] as const;
// The later window's close button, from its right edge and its top.
const LATER_CLOSE_X = 19, LATER_CLOSE_Y = 2;
const PAGE_PREFIX = "stall-net-page:", ITEM_PREFIX = "stall-net-item:", LIST_PREFIX = "stall-net";
const ADMISSION_OWNER = "service:Stall network";

/*
================
StallNetworkPaint
================
*/
export interface StallNetworkPaint extends
	StallItemPaint,
	PageManagerPaint,
	Pick<
		AuthoredFormPaint,
		| "beginWindow"
		| "endWindow"
		| "windowOrigin"
		| "nativeFrame"
		| "nativePage"
		| "authoredLabeledButton"
		| "comboBox"
		| "closeButton"
	> {}

/*
================
StallNetworkView

One frame of the window. roots is the category tree, null while it loads.
searchReady is false for the ten seconds after a search. lineHeight is the
text's, for the open list's rows.
================
*/
export interface StallNetworkView {
	readonly network: StallState["network"];
	readonly draft: StallNetworkDraft;
	readonly roots: readonly StallNetworkCategory[] | null;
	readonly searchReady: boolean;
	readonly gold: number | string;
	readonly pageManager: AuthoredLayout | undefined;
	readonly itemSlots: HudItemSlotContext;
	readonly lineHeight: number;
	readonly copy: ( key: string ) => string;
}

/*
================
ClassicStallNetwork
================
*/
export interface ClassicStallNetwork {
	readonly root: AuthoredControl;
	readonly page: AuthoredLayout;
	readonly cell: AuthoredLayout;
}

/*
================
LaterStallNetwork
================
*/
export interface LaterStallNetwork {
	readonly layout: ResLayout;
	readonly views: ReturnType<typeof createStallNetworkV1696Views>;
}

// What both looks read of a search besides the view.
interface Search {
	readonly combos: readonly StallNetworkCombo[];
	readonly order: readonly number[];
	readonly gold: string;
	readonly searchDisabled: boolean;
	readonly buyDisabled: boolean;
}

// The original window's page with the corner it is placed at.
interface Placed {
	readonly frame: UiAuthoredFrame;
	readonly draw: StallNetworkPaint;
	readonly view: StallNetworkView;
	readonly ox: number;
	readonly oy: number;
}

/*
================
searchOf
================
*/
function searchOf( { network, draft, roots, searchReady, gold, copy }: StallNetworkView ): Search {
	const { rows } = network, medium = roots?.[draft.large]?.children[draft.medium];
	return {
		combos: stallNetworkCombos( draft, roots, copy ),
		order: stallNetworkOrder( rows, draft, rows.map( stallListingLevel ) ).slice( 0, STALL_NETWORK_PAGE_ROWS ),
		gold: moneyPresentation( String( gold ) ).text,
		searchDisabled: !medium || !searchReady,
		buyDisabled: draft.row < 0 || network.buying !== null
	};
}

/*
================
rowWords

A result row's columns. The number counts on across the pages.
================
*/
function rowWords( network: StallState["network"], index: number, row: StallListing ) {
	// 5AF9B0: the price grouped by thousands in UI_GetMoneyAmountColor's tier.
	const { text: price, color } = moneyPresentation( String( row.price ) );
	return {
		number: String( network.page * STALL_NETWORK_PAGE_ROWS + index + 1 ),
		level: String( stallListingLevel( row ) || "" ),
		name: row.item.name ?? "",
		quantity: String( row.quantity ),
		price,
		color
	};
}

/*
================
centred
================
*/
function centred( frame: UiAuthoredFrame, { rect: [, , width, height] }: { readonly rect: UiRect; } ): UiRect {
	return [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ];
}

/*
================
drawOpenList

The twelve visible rows CIFStallNetwork_OnCreate sets on each combo. boxes are
the closed combos, in their order. Returns the list's scroll range, null while
none is open.
================
*/
function drawOpenList(
	frame: UiAuthoredFrame,
	{ draft, lineHeight }: StallNetworkView,
	combos: readonly StallNetworkCombo[],
	boxes: readonly UiRect[]
): number | null {
	const open = combos.findIndex( combo => combo.id === draft.combo && !combo.disabled );
	if ( open < 0 ) return null;
	return drawComboPopupList( frame, {
		anchor: boxes[open]!,
		entries: combos[open]!.entries,
		rows: STALL_COMBO_ROWS,
		first: draft.comboFirst,
		prefix: LIST_PREFIX,
		lineHeight
	} );
}

/*
================
drawListing

One result row of the original window. The item's own control lies over the
row, so hovering the icon shows its help.
================
*/
function drawListing(
	{ frame, draw, view, ox, oy }: Placed,
	cell: AuthoredLayout,
	at: { index: number; rect: UiRect; }
) {
	const { index, rect } = at, row = view.network.rows[index]!, { item } = row;
	const node = ( id: number ) => authoredControl( cell, id ), icon = authoredRect( node( ICON_ID ), ox, oy );
	const words = rowWords( view.network, index, row );

	drawStallItem( frame, draw, { slots: view.itemSlots, id: ITEM_PREFIX + index, item, r: icon } );
	draw.authoredText( frame, { node: node( NUMBER_ID ), ox, oy, value: words.number } );
	draw.authoredText( frame, { node: node( NAME_ID ), ox, oy, value: words.name } );
	draw.authoredText( frame, { node: node( QUANTITY_ID ), ox, oy, value: words.quantity } );
	draw.authoredText( frame, { node: node( LEVEL_ID ), ox, oy, value: words.level } );
	draw.authoredText( frame, { node: { ...node( PRICE_ID ), color: words.color }, ox, oy, value: words.price } );
	frame.controls.push( {
		id: "stall-net-row:" + index,
		label: item.name ?? "Stall network row " + index,
		rect,
		kind: "button",
		selected: view.draft.row === index
	} );
	frame.controls.push( { id: ITEM_PREFIX + index, label: words.name, rect: icon, kind: "button" } );
}

/*
================
drawSearchForm

The captions, the three combos, the search button and the columns' heads. The
Item column head (65) is a CIFStatic with header art (gil_subj_button05)
created with the sort buttons in the StallSearchResult section, after the
Create section's result tile (BG_01), so it paints over that tile like the
buttons. Returns the combos' boxes.
================
*/
function drawSearchForm( { frame, draw, view, ox, oy }: Placed, page: AuthoredLayout, search: Search ): UiRect[] {
	const { copy } = view, node = ( id: number ) => authoredControl( page, id );
	const caption = ( id: number ) => copy( node( id ).text );
	const boxes = search.combos.map( combo => authoredRect( node( combo.id ), ox, oy ) );

	for ( const id of CAPTION_IDS ) draw.authoredText( frame, { node: node( id ), ox, oy, value: caption( id ) } );
	search.combos.forEach( ( { id, value, disabled }, i ) => {
		const label = caption( COMBO_CAPTION_ID + id - STALL_COMBO_LARGE );
		draw.comboBox( frame, { r: boxes[i]!, id: "stall-net-combo:" + id, label, value, disabled } );
	} );
	draw.authoredLabeledButton( frame, {
		node: node( SEARCH_ID ),
		ox,
		oy,
		id: "stall-net-search",
		caption: caption( SEARCH_ID ),
		disabled: search.searchDisabled
	} );
	for ( const [id, sort] of SORT_BUTTONS ) {
		const button = "stall-net-sort:" + sort;
		draw.authoredLabeledButton( frame, { node: node( id ), ox, oy, id: button, caption: caption( id ) } );
	}
	const head = node( ITEM_HEAD_ID );
	draw.nativePage( frame, { layout: { [head.name]: head }, px: ox, py: oy } );
	return boxes;
}

/*
================
drawPages

The page manager. It has no page, and draws nothing, until the first result
arrives (5ABE6E hides it; the 0xB6F9 answer shows it at its page).
================
*/
function drawPages( { frame, draw, view, ox, oy }: Placed, rect: UiRect ) {
	const { page, pages } = view.network;
	drawPageManager( frame, draw, { layout: view.pageManager, rect, ox, oy, page, pages, prefix: PAGE_PREFIX } );
}

/*
================
drawStallNetworkWindow

Returns the open list's scroll range, null while none is open.
================
*/
export function drawStallNetworkWindow(
	frame: UiAuthoredFrame,
	draw: StallNetworkPaint,
	view: StallNetworkView,
	{ root, page, cell }: ClassicStallNetwork
): number | null {
	const { copy } = view, search = searchOf( view ), mark = draw.beginWindow( frame );
	const [ox, oy] = draw.windowOrigin( frame, { name: "Stall network", initial: centred( frame, root ) } );
	const at: Placed = { frame, draw, view, ox, oy }, node = ( id: number ) => authoredControl( page, id );
	const rowIds = Array.from( { length: STALL_NETWORK_PAGE_ROWS }, ( _, i ) => FIRST_ROW_ID + i );

	draw.nativeFrame( frame, { node: root, px: ox, py: oy, caption: copy( root.text ), closeId: "stall-net-close" } );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: [ ...PAGE_SKIP, ...rowIds ] } );
	const boxes = drawSearchForm( at, page, search );
	for ( const [i, id] of rowIds.entries() ) {
		const rect = authoredRect( node( id ), ox, oy ), index = search.order[i];
		draw.nativePage( frame, { layout: cell, px: rect[0], py: rect[1], exclude: ROW_SKIP } );
		if ( index !== undefined ) {
			drawListing( { frame, draw, view, ox: rect[0], oy: rect[1] }, cell, { index, rect } );
		}
	}
	drawPages( at, node( PAGES_ID ).rect );
	// 5A64D0: "%s %s", the carried gold grouped by thousands, then UIIT_STT_GOLD.
	const gold = `${search.gold} ${copy( "UIIT_STT_GOLD" )}`;
	draw.authoredText( frame, { node: node( GOLD_ID ), ox, oy, value: gold } );
	draw.authoredLabeledButton( frame, {
		node: node( BUY_ID ),
		ox,
		oy,
		id: "stall-net-buy",
		caption: copy( node( BUY_ID ).text ),
		disabled: search.buyDisabled
	} );
	const range = drawOpenList( frame, view, search.combos, boxes );
	draw.endWindow( frame, mark, ADMISSION_OWNER );
	return range;
}

/*
================
drawLaterStallNetworkWindow

Port-only, not native (v1.696 interface, #5118): the later network layout. The
window's size is its CNIFMainFrame root (stallnetwork.2dt 150, 662x561).
Returns the open list's scroll range, null while none is open.
================
*/
export function drawLaterStallNetworkWindow(
	frame: UiAuthoredFrame,
	draw: StallNetworkPaint,
	view: StallNetworkView,
	{ layout, views }: LaterStallNetwork
): number | null {
	const { network, draft, copy } = view, { combos, order, gold, searchDisabled, buyDisabled } = searchOf( view );
	const rows = order.map( index => ({
		...rowWords( network, index, network.rows[index]! ),
		index,
		selected: draft.row === index
	}) );
	const mark = draw.beginWindow( frame ), initial = centred( frame, layout.root ), [, , width, height] = initial;
	const [x, y] = draw.windowOrigin( frame, { name: "Stall network", initial } );
	frame.blocks.push( [ x, y, width, height ] );
	const { pages } = network;
	const places = views.view( layout ).draw( frame, { x, y, copy, rows, pages, gold, searchDisabled, buyDisabled } );

	draw.closeButton( frame, x + width - LATER_CLOSE_X, y + LATER_CLOSE_Y, "stall-net-close" );
	combos.forEach( ( { id, value, disabled }, i ) => {
		const label = copy( STALL_V1696_COMBO_LABELS[i]! );
		draw.comboBox( frame, { r: places.combos[i]!, id: "stall-net-combo:" + id, label, value, disabled } );
	} );
	rows.forEach( ( { index, name }, i ) => {
		const id = ITEM_PREFIX + index, r = places.icons[i]!, { item } = network.rows[index]!;
		drawStallItem( frame, draw, { slots: view.itemSlots, id, item, r } );
		frame.controls.push( { id, label: name, rect: r, kind: "button" } );
	} );
	drawPages( { frame, draw, view, ox: 0, oy: 0 }, places.page );
	const range = drawOpenList( frame, view, combos, places.combos );
	draw.endWindow( frame, mark, ADMISSION_OWNER );
	return range;
}
