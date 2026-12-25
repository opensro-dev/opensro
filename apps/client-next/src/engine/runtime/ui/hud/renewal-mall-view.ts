/*
===========================================================================

renewal-mall-view.ts - the renewal Item Mall window as draw operations

Not in v1.150: the later client's mall. It is the desktop Item Mall
whenever the later import is published (owner 2026-11-20, agreed with
rptlee: the default, not an Experimental row); a build without the
import keeps the classic window. The window is the later client's
CIFNewItemMall, built from its published
layouts (foundation/ui/renewal-mall.ts). This module turns the mall's
browsing state into a flat list of draw operations; the renderer
(ui.ts) paints them with its ordinary primitives and owns nothing else
of the window. The purchase, points and question dialogs stay the
shared ones the classic window opens.

Every action id is one the classic window already dispatches
(item-mall-tab, item-mall-buy, item-mall-wear,
item-mall-reserve, item-mall-root:4/5, item-mall-buy-all, item-mall-page,
item-mall-home, item-mall-search, item-mall-close, item-mall-silk-open,
item-mall-silk-receive), plus the card popup's
item-mall-popup:<index> and item-mall-popup-close, the rail's
item-mall-rail:<category> (it opens and closes a category), the gender
filter's item-mall-gender:<sex> (issue #4480), and the basket page's
item-mall-basket-empty (issue #3916).

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import type { MallGender, MallOffer, MallTab } from "@/engine/contracts/item-mall";
import { mallTitle } from "@/engine/foundation/ui/commerce-tooltip";
import { BONUS_SILK_CAPTION_KEY } from "@/engine/foundation/ui/mall-wallet";
import {
	imageUrlStem,
	nativeImage,
	nativeImageFile,
	nativeImageState
} from "@/engine/foundation/assets/native-image-path";
import { type MallCategoryList, mallTabCaptionLater } from "@/engine/foundation/ui/item-mall-layout";
import {
	RENEWAL_ART,
	RENEWAL_GOODS_PER_PAGE,
	RENEWAL_MALL_TITLE_HEIGHT,
	RENEWAL_MALL_WIDTH,
	RENEWAL_WINDOW_FRAME,
	renewalBadgeArt,
	renewalBasketEmptyRect,
	renewalGenderRects,
	renewalGoodsRect,
	renewalMallControl,
	renewalPagerRects,
	renewalPopupButtonRect,
	renewalPopupRect,
	renewalRailIcon,
	renewalRailRows,
	renewalRailSubTitleFit,
	type RenewalMallControl,
	type RenewalMallData
} from "@/engine/foundation/ui/renewal-mall";
import {
	RENEWAL_GOLD as GOLD,
	RENEWAL_MUTED as MUTED,
	RENEWAL_WHITE as WHITE,
	RENEWAL_YELLOW as YELLOW,
	renewalAuthoredOp,
	renewalButtonOp,
	type RenewalMallColor as Color,
	type RenewalMallOp,
	renewalTextOp
} from "@/engine/foundation/ui/renewal-mall-ops";
import {
	renewalMallHeight,
	renewalWalletGrowth,
	renewalWalletRows,
	type RenewalWalletBalance,
	WALLET_BACKGROUND
} from "@/engine/foundation/ui/renewal-mall-wallet";
import { MALL_GOLD_KEY, MALL_HONOR_UNIT_KEY, mallGoldText, mallHonorOffer } from "@/engine/foundation/ui/mall-honor";
import { renewalWalletOps } from "./renewal-mall-wallet-view";
import { renewalMallTitle } from "./renewal-mall-title";

// The frame op carries a published part prefix (the authored controls'
// domain), so the outer frame's prefix is cut from its first part's
// owner URL (the same derivation as ui.ts's MESSAGE_FRAME_TEXTURE).
const RENEWAL_WINDOW_FRAME_URL = imageUrlStem( nativeImage( RENEWAL_WINDOW_FRAME + "left_up.ddj" ) ).slice(
	0,
	-"left_up".length
);

/*
================
RenewalMallBrowse

The parts of the mall owner's read() this window draws.
================
*/
export interface RenewalMallBrowse {
	readonly categories: MallCategoryList;
	readonly category: number;
	readonly tab: number;
	// Whether the rail shows the selected category open (its tabs
	// listed under it).
	readonly railOpen: boolean;
	readonly tabs: readonly MallTab[];
	readonly page: number;
	readonly pageSize: number;
	readonly count: number;
	// The gender filter (issue #4480): the chosen sex, and whether the
	// list behind the page holds a gendered package at all (the
	// filter's segments draw only then).
	readonly gender: "all" | MallGender;
	readonly gendered: boolean;
	readonly offers: readonly MallOffer[];
	readonly search: string;
	readonly searchDraft: string;
	readonly popup: number;
	readonly worn: readonly MallOffer[];
	readonly batchPending: boolean;
	// grid[cell] is the page offer drawn in that cell, or -1 for an empty
	// cell (renewalGoodsCells); null draws the offers in reading order.
	readonly grid: readonly number[] | null;
}

