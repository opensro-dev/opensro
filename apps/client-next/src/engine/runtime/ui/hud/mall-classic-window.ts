/*
===========================================================================

mall-classic-window.ts - the original Item Mall window

Native CIFItemMall (ifitemmall), the desktop mall of a build without the
later client's import: the window with its menu, the player's balances and
mannequin (ifitemmallmyinfo) and the bag (ifitemmalltrunk). The shop page is
mall-classic-shop.ts's.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { inventorySlots } from "@/engine/foundation/ui/inventory-layout";
import { mallCategoryIcon, mallControl, mallMenuControl } from "@/engine/foundation/ui/item-mall-layout";
import { EARNED_SILK_CAPTION, silkWalletHelp } from "@/engine/foundation/ui/mall-wallet";
import type { FittedLabelPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { ItemCellPaint, ItemMarkPaint } from "./hud-view";
import { drawClassicShop } from "./mall-classic-shop";
import { createMallPen, type MallPen } from "./mall-pen";
import type { RenewalMallPaint } from "./mall-renewal-window";
import { drawMallSilkPage, type MallSilkPageView } from "./mall-silk-page";
import type { MallShown, MallView } from "./mall-view";

// The window's controls: its named buttons, the menu row, the mannequin's
// ground, and where the shop, the balances and the bag stand.
const HOME_ID = 3, BUY_WORN_ID = 4, TAKE_OFF_ID = 5, BUYING_LIST_ID = 6, OBTAINED_LIST_ID = 7, MENU_ID = 8;
const DOLL_ID = 9, SHOP_PLACE_ID = 50, INFO_PLACE_ID = 90, TRUNK_PLACE_ID = 102;
// Control ids are unique: the frame's X already owns "item-mall-close".
const BUTTONS: Readonly<Record<number, string>> = {
	[MENU_ID]: "item-mall-close-button",
	[HOME_ID]: "item-mall-home",
	[BUYING_LIST_ID]: "item-mall-silk-open",
	[OBTAINED_LIST_ID]: "item-mall-silk-receive"
};

// The balances' controls. CIFItemMallMyInfo_OnCreate (6BDA60) always hides
// the money sign (5); on an English client (GameConfig +0x138 language 4, the
// type.txt Language this port ships) it also hides the Point row (17 box, 18
// value, 19 "P", 22 caption). Port-only (#4133): the earned Silk row takes
// the Point row's place, so its box (17) draws natively and only the "P" unit
// (19) and caption (22) are redrawn. The Bonus Silk caption (21) is redrawn
// too: its authored 56-pixel rect wraps "Bonus Silk" onto two lines.
const MONEY_SIGN_ID = 5, NAME_ID = 10, LEVEL_ID = 11, SILK_ID = 12, GIFT_ID = 14;
const POINT_VALUE_ID = 18, POINT_UNIT_ID = 19, GIFT_CAPTION_ID = 21, POINT_CAPTION_ID = 22;
const INFO_DRAWN_HERE = [
	MONEY_SIGN_ID,
	NAME_ID,
	LEVEL_ID,
	SILK_ID,
	GIFT_ID,
	POINT_VALUE_ID,
	POINT_UNIT_ID,
	GIFT_CAPTION_ID,
	POINT_CAPTION_ID
];
const FACE_ID = 4, FUNDING_IDS = [ 7, 9 ];
// The rows as [caption, black box, unit] ids; earned silk rides the Point
// row's place. Captions and hover help are foundation/ui/mall-wallet.ts's.
const SILK_ROW = [ 20, 6, 13 ] as const,
	BONUS_SILK_ROW = [ 21, 16, 15 ] as const,
	EARNED_SILK_ROW = [ 22, 17, 19 ] as const;
// The face is drawn through the player window's round mask.
const FACE_CLIP = nativeImage( "Media/interface/playerminiinfo/pmi_face.ddj" );
const WHOLE: UiRect = [ 0, 0, 1, 1 ];
// 6BB5BA applies the native viewport insets before its 30-degree camera.
const DOLL_INSET: UiRect = [ 2, 15, 2, 37 ];

// 6CD535 creates 32x32 cells at (17,19), using the inventory's ordinary
// 32-slot pages and 36-pixel pitch.
const CELLS_X = -1, CELLS_Y = 6, BAG_PAGE = 32, EQUIPMENT_SLOTS = 13;
// The bag's controls: the page selector and the first of three page bars;
// the bar's own ground, bag icon and count.
const SELECTOR_ID = 12, FIRST_BAR_ID = 51, BARS = 3;
const BAR_ID = 1, BAR_ICON_ID = 2, BAR_COUNT_ID = 3;
const BAR_ICON = "Media/interface/mall/mall_inven_icon.ddj";
// The count's room: past the bag icon, short of the bar art's bevel.
const COUNT_GAP = 2, BAR_BEVEL = 3;
const PAGE_ID = 0, PAGE_STEPS = [ [ 1, -1 ], [ 2, 1 ] ] as const;

/*
================
ClassicMallPaint
================
*/
export type ClassicMallPaint = RenewalMallPaint & ItemMarkPaint & Pick<ItemCellPaint, "itemCount"> & FittedLabelPaint;

