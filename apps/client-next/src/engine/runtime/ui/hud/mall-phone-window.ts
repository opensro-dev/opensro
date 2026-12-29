/*
===========================================================================

mall-phone-window.ts - the Item Mall on a phone

Port-only, not native: the mall reflowed for touch over the whole screen.
The balances and three view buttons stand on top; below them the categories,
a category's goods, the bag or the fitting room. An open question
(mall-phone-dialog.ts) covers them. The browsing state is the mall owner's
(item-mall.ts), the goods page's places are item-mall-layout.ts's.

===========================================================================
*/
import type { MallOffer } from "@/engine/contracts/item-mall";
import type { UiRect } from "@/engine/contracts/ui";
import { resolveTextOverlaps } from "@/engine/foundation/rendering/ui-glyphs";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { mallTitle } from "@/engine/foundation/ui/commerce-tooltip";
import {
	COMPACT_MALL_BROWSE_TOP,
	COMPACT_MALL_CARD_HEIGHT,
	COMPACT_MALL_CARD_PITCH,
	compactMallBagLayout,
	compactMallShopLayout,
	compactMallTabRects,
	mallBadgeMark,
	mallCategoryIcon,
	mallControl,
	mallMenuControl,
	mallTabCaptionLater,
	mallTabControl
} from "@/engine/foundation/ui/item-mall-layout";
import { mallCompactPrice, mallHonorBalanceText } from "@/engine/foundation/ui/mall-honor";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { drawPhoneMallDialog } from "./mall-phone-dialog";
import {
	createPhoneMallPen,
	FIELD_FILL,
	FIELD_INSET,
	GAP,
	halves,
	MARGIN,
	type PhoneMallPage,
	type PhoneMallPaint,
	type PhoneMallPen,
	type PhoneMallView,
	TOUCH
} from "./mall-phone-pen";
import type { MallShown } from "./mall-view";

// The mall's own controls the reflow borrows art from: its ground, its menu
// row and the fitting room's; the bag's lattice and that lattice's outline;
// a goods row's ground and its name bar.
const GROUND_ID = 21, MENU_ID = 8, FITTING_ID = 2;
const LATTICE_ID = 1, LATTICE_OUTLINE_ID = 2;
const CARD_ID = 50, CARD_NAME_ID = 2;

// The window's title, balances and Close.
const GROUND: UiRect = [ 12, 40, 24, 52 ];
const TITLE_Y = 12, TITLE_HEIGHT = 22, TITLE_ROOM = 72;
const BALANCE_Y = 52, BALANCE_HEIGHT = 28, CLOSE_WIDTH = 64;

// The three views' buttons.
const VIEWS_Y = 80;
const VIEWS = [ [ "item-mall-home", "Categories" ], [ "item-mall-view:bag", "Bag" ], [
	"item-mall-view:preview",
	"Preview"
] ] as const;

// A category's button: its least width, its icon and its caption.
const CATEGORY_WIDTH = 174, CATEGORY_COLUMNS = 2;
const CATEGORY_ICON: UiRect = [ 6, 10, 20, 20 ];
const CATEGORY_TEXT: UiRect = [ 40, 12, 48, 20 ];

// The bag's cells and its two page buttons.
const BAG_PITCH = 36, LATTICE_MARGIN = 3, BAG_BUTTON_WIDTH = 90;
const EQUIPMENT_SLOTS = 13;

// The mannequin stands this far inside its ground.
const DOLL_INSET_X = 8, DOLL_INSET_Y = 4;

const SEARCH_TEXT_Y = 8, SEARCH_TEXT_HEIGHT = 16, SEARCH_LENGTH = 32;
const TAB_TEXT: UiRect = [ 4, 6, 8, 18 ];

// A goods card, from its corner: the icon with its mark, the name bar, the
// price, and three buttons a gap apart.
const CARD_INSET = 4, ICON_SIZE = 32, NAME_X = 40, NAME_HEIGHT = 36;
const MARK_BOX: UiRect = [ 24, 2, 12, 12 ], MARK_TEXT: UiRect = [ 24, 3, 12, 10 ];
const PRICE_Y = 40, PRICE_HEIGHT = 24, ACTIONS_Y = 64, ACTIONS = 3;
const CENTRED = { hAlign: 1, vAlign: 1 } as const;