/*
================
RenewalMallInput

Everything the window reads, in one struct: the published layouts, the
browsing state, the balances and character, the screen origin, the
client's text table (the later client's strings fill the keys it
lacks), whether an inventory change is in flight, and which offers on
the page can be tried on (parallel to browse.offers).
================
*/
export interface RenewalMallInput {
	readonly data: RenewalMallData;
	readonly browse: RenewalMallBrowse;
	readonly balance: RenewalWalletBalance;
	readonly character: { readonly name: string; readonly level: number | undefined; };
	readonly origin: readonly [number, number];
	readonly strings: Readonly<Record<string, string>>;
	readonly busy: boolean;
	readonly wearable: readonly boolean[];
	// Whether the search field has the keyboard focus: its prompt gives
	// way to the caret.
	readonly searchFocused: boolean;
	// A caption's drawn width in the window's font, bold or not: a rail
	// sub's title is fitted into its slot by it (renewalRailSubTitleFit).
	readonly textWidth: ( value: string, bold: boolean ) => number;
	// The Experimental row mallGoodsTitle: a title band over the goods
	// (renewal-mall-title.ts). Absent is the native window.
	readonly goodsTitle?: boolean;
}

// The window title the outer frame carries: the classic window's own
// (ginterface GDR_ITEM_MALL's Text, "Item Mall").
const TITLE_KEY = "UIIT_STT_SILKMALL";
// The basket page's Empty caption: the later client's button is
// UIIT_CTL_SILKMALL_DELETE_BASKET_ALL, whose text the shipped table
// does not carry, so the port captions it as the native button reads.
const EMPTY_BASKET_CAPTION = "Empty";
const SEARCH_MAX = 32;
const EARNED_SILK: Color = [ 0.45, 0.95, 0.85, 1 ];