/*
================
ClassicMallView
================
*/
export interface ClassicMallView extends MallView {
	readonly state: MallShown & {
		readonly bagPage: number;
		readonly silk: Pick<MallSilkPageView, "period" | "list" | "comboOpen"> & { readonly open: boolean; };
	};
	readonly character: string | undefined;
}

/*
================
place

Where a part of the window stands: the corner of the control that holds it.
================
*/
function place( { x, y }: MallPen, root: AuthoredLayout, id: number ): readonly [number, number] {
	const [left, top] = mallControl( root, id ).rect;
	return [ x + left, y + top ];
}

/*
================
drawButtons

6BC17E..6BC197 explicitly disable Buying List and Obtained List through
CIFButton_SetEnabled(false) in the v1.150 retail client. Both lists are the
later client's live pages (#3916), so here they open, neither behind an
option (#2269's gate is retired with it).
================
*/
function drawButtons( pen: MallPen, root: AuthoredLayout, wornLocked: boolean ) {
	for ( const node of Object.values( root ) ) {
		if ( node.type !== "CIFButton" ) continue;
		const { id } = node, named = BUTTONS[id], worn = id === BUY_WORN_ID || id === TAKE_OFF_ID;
		pen.button( node, named ?? "item-mall-root:" + id, pen.copy( node.text ), worn ? wornLocked : !named );
	}
}

/*
================
drawMenu

A category the server sells nothing in is greyed; the basket never is.
================
*/
function drawMenu( pen: MallPen, root: AuthoredLayout, { game, state }: ClassicMallView ) {
	const template = mallControl( root, MENU_ID );
	for ( const [index, { key }] of state.categories.entries() ) {
		const disabled = key !== "basket" && !game.itemMall?.tabs.some( row => row.category === key );
		const node = mallMenuControl( template, index, state.category === index, disabled, state.categories );
		pen.button( node, node.name, pen.copy( node.text ), disabled );
		pen.image( mallCategoryIcon( node, index, disabled, state.categories ) );
	}
}

/*
================
drawFigure

The player's face beside the balances, and the mannequin.
================
*/
function drawFigure( pen: MallPen, info: AuthoredLayout, ground: UiRect, { game, state, doll }: ClassicMallView ) {
	const { quads, controls, paths, full, white } = pen.frame;
	if ( !game.localGid ) return;
	const rect = authoredRect( mallControl( info, FACE_ID ), pen.x, pen.y );
	const [x, y, width, height] = ground, [left, top, sides, ends] = DOLL_INSET;
	const figure: UiRect = [ x + left, y + top, width - sides, height - ends ];
	const face: UiQuad = {
		portraitGid: game.localGid,
		texture: "__portrait",
		rect,
		uv: WHOLE,
		color: white,
		clip: full,
		mask: { texture: FACE_CLIP, rect }
	};
	paths.push( FACE_CLIP );
	quads.push( face, doll.quad( figure, state.previewGid ?? game.localGid, full ) );
	controls.push( doll.control( figure ) );
}

/*
================
drawRowHelp

Port-only, not native: hovering a wallet row, caption to unit, says what that
balance is, so a player can tell the three Silk kinds apart.
================
*/
function drawRowHelp(
	{ frame, x, y }: MallPen,
	info: AuthoredLayout,
	id: string,
	row: readonly [number, number, number],
	help: string
) {
	const [caption, box, unit] = row.map( id => authoredRect( mallControl( info, id ), x, y ) ) as [
		UiRect,
		UiRect,
		UiRect
	];
	const left = caption[0], right = Math.max( box[0] + box[2], unit[0] + unit[2] );
	frame.controls.push( {
		id,
		kind: "region",
		label: help,
		helpText: help,
		rect: [ left, box[1], right - left, box[3] ]
	} );
}