const PAGE_COUNT_Y = 12, PAGE_COUNT_HEIGHT = 20;
const EMPTY_WIDTH = 90;

type ShopPlace = ReturnType<typeof compactMallShopLayout>;

/*
================
moved
================
*/
function moved( [x, y, width, height]: UiRect, left: number, top: number ): UiRect {
	return [ left + x, top + y, width, height ];
}

/*
================
inBasket
================
*/
function inBasket( { categories, category }: MallShown ) {
	return categories[category]?.key === "basket";
}

/*
================
drawPlaced

One authored control's art at a place of the reflow's own, uncaptioned.
================
*/
function drawPlaced( { frame, draw }: PhoneMallPen, node: AuthoredControl, rect: UiRect ) {
	draw.authoredChrome( frame, { node: { ...node, rect, text: "" }, ox: 0, oy: 0 } );
}

/*
================
drawFrame

The window's ground and edge, its title and the player's balances.
================
*/
function drawFrame( pen: PhoneMallPen, { data, game }: PhoneMallPage ) {
	const { w, h, full } = pen.frame, edge = data.root.GDR_ITEM_MALL!, mall = game.itemMall;
	const [x, y, sides, ends] = GROUND, room = w - MARGIN * 2;
	drawPlaced( pen, mallControl( data.windows.ifitemmall!, GROUND_ID ), [ x, y, w - sides, h - ends ] );
	drawPlaced( pen, { ...edge, type: "CIFFrame" }, full );
	pen.text( pen.copy( edge.text ), [ MARGIN, TITLE_Y, room - TITLE_ROOM, TITLE_HEIGHT ] );
	const balances = `Silk ${mall?.silk ?? 0}   Earned ${mall?.earnedSilk ?? 0}   Gift ${mall?.giftSilk ?? 0}` +
		`   Points ${mall?.points ?? 0}${mallHonorBalanceText( mall )}`;
	pen.text( balances, [ MARGIN, BALANCE_Y, Math.max( 1, room - CLOSE_WIDTH ), BALANCE_HEIGHT ] );
}

/*
================
drawViews
================
*/
function drawViews( pen: PhoneMallPen ) {
	const width = (pen.frame.w - MARGIN * 2 - GAP * (VIEWS.length - 1)) / VIEWS.length;
	for ( const [index, [id, caption]] of VIEWS.entries() ) {
		pen.button( id, caption, [ MARGIN + index * (width + GAP), VIEWS_Y, width, TOUCH ] );
	}
}

/*
================
drawCategories

A category the server sells nothing in is greyed; the basket never is.
================
*/
function drawCategories( pen: PhoneMallPen, { data, game, state }: PhoneMallPage ) {
	const { frame, draw, copy } = pen, room = frame.w - MARGIN * 2;
	const template = mallControl( data.windows.ifitemmall!, MENU_ID );
	const columns = Math.max( CATEGORY_COLUMNS, Math.floor( room / CATEGORY_WIDTH ) );
	const width = (room - GAP * (columns - 1)) / columns;
	for ( const [index, { key }] of state.categories.entries() ) {
		const disabled = key !== "basket" && !game.itemMall?.tabs.some( tab => tab.category === key );
		const node = mallMenuControl( template, index, false, disabled, state.categories );
		const x = MARGIN + index % columns * (width + GAP);
		const y = COMPACT_MALL_BROWSE_TOP + Math.floor( index / columns ) * (TOUCH + GAP);
		const r: UiRect = [ x, y, width, TOUCH ], label = copy( node.text );
		draw.image( frame, { r, path: node.texture } );
		const icon = mallCategoryIcon( node, index, disabled, state.categories );
		draw.image( frame, { r: moved( CATEGORY_ICON, x, y ), path: icon.texture } );
		const [left, top, sides, height] = CATEGORY_TEXT;
		pen.text( label, [ x + left, y + top, width - sides, height ] );
		frame.controls.push( { id: node.name, label, kind: "button", rect: r, disabled } );
	}
}