/*
================
renewalMallView

The whole window, back to front: chrome, the rail, the search row, the
sub tabs, the goods grid and its pager, the character panel, my info,
then the open card popup on top.
================
*/
export function renewalMallView( input: RenewalMallInput ): RenewalMallOp[] {
	const ops: RenewalMallOp[] = [];
	const [ox, oy] = input.origin;
	const { browse, data } = input;
	const copy = ( key: string ) => input.strings[key] || data.strings[key] || "";
	const at = ( r: UiRect ): UiRect => [ ox + r[0], oy + r[1], r[2], r[3] ];
	const control = ( name: string ) => renewalMallControl( data.window, name );
	// The window grows under the wallet's extra rows (renewal-mall-wallet.ts):
	// every authored control that reaches the wallet box's bottom - the
	// frames and backgrounds around it - stretches as far.
	const growth = renewalWalletGrowth( renewalWalletRows( input.balance ) );
	const infoOrigin = renewalMallControl( data.windowInfo, "GDR_ITEM_MALL_MYINFO" ).rect;
	const walletBox = renewalMallControl( data.myInfo, WALLET_BACKGROUND ).rect;
	const walletBottom = infoOrigin[1] + walletBox[1] + walletBox[3];
	const grown = ( c: RenewalMallControl ): RenewalMallControl =>
		c.rect[1] + c.rect[3] < walletBottom ?
			c :
			{ ...c, rect: [ c.rect[0], c.rect[1], c.rect[2], c.rect[3] + growth ] };

	/*
	================
	authored

	One authored picture control at its own rect: a frame ring, a tiled
	background (the com_bg_tile_* fills) or a plain picture.
	================
	*/
	function authored( c: RenewalMallControl, dx = ox, dy = oy ) {
		const op = renewalAuthoredOp( c, dx, dy );
		if ( op ) ops.push( op );
	}

	/*
	================
	label
	================
	*/
	function label( value: string, rect: UiRect, color: Color = WHITE, hAlign = 0, vAlign = 1, wrap = false ) {
		if ( value ) ops.push( { kind: "text", value, rect, color, hAlign, vAlign, wrap } );
	}

	/*
	================
	button

	An authored button: its picture, caption key and font colour.
	================
	*/
	function button( c: RenewalMallControl, id: string, disabled: boolean ) {
		ops.push( renewalButtonOp( c, id, c.text ? copy( c.text ) : "", disabled, input.origin ) );
	}

	/*
	================
	railMain

	A category's main slot: mall_item_tab, mall_item_tab_on while it is
	the open one (v1.696 00B06220), its 20x20 icon at (7,6) and its 77-wide
	title at 32, centred (ifnewitemmallshopmainslot.txt hAlign 1) and white
	open or not, as the owner's capture of that window shows.
	================
	*/
	function railMain( index: number, rect: UiRect, on: boolean ) {
		const category = browse.categories[index]!;
		ops.push( {
			kind: "button",
			id: "item-mall-rail:" + index,
			label: "",
			rect,
			texture: nativeImageState( RENEWAL_ART + "mall_item_tab.ddj", on ? "_on" : "_off" ),
			disabled: false,
			selected: on
		} );
		ops.push( {
			kind: "image",
			path: renewalRailIcon( category.icon ),
			rect: [ rect[0] + 7, rect[1] + 6, 20, 20 ]
		} );
		label(
			copy( "UIIT_STT_SILKMALL_" + category.text ),
			[ rect[0] + 32, rect[1] + 8, 77, 16 ],
			WHITE,
			1
		);
	}

	/*
	================
	railSub

	A sub-category of the open category: a bare hit area, its title
	left-aligned in renewalRailSubTitle's box, moved left as far as a long
	title needs to stay inside the slot (renewalRailSubTitleFit), bold
	yellow while selected (the v1.696 window draws no picture behind it).
	================
	*/
	function railSub( index: number, rect: UiRect, on: boolean ) {
		const caption = mallTabCaptionLater( browse.tabs[index]!, index ) ??
			copy( browse.tabs[index]!.label );
		ops.push( {
			kind: "button",
			id: "item-mall-tab:" + index,
			label: caption,
			rect,
			texture: "",
			disabled: false,
			selected: on
		} );
		// A button op is pixels and a hit area; its caption is drawn here.
		ops.push( {
			kind: "text",
			value: caption,
			rect: renewalRailSubTitleFit( rect, input.textWidth( caption, on ) ),
			color: on ? YELLOW : WHITE,
			hAlign: 0,
			vAlign: 1,
			wrap: false,
			bold: on
		} );
	}

	// Chrome: the outer frame and the authored backgrounds, as the
	// layout file orders them back to front (it lists the front first).
	ops.push( {
		kind: "frame",
		prefix: RENEWAL_WINDOW_FRAME_URL,
		rect: [ ox, oy, RENEWAL_MALL_WIDTH, renewalMallHeight( input.balance ) ]
	} );
	label(
		copy( TITLE_KEY ),
		[ ox, oy + 8, RENEWAL_MALL_WIDTH, RENEWAL_MALL_TITLE_HEIGHT - 16 ],
		GOLD,
		1
	);
	for (
		const name of [
			"GDR_RENEWAL_ITEM_MALL_SUB_FRAME",
			"GDR_RENEWAL_ITEM_MALL_SUB_BG",
			"GDR_RENEWAL_ITEM_MALL_BG",
			"GDR_RENEWAL_ITEM_MALL_MID_BG",
			"GDR_RENEWAL_ITEM_MALL_LEFT_FRAME",
			"GDR_RENEWAL_ITEM_MALL_LEFT_BG",
			"GDR_RENEWAL_ITEM_MALL_RIGHT_BG",
			"GDR_RENEWAL_ITEM_MALL_RIGHT_BG_WND",
			"GDR_RENEWAL_ITEM_MALL_SEARCH_BG"
		]
	) {
		authored( grown( control( name ) ) );
	}

	// The main page button and the category rail under it: every
	// category's main slot, the open one's sub-categories listed under
	// it (v1.696 00B0AC30, 00B769B0).
	button( control( "GDR_RENEWAL_ITEM_MALL_MAIN_BTN" ), "item-mall-home", false );
	const open = browse.railOpen && browse.search === "" ? browse.category : -1;
	for ( const row of renewalRailRows( browse.categories.length, open, open >= 0 ? browse.tabs.length : 0 ) ) {
		const rect = at( row.rect );
		if ( row.sub < 0 ) railMain( row.category, rect, row.category === open );
		else railSub( row.sub, rect, row.sub === browse.tab );
	}

	// The search row: the edit holds a draft over its background; the
	// Search button (or Enter) applies it (item-mall-search-find).
	const search = control( "GDR_RENEWAL_ITEM_MALL_SEARCH" );
	// The edit is a hit area over drawn pixels: the typed text, or the
	// authored prompt while it is empty and unfocused.
	const searchText = at( [ search.rect[0] + 8, search.rect[1] + 2, search.rect[2] - 16, search.rect[3] - 4 ] );
	ops.push( {
		kind: "edit",
		id: "item-mall-search",
		label: copy( search.text ),
		rect: at( [ search.rect[0] + 6, search.rect[1] + 2, search.rect[2] - 12, search.rect[3] - 4 ] ),
		value: browse.searchDraft,
		maxLength: SEARCH_MAX,
		textRect: searchText
	} );
	if ( browse.searchDraft !== "" ) label( browse.searchDraft, searchText, WHITE );
	else if ( !input.searchFocused ) label( copy( search.text ), searchText, MUTED );
	const find = control( "GDR_RENEWAL_ITEM_MALL_SEARCH_BTN" );
	button( find, "item-mall-search-find", input.busy );
	label( copy( find.text ), at( find.rect ), WHITE, 1 );

	// The page's title band over the goods (port-only, the row): the
	// search's words, else the open category and its selected sub.
	const category = browse.categories[browse.category], sub = browse.tabs[browse.tab];
	const page = sub ? mallTabCaptionLater( sub, browse.tab ) ?? copy( sub.label ) : "";
	const title = browse.search !== "" ?
		{ section: copy( find.text ), page: browse.search } :
		category && { section: copy( "UIIT_STT_SILKMALL_" + category.text ), page };
	if ( input.goodsTitle && title ) {
		ops.push(
			...renewalMallTitle( { ...title, origin: [ ox, oy ], count: browse.count, textWidth: input.textWidth } )
		);
	}

	// The goods grid.
	const slot = data.itemSlot;
	const slotName = renewalMallControl( slot, "GDR_RENEWAL_ITEM_MALL_ITEM_NAME" );
	const slotSilk = renewalMallControl( slot, "GDR_RENEWAL_ITEM_MALL_ITEM_SILK" );
	const slotSilkMark = renewalMallControl( slot, "GDR_RENEWAL_ITEM_MALL_ITEM_SILK_STR" );
	const slotIcon = renewalMallControl( slot, "GDR_RENEWAL_SHOP_SLOT_ICON" );
	const slotCount = renewalMallControl( slot, "GDR_RENEWAL_ITEM_MALL_ITEM_COUT" );
	const grid = renewalPageGrid( browse );
	for ( let cell = 0; cell < grid.length; cell++ ) {
		const index = grid[cell]!;
		if ( index < 0 ) continue;
		const offer = browse.offers[index]!;
		const card = at( renewalGoodsRect( cell ) );
		const open = index === browse.popup;
		ops.push( {
			kind: "button",
			id: "item-mall-popup:" + index,
			label: "",
			rect: card,
			texture: nativeImageState( RENEWAL_ART + "mall_item_wnd.ddj", open ? "_focus" : "" ),
			disabled: input.busy || browse.batchPending,
			selected: open
		} );
		const iconRect: UiRect = [
			card[0] + slotIcon.rect[0] + 6,
			card[1] + slotIcon.rect[1] + 6,
			32,
			32
		];
		ops.push( { kind: "icon", icon: offer.icon, rect: iconRect } );
		const badge = renewalBadgeArt( offer.badge );
		if ( badge ) ops.push( { kind: "image", path: badge, rect: [ card[0] + 8, card[1] + 8, 12, 12 ] } );
		// Regular Silk spends the earned wallet first. Only the account
		// limit requires earned funds exclusively. Keep the gift row free.
		const earned = offer.silk > 0 && !mallHonorOffer( offer );
		label(
			mallTitle( copy( offer.name ), offer ),
			[ card[0] + slotName.rect[0], card[1] + slotName.rect[1], slotName.rect[2], slotName.rect[3] ],
			earned ? EARNED_SILK : slotName.fontColor,
			0,
			0,
			true
		);
		if ( mallHonorOffer( offer ) ) {
			const inCard = (
				c: RenewalMallControl
			): UiRect => [ card[0] + c.rect[0], card[1] + c.rect[1], c.rect[2], c.rect[3] ];
			// The gold reaches left to the name's edge: the count line's own
			// 83 px cut "42,000,000 Gold" (owner 2026-12-12).
			const count = inCard( slotCount ), left = card[0] + slotName.rect[0];
			const gold: UiRect = [ left, count[1], count[0] + count[2] - left, count[3] ];
			const rects = { value: inCard( slotSilk ), mark: inCard( slotSilkMark ), count: gold };
			ops.push( ...renewalHonorPrice( offer, rects, copy( MALL_HONOR_UNIT_KEY ), copy( MALL_GOLD_KEY ) ) );
			continue;
		}
		// A good for Bonus Silk alone prints that price, not a zero.
		const bonusOnly = offer.silk === 0 && offer.giftSilk > 0;
		label(
			String( bonusOnly ? offer.giftSilk : offer.silk ),
			[ card[0] + slotSilk.rect[0], card[1] + slotSilk.rect[1], slotSilk.rect[2], slotSilk.rect[3] ],
			earned ? EARNED_SILK : GOLD,
			2
		);
		authored( slotSilkMark, card[0], card[1] );
		if ( earned && !offer.giftSilk ) {
			const left = card[0] + slotName.rect[0];
			label(
				offer.starterSilk ? (offer.availableAt ? "Silk (limit)" : "Starter Silk OK") : !offer.earnedDays ?
					"Earned Silk or Silk" :
					offer.availableAt ?
					"Earned Silk (limit)" :
					`Earned Silk / ${offer.earnedDays}d`,
				[
					left,
					card[1] + slotCount.rect[1],
					card[0] + slotCount.rect[0] + slotCount.rect[2] - left,
					slotCount.rect[3]
				],
				offer.availableAt ? MUTED : EARNED_SILK,
				2
			);
		}
		if ( offer.giftSilk > 0 ) {
			label(
				bonusOnly ?
					copy( BONUS_SILK_CAPTION_KEY ) || "Bonus Silk" :
					offer.giftSilk + " " + copy( "UIIT_STT_SILKMALL_ITEM_GIFTSILK" ),
				[ card[0] + slotCount.rect[0], card[1] + slotCount.rect[1], slotCount.rect[2], slotCount.rect[3] ],
				MUTED,
				2
			);
		}
	}
	// An empty page draws an empty grid: no client table carries a
	// "no goods" text for the mall, and the port invents none.

	// The pager: the arrows step one page; the label is "page / pages".
	const pages = Math.max( 1, Math.ceil( browse.count / browse.pageSize ) );
	if ( pages > 1 ) {
		const pager = renewalPagerRects();
		ops.push( {
			kind: "button",
			id: "item-mall-page:" + Math.max( 0, browse.page - 1 ),
			label: "",
			rect: at( pager.prev ),
			texture: nativeImage( RENEWAL_ART + "mall_page_prev.ddj" ),
			disabled: browse.page === 0,
			selected: false
		} );
		label( browse.page + 1 + " / " + pages, at( pager.label ), WHITE, 1 );
		ops.push( {
			kind: "button",
			id: "item-mall-page:" + Math.min( pages - 1, browse.page + 1 ),
			label: "",
			rect: at( pager.next ),
			texture: nativeImage( RENEWAL_ART + "mall_page_next.ddj" ),
			disabled: browse.page >= pages - 1,
			selected: false
		} );
	}

	// The gender filter (issue #4480, port-only): while the list behind
	// the page holds a gendered package, the three segments sit on the
	// pager row's left, the chosen one gold. The sex comes from each
	// package's own gender (its items' ReqGender), never its name.
	if ( browse.gendered ) {
		const segments = [
			[ "all", "All" ],
			[ "male", "Male" ],
			[ "female", "Female" ]
		] as const;
		const rects = renewalGenderRects();
		segments.forEach( ( [value, caption], index ) => {
			const rect = at( rects[index]! );
			const on = browse.gender === value;
			ops.push( {
				kind: "button",
				id: "item-mall-gender:" + value,
				label: caption,
				rect,
				texture: nativeImageState( RENEWAL_ART + "mall_sub_tab.ddj", on ? "_on" : "_off" ),
				disabled: false,
				selected: on
			} );
			label( caption, rect, on ? GOLD : WHITE, 1 );
		} );
	}

	// The character panel: the try-on mannequin and its four buttons.
	// Buy buys what is worn (the basket, while the basket is open); Reset
	// takes everything off. INFERENCE: the classic window's "buy what is
	// worn" and "take all off" (6BBAB0, 6C2390) are the same two actions.
	ops.push( { kind: "doll", rect: at( control( "GDR_RENEWAL_ITEM_MALL_RIGHT" ).rect ) } );
	const basketOpen = browse.categories[browse.category]?.key === "basket";
	button(
		control( "GDR_RENEWAL_ITEM_MALL_RIGHT_BTN01" ),
		basketOpen ? "item-mall-buy-all" : "item-mall-root:4",
		input.busy || browse.batchPending || (basketOpen ? browse.count === 0 : browse.worn.length === 0)
	);
	button(
		control( "GDR_RENEWAL_ITEM_MALL_RIGHT_BTN02" ),
		"item-mall-root:5",
		browse.worn.length === 0
	);
	// The Buying and Obtained lists send the classic window's own open
	// actions (#3916): both are this window's native buttons - the
	// v1.150 classic pair is born disabled (6BC17E..6BC197), but the
	// later client's BTN03/BTN04 are live, and the Obtained list's
	// content is recorded silk credits, not items: the amounts are
	// what the native receive notices carry (SILK_BUY_RECEIVE and its
	// kin). Neither button waits on an option any more.
	button( control( "GDR_RENEWAL_ITEM_MALL_RIGHT_SILKBUYLIST_BTN03" ), "item-mall-silk-open", false );
	button( control( "GDR_RENEWAL_ITEM_MALL_RIGHT_SILKRECIEVELIST_BTN04" ), "item-mall-silk-receive", false );
	// The basket page's Empty (the later zzim window's
	// UIIT_CTL_SILKMALL_DELETE_BASKET_ALL, Lump Buy's pair, #3916):
	// a port-placed segment on the pager row clearing the session's
	// reserved list. The caption is the port's own - the shipped text
	// table holds no later key for it.
	if ( basketOpen ) {
		const rect = at( renewalBasketEmptyRect() );
		ops.push( {
			kind: "button",
			id: "item-mall-basket-empty",
			label: "",
			rect,
			texture: nativeImageState( RENEWAL_ART + "mall_sub_tab.ddj", "_off" ),
			disabled: browse.count === 0 || input.busy || browse.batchPending,
			selected: false
		} );
		label( EMPTY_BASKET_CAPTION, rect, WHITE, 1 );
	}
	for ( const c of [ "GDR_RENEWAL_ITEM_MALL_RIGHT_BTN01", "GDR_RENEWAL_ITEM_MALL_RIGHT_BTN02" ] ) {
		const node = control( c );
		label( copy( node.text ), at( node.rect ), node.fontColor, 1 );
	}
	for (
		const c of [
			"GDR_RENEWAL_ITEM_MALL_RIGHT_SILKBUYLIST_BTN03",
			"GDR_RENEWAL_ITEM_MALL_RIGHT_SILKRECIEVELIST_BTN04"
		]
	) {
		const node = control( c );
		label( copy( node.text ), at( node.rect ), node.fontColor, 1 );
	}

	// My info: the name, the wallet and its buttons (renewal-mall-wallet-view.ts).
	ops.push( ...renewalWalletOps( input ) );

	// The open card's popup: buy, preview (try on) and basket.
	const popupOffer = browse.popup >= 0 ? browse.offers[browse.popup] : undefined;
	if ( popupOffer ) {
		const popup = at( renewalPopupRect( Math.max( 0, grid.indexOf( browse.popup ) ) ) );
		const frame = renewalMallControl( data.window, "GDR_RENEWAL_ITEM_MALL_POPUP_MENU" );
		ops.push( { kind: "frame", prefix: frame.texture, rect: popup } );
		// The classic slot's reserve button caption (ifitemmallshopslot
		// button 6, "Reserve"); inside the basket it removes ("Delete").
		const basketLabel = basketOpen ? "UIIT_STT_SILKMALL_DEL" : "UIIT_STT_SILKMALL_ZZIM";
		const entries = [
			[ "item-mall-buy:" + browse.popup, "UIIT_STT_BUY", false ],
			[ "item-mall-wear:" + browse.popup, "UIIT_STT_SILKMALL_PUT_ON", input.wearable[browse.popup] !== true ],
			[ "item-mall-reserve:" + browse.popup, basketLabel, false ]
		] as const;
		for ( let index = 0; index < entries.length; index++ ) {
			const [id, key, off] = entries[index]!;
			const rect = renewalPopupButtonRect( popup, index );
			ops.push( {
				kind: "button",
				id,
				label: copy( key ),
				rect,
				texture: nativeImage( RENEWAL_ART + "mall_avata_button.ddj" ),
				disabled: off || input.busy || browse.batchPending,
				selected: false
			} );
			label( copy( key ), rect, off ? MUTED : WHITE, 1 );
		}
	}
	return ops;
}