/*
================
drawEarnedSilk

Port-only, not native (#4133): the earned Silk balance in the Point row's
place, which the English client never draws (6BDA60 above). It reads exactly
like the Silk and Bonus Silk rows above it: a right-aligned caption, the
black box, the value and the "Silk" unit. No native string names earned silk,
so the caption and the hover help are the port's own.
================
*/
function drawEarnedSilk( pen: MallPen, info: AuthoredLayout, { game }: ClassicMallView ) {
	const caption = mallControl( info, POINT_CAPTION_ID ), gift = mallControl( info, GIFT_CAPTION_ID );
	// One line, right edge kept: the Point caption's width.
	const line: UiRect = [ caption.rect[0], gift.rect[1], caption.rect[2], gift.rect[3] ];
	pen.text( { ...gift, rect: line }, pen.copy( gift.text ) );
	if ( !game.itemMall ) return;
	const { earnedSilk, earnedTradable } = game.itemMall;
	pen.text( caption, EARNED_SILK_CAPTION );
	pen.text( mallControl( info, POINT_VALUE_ID ), String( earnedSilk ) );
	pen.text( mallControl( info, POINT_UNIT_ID ), pen.copy( "UIIT_STT_ROLL_OF_CLOTH" ) );
	drawRowHelp( pen, info, "item-mall-silk", SILK_ROW, silkWalletHelp( "silk", earnedTradable ) );
	drawRowHelp( pen, info, "item-mall-bonus-silk", BONUS_SILK_ROW, silkWalletHelp( "bonus", earnedTradable ) );
	drawRowHelp( pen, info, "item-mall-earned-silk", EARNED_SILK_ROW, silkWalletHelp( "earned", earnedTradable ) );
}

/*
================
drawInfo

6BDA60 disables Buy silk (7) and Coupon (9) only when their link strings are
shorter than 5; v1.150's open retail web pages. Deliberate deviation,
port-only, not native: there is no shop to link to, so both stay disabled.
================
*/
function drawInfo( pen: MallPen, ground: UiRect, view: ClassicMallView ) {
	const { data, game, character } = view, info = data.windows.ifitemmallmyinfo!;
	pen.page( info, INFO_DRAWN_HERE );
	for ( const id of FUNDING_IDS ) {
		const node = mallControl( info, id );
		pen.button( node, "item-mall-funding:" + id, pen.copy( node.text ), true );
	}
	drawFigure( pen, info, ground, view );
	const values = [
		[ NAME_ID, character ],
		[ LEVEL_ID, game.progression?.level ],
		[ SILK_ID, game.itemMall?.silk ],
		[ GIFT_ID, game.itemMall?.giftSilk ]
	] as const;
	for ( const [id, value] of values ) pen.text( mallControl( info, id ), String( value ?? "" ) );
	drawEarnedSilk( pen, info, view );
}

/*
================
drawSlots

The bag's page shown; a slot past the player's bag shows as blocked.
================
*/
function drawSlots(
	{ frame }: MallPen,
	draw: ClassicMallPaint,
	{ data, game, itemSlots }: ClassicMallView,
	slots: ReturnType<typeof inventorySlots>["slots"]
) {
	for ( const { slot, enabled, rect: r } of slots ) {
		const item = enabled ? game.inventory.find( row => row.slot === slot ) : undefined;
		const path = enabled ? item && itemSlots.iconPath( item.icon ) : data.popupArt.blocked;
		if ( path ) draw.image( frame, { r, path } );
		if ( !item ) continue;
		const id = "item-mall-slot:" + slot;
		draw.equipmentOverlay( frame, itemSlots, { item, r } );
		draw.itemEffects( frame, itemSlots, { id, owned: item, r } );
		draw.itemCount( frame, itemSlots, { item, r } );
		frame.controls.push( { id, label: item.name ?? "", rect: r, kind: "button" } );
	}
}