/*
================
drawBag

The bag a page at a time; a slot past the player's bag shows as blocked.
================
*/
function drawBag( pen: PhoneMallPen, { data, game, state, itemSlots }: PhoneMallPage ) {
	const { frame, draw } = pen, { w, h } = frame, art = data.windows.ifitemmallinventory!;
	const bag = compactMallBagLayout( {
		width: w,
		height: h,
		total: game.inventorySlotCount ?? 0,
		equipment: game.equipmentSlotCount ?? EQUIPMENT_SLOTS,
		requestedPage: state.compactBagPage
	} );
	const lattice: UiRect = [ bag.left, bag.top, bag.columns * BAG_PITCH, bag.rows * BAG_PITCH ];
	const [x, y, width, height] = lattice, grown = LATTICE_MARGIN * 2;
	const outline: UiRect = [ x - LATTICE_MARGIN, y - LATTICE_MARGIN, width + grown, height + grown ];
	drawPlaced( pen, mallControl( art, LATTICE_OUTLINE_ID ), outline );
	drawPlaced( pen, mallControl( art, LATTICE_ID ), lattice );
	for ( const { slot, enabled, rect: r } of bag.slots ) {
		const item = enabled ? game.inventory.find( item => item.slot === slot ) : undefined;
		const path = enabled ? item && itemSlots.iconPath( item.icon ) : data.popupArt.blocked;
		if ( path ) draw.image( frame, { r, path } );
		if ( !item ) continue;
		const id = "item-mall-slot:" + slot;
		draw.equipmentOverlay( frame, itemSlots, { item, r } );
		draw.itemEffects( frame, itemSlots, { id, owned: item, r } );
		draw.itemCount( frame, itemSlots, { item, r } );
		frame.controls.push( { id, label: item.name ?? "", kind: "button", rect: r } );
	}
	const top = h - TOUCH - MARGIN, back: UiRect = [ MARGIN, top, BAG_BUTTON_WIDTH, TOUCH ];
	const next: UiRect = [ w - MARGIN - BAG_BUTTON_WIDTH, top, BAG_BUTTON_WIDTH, TOUCH ];
	pen.button( "item-mall-bag-slice:" + (bag.page - 1), "< Bag", back, bag.page <= 0 );
	pen.button( "item-mall-bag-slice:" + (bag.page + 1), "Bag >", next, bag.page + 1 >= bag.pages );
}

/*
================
drawPreview

The fitting room: the mannequin with the worn goods, bought or taken off
together.
================
*/
function drawPreview( pen: PhoneMallPen, { data, game, state, doll, busy }: PhoneMallPage ) {
	const { w, h, full, quads, controls } = pen.frame, bottom = h - TOUCH - MARGIN;
	const top = COMPACT_MALL_BROWSE_TOP, room = w - MARGIN * 2, dollTop = top + DOLL_INSET_Y;
	const ground = mallControl( data.windows.ifitemmall!, FITTING_ID );
	drawPlaced( pen, ground, [ MARGIN, top, room, bottom - top ] );
	const width = room - DOLL_INSET_X * 2;
	const r: UiRect = [ MARGIN + DOLL_INSET_X, dollTop, width, Math.max( 1, bottom - dollTop - GAP ) ];
	if ( game.localGid && width > 0 ) {
		quads.push( doll.quad( r, state.previewGid ?? game.localGid, full ) );
		controls.push( doll.control( r ) );
	}
	const [buy, off] = halves( w, bottom ), locked = !state.worn.length || busy;
	pen.button( "item-mall-root:4", "Buy worn", buy, locked );
	pen.button( "item-mall-root:5", "Take off", off, locked );
}

/*
================
drawSearch

Never locked: its edits are local state, and a locked editor silently eats
its editing keys (#4153).
================
*/
function drawSearch( pen: PhoneMallPen, r: UiRect, value: string ) {
	const [x, y, width] = r;
	pen.draw.rect( pen.frame, { r, color: FIELD_FILL } );
	const prompt: UiRect = [ x + FIELD_INSET, y + SEARCH_TEXT_Y, width - FIELD_INSET * 2, SEARCH_TEXT_HEIGHT ];
	if ( !value ) pen.text( "Search", prompt );
	pen.frame.controls.push( {
		id: "item-mall-search",
		label: "Search",
		kind: "text",
		rect: r,
		value,
		maxLength: SEARCH_LENGTH,
		textInsets: [ FIELD_INSET, 0, 0, 0 ]
	} );
}

