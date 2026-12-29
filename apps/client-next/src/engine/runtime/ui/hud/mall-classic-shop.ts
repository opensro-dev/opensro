/*
===========================================================================

mall-classic-shop.ts - the shop page of the original Item Mall window

The part of ifitemmall under its categories: the subtitle or the search
field, the tabs with their pages and six goods rows, or the basket's two
buttons. The silk list page (mall-silk-page.ts) takes its place when open.

===========================================================================
*/
import type { MallOffer } from "@/engine/contracts/item-mall";
import type { UiRect } from "@/engine/contracts/ui";
import { authoredPaintOrder, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { mallTitle } from "@/engine/foundation/ui/commerce-tooltip";
import {
	MALL_ROWS_PER_PAGE,
	mallBadgeMark,
	mallControl,
	mallDescription,
	mallPageLayout,
	mallTabCaptionLater,
	mallTabControl
} from "@/engine/foundation/ui/item-mall-layout";
import { mallPriceAmount, mallPriceUnitKey } from "@/engine/foundation/ui/mall-honor";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { ClassicMallPaint, ClassicMallView } from "./mall-classic-window";
import { createMallPen, type MallPen } from "./mall-pen";
import { drawPageManager } from "./page-manager";

// The shop's controls (ifitemmallshop): the subtitle, Lump Buy, the front
// page's explanation, the first of six goods rows and the page numbers. The
// tabs borrow the window's menu row.
const SUBTITLE_ID = 41, BUY_ALL_ID = 42, INTRO_ID = 53, FIRST_ROW_ID = 61, PAGES_ID = 74;
const MENU_ID = 8;
// The creation sections the page always draws, and the front page's own.
const PAGE_SECTION = 0, FRONT_SECTION = 2;

// A goods row's controls (ifitemmallshopslot).
const ICON_ID = 1, WEAR_ID = 3, BUY_ID = 4, RESERVE_ID = 6, UNIT_ID = 8, PRICE_ID = 10, NAME_ID = 11, GROUND_ID = 50;
const ROW_DRAWN_HERE = [ UNIT_ID, PRICE_ID, NAME_ID ];

// The search field, over the subtitle: its box and the prompt inside.
const SEARCH_BOX: UiRect = [ 26, 39, 363, 32 ], SEARCH_PROMPT: UiRect = [ 30, 47, 355, 16 ];
const SEARCH_FILL = [ .02, .025, .03, 1 ] as const, SEARCH_LENGTH = 32;
const LEFT = { hAlign: 0, vAlign: 0 } as const, CENTRED = { hAlign: 1, vAlign: 1 } as const;
// The basket's Empty button: 100 px holds the caption, and 4 px is the
// pair's gap, the tab row's own spacing.
const EMPTY_WIDTH = 100, EMPTY_STEP = 104;
// The New, Hot or Recommended mark in the icon's top right corner, and how
// far its letter stands in from the top and the bottom.
const MARK_SIZE = 12, MARK_INSET = 1;

/*
================
moved
================
*/
function moved( [x, y, width, height]: UiRect, pen: MallPen ): UiRect {
	return [ pen.x + x, pen.y + y, width, height ];
}

/*
================
description

The subtitle: the front page's, the basket's or the tab's.
================
*/
function description( { categories, category, tabs, tab }: ClassicMallView["state"] ) {
	if ( category === -1 ) return "UIIT_STT_SILKMALL_MAIN_INTRO";
	if ( categories[category]?.key === "basket" ) return "UIIT_STT_SILKMALL_MAIN_ZZIM_SUB_TITLE_ZZIM";
	const shown = tabs[tab];
	return shown ? mallDescription( shown.category, shown.tab ) : "";
}

/*
================
drawSearch

Port-only (#3257): the later rail's search field stands where the subtitle
stands while browsing. Never locked: its edits are local state, and a locked
editor silently eats its editing keys (#4153).
================
*/
function drawSearch( pen: MallPen, draw: ClassicMallPaint, value: string ) {
	const { frame } = pen, r = moved( SEARCH_BOX, pen ), prompt = moved( SEARCH_PROMPT, pen );
	draw.rect( frame, { r, color: SEARCH_FILL } );
	if ( !value ) frame.quads.push( ...frame.text.quads( "Search", prompt, frame.full, frame.white, LEFT ) );
	frame.controls.push( {
		id: "item-mall-search",
		label: "Search",
		kind: "text",
		rect: r,
		value,
		maxLength: SEARCH_LENGTH,
		textInsets: [ SEARCH_PROMPT[0] - SEARCH_BOX[0], 0, 0, 0 ]
	} );
}

/*
================
drawBasketButtons

Empty (UIIT_CTL_SILKMALL_DELETE_BASKET_ALL, #3916): the later zzim window
pairs it with Lump Buy; this layout authors only Lump Buy, so the port stands
Empty one button to its left on the same art.
================
*/
function drawBasketButtons( pen: MallPen, { data, state }: ClassicMallView, busy: boolean ) {
	const { copy } = pen, tab = mallTabControl( mallControl( data.windows.ifitemmall!, MENU_ID ), 0, true );
	const buyAll = mallControl( data.windows.ifitemmallshop!, BUY_ALL_ID ), [x, y, , height] = buyAll.rect;
	const locked = state.count === 0 || busy;
	pen.button( tab, tab.name, copy( "UIIT_STT_SILKMALL_ZZIM" ) );
	pen.button( buyAll, "item-mall-buy-all", copy( buyAll.text ), locked );
	pen.button(
		{ ...buyAll, rect: [ x - EMPTY_STEP, y, EMPTY_WIDTH, height ] },
		"item-mall-basket-empty",
		copy( "UIIT_CTL_SILKMALL_DELETE_BASKET_ALL" ),
		locked
	);
}

/*
================
drawTabs
================
*/
function drawTabs( pen: MallPen, { data, state }: ClassicMallView ) {
	const template = mallControl( data.windows.ifitemmall!, MENU_ID );
	for ( const [index, tab] of state.tabs.entries() ) {
		const node = mallTabControl( template, index, index === state.tab );
		const later = state.categoriesLater ? mallTabCaptionLater( tab, index ) : undefined;
		pen.button( node, node.name, later ?? pen.copy( tab.label ) );
	}
}

/*
================
drawMark
================
*/
function drawMark( { frame }: MallPen, draw: ClassicMallPaint, [x, y, width]: UiRect, badge: MallOffer["badge"] ) {
	const mark = mallBadgeMark( badge );
	if ( !mark ) return;
	const left = x + width - MARK_SIZE,
		letter: UiRect = [ left, y + MARK_INSET, MARK_SIZE, MARK_SIZE - MARK_INSET * 2 ];
	draw.rect( frame, { r: [ left, y, MARK_SIZE, MARK_SIZE ], color: mark.color } );
	frame.quads.push( ...frame.text.quads( mark.letter, letter, frame.full, frame.white, CENTRED ) );
}

/*
================
rowAction

A row button's id. The ones the mall gives no work keep their own.
================
*/
function rowAction( id: number, index: number ) {
	if ( id === WEAR_ID ) return "item-mall-wear:" + index;
	if ( id === BUY_ID ) return "item-mall-buy:" + index;
	return id === RESERVE_ID ? "item-mall-reserve:" + index : "item-mall-row:" + index + ":" + id;
}

/*
================
drawRowButtons

Wear only where the mannequin can put the goods on. In the basket the
reserve button takes the goods out.
================
*/
function drawRowButtons( pen: MallPen, view: ClassicMallView, offer: MallOffer, index: number, busy: boolean ) {
	const { data, game, state, mall } = view, inBasket = state.categories[state.category]?.key === "basket";
	const wearable = !!game.itemMall && mall.wearEnabled( offer, game.itemMall );
	for ( const node of Object.values( data.windows.ifitemmallshopslot! ) ) {
		if ( node.type !== "CIFButton" ) continue;
		const { id } = node, caption = id === RESERVE_ID && inBasket ? "UIIT_STT_SILKMALL_DEL" : node.text;
		const works = id === WEAR_ID ? wearable : id === BUY_ID || id === RESERVE_ID;
		pen.button( node, rowAction( id, index ), pen.copy( caption ), !works || busy );
	}
}

/*
================
drawRow

CIFItemMallShopSlot_ApplyVisibilityAndButtonStates (6C9420): an empty slot
hides its bar, name, price, silk mark, icon and buttons, but the slot and its
background stay.
================
*/
function drawRow( pen: MallPen, draw: ClassicMallPaint, view: ClassicMallView, index: number, busy: boolean ) {
	const { frame, copy } = pen, { data, state, itemSlots } = view, row = data.windows.ifitemmallshopslot!;
	const offer = state.offers[index];
	if ( !offer ) {
		pen.chrome( mallControl( row, GROUND_ID ) );
		return;
	}
	const label = mallTitle( copy( offer.name ), offer ), picture = mallControl( row, ICON_ID );
	const rect = authoredRect( picture, pen.x, pen.y ), icon = itemSlots.iconPath( offer.icon );
	pen.page( row, ROW_DRAWN_HERE );
	pen.text( mallControl( row, NAME_ID ), label );
	pen.text( mallControl( row, PRICE_ID ), String( mallPriceAmount( offer ) ) );
	pen.text( mallControl( row, UNIT_ID ), copy( mallPriceUnitKey( offer ) ) );
	if ( icon ) pen.image( picture, icon );
	if ( state.categoriesLater ) drawMark( pen, draw, rect, offer.badge );
	frame.controls.push( { id: "item-mall-offer:" + offer.packageId, label, rect, kind: "button" } );
	drawRowButtons( pen, view, offer, index, busy );
}

/*
================
drawGoods

A category's tabs, its page numbers and its goods.
================
*/
function drawGoods( pen: MallPen, draw: ClassicMallPaint, view: ClassicMallView, busy: boolean ) {
	const { data, state } = view, { frame, x, y } = pen, shop = data.windows.ifitemmallshop!;
	const rect = mallControl( shop, PAGES_ID ).rect;
	drawTabs( pen, view );
	drawPageManager( frame, draw, {
		layout: data.windows.ifpagemanager,
		rect,
		ox: x,
		oy: y,
		page: state.page,
		pages: mallPageLayout( rect, state.page, state.count ).pages,
		prefix: "item-mall-page:"
	} );
	for ( let index = 0; index < MALL_ROWS_PER_PAGE; index++ ) {
		const [rx, ry] = mallControl( shop, FIRST_ROW_ID + index ).rect;
		drawRow( createMallPen( frame, draw, x + rx, y + ry ), draw, view, index, busy );
	}
}

/*
================
drawClassicShop
================
*/
export function drawClassicShop(
	frame: UiAuthoredFrame,
	draw: ClassicMallPaint,
	view: ClassicMallView,
	[x, y]: readonly [number, number]
) {
	const { data, game, state } = view, shop = data.windows.ifitemmallshop!, front = state.category === -1;
	const pen = createMallPen( frame, draw, x, y ), basket = state.categories[state.category]?.key === "basket";
	const busy = state.batchPending || !!game.inventoryPending;
	for ( const node of authoredPaintOrder( shop ) ) {
		const { creationSection } = node;
		if ( creationSection === PAGE_SECTION || front && creationSection === FRONT_SECTION ) pen.chrome( node );
	}
	if ( state.categoriesLater && !front && !basket ) drawSearch( pen, draw, state.search );
	else pen.chrome( { ...mallControl( shop, SUBTITLE_ID ), text: description( state ) } );
	if ( front ) pen.chrome( { ...mallControl( shop, INTRO_ID ), text: "UIIT_STT_SILKMALL_MAIN_EXPLAIN" } );
	if ( basket ) drawBasketButtons( pen, view, busy );
	if ( !front ) drawGoods( pen, draw, view, busy );
}