/*
================
drawBar

How many slots one bag page has. GDR_ITEM_MALL_TRUNK_EXP_NUM right-aligns
"32 spaces" (58 pixels) in 31, over the bag icon on its left. Port-only, not
native (former Experimental "Fit window labels"): the count is laid between
the icon and the bar art's bevel, on the icon's height ("32" over "spaces" in
the narrow face).
================
*/
function drawBar( pen: MallPen, draw: ClassicMallPaint, bar: AuthoredLayout, count: number ) {
	const { frame, x, y } = pen, icon = mallControl( bar, BAR_ICON_ID ), node = mallControl( bar, BAR_COUNT_ID );
	const ground = mallControl( bar, BAR_ID ).rect, [left, top, width, height] = icon.rect;
	pen.page( bar );
	pen.image( icon, nativeImageState( BAR_ICON, count > 0 ? "" : "_disable" ) );
	const value = count > 0 ?
		pen.copy( "UIIT_STT_SILKMALL_REMAIN_INVENTORY" ).replace( "%d", String( count ) ) :
		pen.copy( "UIIT_STT_NONE" );
	const from = x + left + width + COUNT_GAP, to = x + ground[0] + ground[2] - BAR_BEVEL;
	const room: UiRect = [ from, y + top, to - from, height ];
	if ( !draw.fittedLabel( frame, { node, room, values: [ value ] } ) ) pen.text( node, value );
}

/*
================
drawBag

The bag with its three page bars and the page selector.
================
*/
function drawBag( pen: MallPen, draw: ClassicMallPaint, view: ClassicMallView ) {
	const { data, game, state } = view, { frame, x, y } = pen, inventory = data.windows.ifitemmallinventory!;
	const total = game.inventorySlotCount ?? 0, equipment = game.equipmentSlotCount ?? EQUIPMENT_SLOTS;
	const bar = data.windows.ifitemmalltrunkexpbar!, spin = data.windows.ifspincontrol!;
	pen.page( data.windows.ifitemmalltrunk! );
	pen.page( inventory );
	const { slots, page, pages } = inventorySlots( x + CELLS_X, y + CELLS_Y, total, equipment, state.bagPage );
	drawSlots( pen, draw, view, slots );
	for ( let index = 0; index < BARS; index++ ) {
		const count = Math.max( 0, Math.min( BAG_PAGE, total - equipment - BAG_PAGE * index ) );
		drawBar( createMallPen( frame, draw, ...place( pen, inventory, FIRST_BAR_ID + index ) ), draw, bar, count );
	}
	const selector = createMallPen( frame, draw, ...place( pen, inventory, SELECTOR_ID ) );
	selector.text( mallControl( spin, PAGE_ID ), String( page + 1 ) );
	for ( const [id, delta] of PAGE_STEPS ) {
		const next = page + delta;
		selector.step( mallControl( spin, id ), "item-mall-bag-page:" + next, next < 0 || next >= pages );
	}
}

/*
================
drawClassicMall
================
*/
export function drawClassicMall( frame: UiAuthoredFrame, draw: ClassicMallPaint, view: ClassicMallView ) {
	const { data, game, state } = view, root = data.windows.ifitemmall!, node = data.root.GDR_ITEM_MALL!;
	const x = Math.floor( (frame.w - node.rect[2]) / 2 ), y = Math.floor( (frame.h - node.rect[3]) / 2 );
	const pen = createMallPen( frame, draw, x, y ), inventoryPending = !!game.inventoryPending;
	draw.nativeFrame( frame, { node, px: x, py: y, caption: pen.copy( node.text ), closeId: "item-mall-close" } );
	pen.page( root );
	drawButtons( pen, root, state.worn.length === 0 || state.batchPending || inventoryPending );
	drawMenu( pen, root, view );
	const ground = authoredRect( mallControl( root, DOLL_ID ), x, y );
	drawInfo( createMallPen( frame, draw, ...place( pen, root, INFO_PLACE_ID ) ), ground, view );
	drawBag( createMallPen( frame, draw, ...place( pen, root, TRUNK_PLACE_ID ) ), draw, view );
	const corner = place( pen, root, SHOP_PLACE_ID ), [sx, sy] = corner;
	if ( !state.silk.open ) {
		drawClassicShop( frame, draw, view, corner );
		return;
	}
	const shop = data.windows.ifitemmallshop!, history = game.itemMallSilkHistory;
	drawMallSilkPage( frame, draw, { ...state.silk, shop, sx, sy, history, inventoryPending } );
}