/*
================
drawTabs
================
*/
function drawTabs( pen: PhoneMallPen, { data, state }: PhoneMallPage, place: ShopPlace ) {
	const { frame, draw, copy } = pen, template = mallControl( data.windows.ifitemmall!, MENU_ID );
	const captions = state.tabs.map( ( tab, index ) =>
		(state.categoriesLater ? mallTabCaptionLater( tab, index ) : undefined) ?? copy( tab.label )
	);
	const rects = compactMallTabRects( captions.map( c => frame.text.run( c, 0 ).width ), frame.w, place );
	for ( const [index, r] of rects.entries() ) {
		const selected = index === state.tab, node = mallTabControl( template, index, selected );
		const label = captions[index]!, [left, top, sides, height] = TAB_TEXT;
		const box: UiRect = [ r[0] + left, r[1] + top, r[2] - sides, height ];
		draw.image( frame, { r, path: node.texture } );
		frame.quads.push( ...frame.text.quads( label, box, box, frame.white, { overflow: "ellipsis" } ) );
		frame.controls.push( { id: node.name, label, kind: "button", rect: r, selected } );
	}
}

/*
================
drawCardArt

A card's ground, name bar and icon, and its New, Hot or Recommended mark.
================
*/
function drawCardArt( { frame, draw }: PhoneMallPen, page: PhoneMallPage, offer: MallOffer, [x, y, width]: UiRect ) {
	const art = page.data.windows.ifitemmallshopslot!, nameWidth = width - NAME_X - CARD_INSET;
	const icon = page.itemSlots.iconPath( offer.icon );
	const mark = page.state.categoriesLater ? mallBadgeMark( offer.badge ) : undefined;
	draw.image( frame, { r: [ x, y, width, COMPACT_MALL_CARD_HEIGHT ], path: mallControl( art, CARD_ID ).texture } );
	draw.image( frame, {
		r: [ x + NAME_X, y + CARD_INSET, nameWidth, NAME_HEIGHT ],
		path: mallControl( art, CARD_NAME_ID ).texture
	} );
	if ( icon ) draw.image( frame, { r: [ x + CARD_INSET, y + CARD_INSET, ICON_SIZE, ICON_SIZE ], path: icon } );
	if ( !mark ) return;
	draw.rect( frame, { r: moved( MARK_BOX, x, y ), color: mark.color } );
	const letter = frame.text.quads( mark.letter, moved( MARK_TEXT, x, y ), frame.full, frame.white, CENTRED );
	frame.quads.push( ...letter );
}

/*
================
drawCard

One offer of the page, its index there.
================
*/
function drawCard( pen: PhoneMallPen, page: PhoneMallPage, offer: MallOffer, index: number, r: UiRect ) {
	const { copy } = pen, { game, mall, state, busy } = page, [x, y, width] = r;
	const label = mallTitle( copy( offer.name ), offer ), left = x + CARD_INSET;
	drawCardArt( pen, page, offer, r );
	pen.frame.controls.push( {
		id: "item-mall-offer:" + offer.packageId,
		label,
		kind: "button",
		rect: [ left, y + CARD_INSET, ICON_SIZE, ICON_SIZE ]
	} );
	pen.text( label, [ x + NAME_X, y + CARD_INSET, width - NAME_X - CARD_INSET, NAME_HEIGHT ] );
	pen.text( mallCompactPrice( offer, copy ), [ left, y + PRICE_Y, width - CARD_INSET * 2, PRICE_HEIGHT ] );
	const action = (width - CARD_INSET * (ACTIONS + 1)) / ACTIONS;
	const at = ( column: number ): UiRect => [ left + column * (action + CARD_INSET), y + ACTIONS_Y, action, TOUCH ];
	const wearable = !!game.itemMall && mall.wearEnabled( offer, game.itemMall );
	pen.button( "item-mall-buy:" + index, copy( "UIIT_STT_BUY" ), at( 0 ), busy );
	pen.button( "item-mall-wear:" + index, "Wear", at( 1 ), busy || !wearable );
	pen.button( "item-mall-reserve:" + index, inBasket( state ) ? "Remove" : "Basket", at( 2 ), busy );
}