/*
================
renewalHonorPrice

An Honor Shop good's price on its card (port-only, mall-honor.ts): its
Activity Honor where a silk offer prints its silk, the honor unit ("P",
as the wallet's Activity Honor row and the shop's price line mark it)
where the silk coin sits, and its gold on the count line, where a silk
offer prints its gift silk.
================
*/
function renewalHonorPrice(
	offer: MallOffer,
	rects: { readonly value: UiRect; readonly mark: UiRect; readonly count: UiRect; },
	unitWord: string,
	goldWord: string
): RenewalMallOp[] {
	if ( offer.honor === 0 ) return [ renewalTextOp( mallGoldText( offer, goldWord ), rects.count, GOLD, 2 ) ];
	const ops = [
		renewalTextOp( String( offer.honor ), rects.value, GOLD, 2 ),
		renewalTextOp( unitWord, rects.mark, WHITE, 1 )
	];
	if ( offer.prestige ) ops.push( renewalTextOp( "Winter collection", rects.count, WHITE, 2 ) );
	const gold = mallGoldText( offer, goldWord );
	if ( gold ) ops.push( renewalTextOp( gold, rects.count, WHITE, 2 ) );
	return ops;
}

/*
================
renewalPageGrid

The page's cells: the owner's grid when it laid one out, else the page
offers in reading order. Never more cells than the grid holds.
================
*/
function renewalPageGrid( browse: RenewalMallBrowse ): readonly number[] {
	if ( browse.grid ) return browse.grid.slice( 0, RENEWAL_GOODS_PER_PAGE );
	return browse.offers.slice( 0, RENEWAL_GOODS_PER_PAGE ).map( ( _, index ) => index );
}

/*
================
renewalMallPictures

Every picture the window may draw this frame, for the window's resource
admission: the ops' own pictures and frame parts. Item icons are the
renderer's to resolve.
================
*/
export function renewalMallPictures( ops: readonly RenewalMallOp[], frameParts: readonly string[] ): string[] {
	const out = new Set<string>();
	for ( const op of ops ) {
		if ( op.kind === "image" || op.kind === "tile" ) out.add( op.path );
		else if ( op.kind === "button" && op.texture ) out.add( op.texture );
		else if ( op.kind === "frame" ) {
			for ( const part of frameParts ) out.add( nativeImageFile( op.prefix + part ) );
		}
	}
	return [ ...out ];
}