/*
================
drawPager

Between the page buttons stands the page count, or in the basket Buy All and
Empty side by side (the native zzim pair, #3916).
================
*/
function drawPager( pen: PhoneMallPen, { state, busy }: PhoneMallPage ) {
	const { w, h } = pen.frame, y = h - TOUCH - MARGIN, { page, count } = state;
	const pages = Math.ceil( count / state.pageSize );
	pen.button( "item-mall-page:" + (page - 1), "<", [ MARGIN, y, TOUCH, TOUCH ], page <= 0 );
	pen.button( "item-mall-page:" + (page + 1), ">", [ w - MARGIN - TOUCH, y, TOUCH, TOUCH ], page + 1 >= pages );
	const x = MARGIN + TOUCH + GAP, room = w - x * 2;
	if ( !inBasket( state ) ) {
		pen.text( `${page + 1} / ${Math.max( 1, pages )}`, [ x, y + PAGE_COUNT_Y, room, PAGE_COUNT_HEIGHT ] );
		return;
	}
	const locked = !count || busy, all: UiRect = [ x, y, room - EMPTY_WIDTH - GAP, TOUCH ];
	pen.button( "item-mall-buy-all", "Buy basket", all, locked );
	pen.button( "item-mall-basket-empty", "Empty", [ x + room - EMPTY_WIDTH, y, EMPTY_WIDTH, TOUCH ], locked );
}

/*
================
drawShop
================
*/
function drawShop( pen: PhoneMallPen, page: PhoneMallPage, place: ShopPlace ) {
	const { columns, productTop, search } = place, { state } = page;
	if ( search ) drawSearch( pen, search, state.search );
	drawTabs( pen, page, place );
	const width = (pen.frame.w - MARGIN * 2 - GAP * (columns - 1)) / columns;
	for ( const [index, offer] of state.offers.entries() ) {
		const x = MARGIN + index % columns * (width + GAP);
		const y = productTop + Math.floor( index / columns ) * COMPACT_MALL_CARD_PITCH;
		drawCard( pen, page, offer, index, [ x, y, width, COMPACT_MALL_CARD_HEIGHT ] );
	}
	drawPager( pen, page );
}

/*
================
admit

A mall whose pictures still load shows nothing but its Close.
================
*/
function admit( { frame, draw }: PhoneMallPen, { mark, modal }: PhoneMallView ) {
	const { quads, resources, paths, fontPath } = frame, [firstQuad, firstControl, , firstPath] = mark;
	const missing = draw.unloadedImages( resources, paths, firstPath );
	frame.windowMissing.push( ...missing );
	if ( fontPath && resources.has( fontPath ) && !missing.length ) {
		quads.push( ...resolveTextOverlaps( quads.splice( firstQuad ) ) );
		return;
	}
	quads.length = firstQuad;
	if ( modal ) frame.controls = [];
	else frame.controls.length = firstControl;
}

/*
================
drawPhoneMall

The page size follows the screen before the mall says what it shows.
================
*/
export function drawPhoneMall( frame: UiAuthoredFrame, draw: PhoneMallPaint, view: PhoneMallView ) {
	const { data, game, mall, doll, itemSlots } = view, { w, h } = frame, pen = createPhoneMallPen( frame, draw );
	const before = mall.read( game.itemMall ), browsing = before.compactView === "shop";
	const place = compactMallShopLayout( {
		width: w,
		height: h,
		tabs: before.tabs.length,
		searchable: browsing && before.category >= 0 && before.categoriesLater,
		pagerTaken: inBasket( before )
	} );
	mall.setPageSize( place.pageSize );
	const state = mall.read( game.itemMall );
	const busy = !!game.inventoryPending || state.batchPending;
	const page: PhoneMallPage = { data, game, mall, doll, itemSlots, state, busy };
	drawFrame( pen, page );
	if ( !drawPhoneMallDialog( pen, page ) ) {
		drawViews( pen );
		if ( state.compactView === "bag" ) drawBag( pen, page );
		else if ( state.compactView === "preview" ) drawPreview( pen, page );
		else if ( state.category === -1 ) drawCategories( pen, page );
		else drawShop( pen, page, place );
	}
	admit( pen, view );
	pen.button( "item-mall-close", "Close", [ w - MARGIN - CLOSE_WIDTH, MARGIN, CLOSE_WIDTH, TOUCH ] );
}
