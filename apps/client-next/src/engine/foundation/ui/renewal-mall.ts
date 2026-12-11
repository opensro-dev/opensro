/*
===========================================================================

renewal-mall.ts - the later client's renewal Item Mall: data and geometry

Not in v1.150. The pinned VSRO client ships a second mall window,
CIFNewItemMall, beside the classic CIFItemMall; it is the desktop Item
Mall whenever its import is published (owner 2026-11-20).
scripts/vsro/import_vsro_renewal_mall.py publishes its layouts
(resinfo/ifnewitemmall*.txt) as assets/data/renewal-mall.json and its
art under Media_extracted/later/; the catalogue is absent when the later
client was never imported, and the classic mall stands then.

The layout files place the window's own controls (frames, backgrounds,
search, main page, the character panel, its buttons, my info), the
inside of one goods card and the insides of the rail's two entry kinds
(ifnewitemmallshopmainslot.txt, ifnewitemmallshopsubslot.txt). They do
not place the repeated children; the v1.696 client
(D:\SRO_SOURCES\sro_client_1696, the same CIFNewItemMall) creates them
in code:

- The category rail is one vertical list (relayout 00B769B0: each entry
  at the list's left, the next one at its bottom, no gap). A category is
  a CIFNewItemMallShopMainSlot on mall_item_tab / mall_item_tab_on
  (00B06220); opening it (00B0AC30) closes the open one, inserts its
  sub-categories under it (00B75D00) and selects the first. Each sub is a
  116x23 CIFNewItemMallShopSubSlot (00B0BA50), its 93x15 title 43
  pixels in (00B0D1E0). The shipped window draws no picture behind a
  sub, selected or not, and the selected one's title turns bold yellow (owner
  capture of the v1.696 client, 2026-12-09); 00B0D1E0 names
  mall_item_sub_button for the selected one, which that window never
  shows.
- INFERENCE for the goods cards: they repeat inside the middle
  background on their picture's own size, a 2x5 grid of 200x84 cards in
  its textured area, RENEWAL_GOODS_AREA, which stops short of the art's
  scroll-bar track. No v1.696 function placing them was read.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

export const RENEWAL_MALL_CATALOG = "/assets/data/renewal-mall.json";
export const RENEWAL_MALL_FORMAT = "sro-renewal-mall-later";

// The window: GDR_RENEWAL_ITEM_MALL_SUB_FRAME spans 11..790 by 39..589,
// so the outer frame is the 800x600 the authored children fill.
export const RENEWAL_MALL_WIDTH = 800;
export const RENEWAL_MALL_HEIGHT = 600;
// Height of the outer frame's title band (mall_wnd_left_up is 40x68; the
// authored children start at y 39).
export const RENEWAL_MALL_TITLE_HEIGHT = 36;

// The textured goods area inside the middle background, window-relative:
// mall_back_wnd (424x520 at 137,72) carries its pattern over its columns
// 3-406 and rows 3-511 only; columns 407-420 are the black track of the
// later mall's scroll bar, and a card there sat on no background.
export const RENEWAL_GOODS_AREA = [ 140, 75, 404, 509 ] as const;
// The goods grid: two columns of five 200x84 cards (mall_item_wnd),
// filling the textured area's 404 pixels with a 2-pixel gap between
// them and a 1-pixel margin each side.
export const RENEWAL_GOODS_COLUMNS = 2;
export const RENEWAL_GOODS_ROWS = 5;
// RENEWAL_GOODS_COLUMNS * RENEWAL_GOODS_ROWS.
export const RENEWAL_GOODS_PER_PAGE = 10;
const GOODS_LEFT = 141;
const GOODS_TOP = 108;
const GOODS_PITCH_X = 202;
const GOODS_PITCH_Y = 88;
const GOODS_WIDTH = 200;
const GOODS_HEIGHT = 84;

// The category rail: one list under the main page button (00B769B0
// stacks its entries flush). A category is a 116x32 main slot
// (mall_item_tab), its 20x20 icon and 77x16 title inside; the open
// category's sub-categories follow it as 116x23 sub slots (00B0BA50
// creates them 0x74 by 0x17), each title a 93x15 box 43 pixels in
// (00B0D1E0) at the layout file's 5 pixels down.
const RAIL_LEFT = 19;
const RAIL_TOP = 80;
const RAIL_WIDTH = 116;
const RAIL_MAIN_HEIGHT = 32;
const RAIL_SUB_HEIGHT = 23;
const RAIL_SUB_TITLE_LEFT = 43;
const RAIL_SUB_TITLE_TOP = 5;
const RAIL_SUB_TITLE_WIDTH = 93;
const RAIL_SUB_TITLE_HEIGHT = 15;
// Port-only (owner, 2026-12-11): a sub's title ends this far inside its
// slot, and a title too long for the native indent moves left, never
// nearer the slot's left edge than RAIL_SUB_TITLE_MIN_LEFT. The native box
// (43 + 93) runs 20 pixels past the 116-wide slot, into the goods grid,
// so "Custom Avatars" and its kin drew over the cards.
const RAIL_SUB_TITLE_RIGHT_INSET = 4;
const RAIL_SUB_TITLE_MIN_LEFT = 8;

// The pager under the grid (mall_page_prev / mall_page_next, 36x12),
// centred on the grid (141..543, centre 342) with an 86-pixel label
// between the arrows.
const PAGER_TOP = 552;
const PAGER_PREV_LEFT = 263;
const PAGER_NEXT_LEFT = 385;
const PAGER_WIDTH = 36;
const PAGER_HEIGHT = 12;

// The gender filter's three segments (All, Male, Female; issue #4480,
// port-only): on the pager's row, from the grid's left edge, ending
// before the pager's previous arrow. Their height is the pager
// label's.
const GENDER_WIDTHS = [ 28, 38, 48 ] as const;
const GENDER_GAP = 2;
const GENDER_HEIGHT = 16;
// The basket page's Empty button width (#3916): the "Empty" caption at
// the gender segments' height, on the pager row's right end.
const EMPTY_BASKET_WIDTH = 64;
// A pair key holding a male (bit 0) and a female (bit 1) package.
const BOTH_SIDES = 3;

// The popup a goods card opens (GDR_RENEWAL_ITEM_MALL_POPUP_MENU, 126x143,
// mall_sub_wnd04_ frame): three 104x32 buttons from 16 pixels in.
export const RENEWAL_POPUP_WIDTH = 126;
export const RENEWAL_POPUP_HEIGHT = 143;
const POPUP_BUTTON_LEFT = 11;
const POPUP_BUTTON_TOP = 16;
const POPUP_BUTTON_PITCH = 38;

export const RENEWAL_ART = "Media/later/interface/mall/";
export const RENEWAL_WINDOW_FRAME = "Media/later/interface/frame/mall_wnd_";

/*
================
RenewalMallControl

One authored control: its rect (texture-sized when the file leaves it
zero), the text inset, the published texture or frame prefix, the caption
key and its font, colour and alignment.
================
*/
export interface RenewalMallControl {
	readonly name: string;
	readonly id: number;
	readonly cls: string;
	readonly rect: UiRect;
	readonly inset: UiRect;
	readonly texture: string;
	readonly frame: boolean;
	readonly text: string;
	readonly fontIndex: number;
	readonly fontColor: readonly [number, number, number, number];
	readonly hAlign: number;
	readonly vAlign: number;
}

/*
================
RenewalMallSection

The controls of one published section, by authored name.
================
*/
export type RenewalMallSection = Readonly<Record<string, RenewalMallControl>>;

/*
================
RenewalMallData
================
*/
export interface RenewalMallData {
	readonly window: RenewalMallSection;
	readonly windowInfo: RenewalMallSection;
	readonly myInfo: RenewalMallSection;
	readonly itemSlot: RenewalMallSection;
	// The later client's English for caption keys v1.150 may lack; the
	// renderer prefers the native text when it has the key.
	readonly strings: Readonly<Record<string, string>>;
	readonly images: readonly string[];
}

const SECTION_KEYS = [ "window", "windowInfo", "myInfo", "itemSlot" ] as const;

// Every control the window draws by name (runtime/ui/hud/renewal-mall-view.ts).
// The decoder refuses a catalogue missing any of them, so the view never
// meets a gap while it draws.
const REQUIRED_CONTROLS = {
	window: [
		"GDR_RENEWAL_ITEM_MALL_POPUP_MENU",
		"GDR_RENEWAL_ITEM_MALL_MAIN_BTN",
		"GDR_RENEWAL_ITEM_MALL_SEARCH",
		"GDR_RENEWAL_ITEM_MALL_SEARCH_BTN",
		"GDR_RENEWAL_ITEM_MALL_SEARCH_BG",
		"GDR_RENEWAL_ITEM_MALL_RIGHT_SILKRECIEVELIST_BTN04",
		"GDR_RENEWAL_ITEM_MALL_RIGHT_SILKBUYLIST_BTN03",
		"GDR_RENEWAL_ITEM_MALL_RIGHT_BTN02",
		"GDR_RENEWAL_ITEM_MALL_RIGHT_BTN01",
		"GDR_RENEWAL_ITEM_MALL_RIGHT",
		"GDR_RENEWAL_ITEM_MALL_RIGHT_BG",
		"GDR_RENEWAL_ITEM_MALL_RIGHT_BG_WND",
		"GDR_RENEWAL_ITEM_MALL_LEFT_FRAME",
		"GDR_RENEWAL_ITEM_MALL_LEFT_BG",
		"GDR_RENEWAL_ITEM_MALL_MID_BG",
		"GDR_RENEWAL_ITEM_MALL_SUB_FRAME",
		"GDR_RENEWAL_ITEM_MALL_SUB_BG",
		"GDR_RENEWAL_ITEM_MALL_BG"
	],
	windowInfo: [ "GDR_ITEM_MALL_MYINFO" ],
	myInfo: [
		"GDR_ITEM_MALL_MYINFO_STA_POINT_STR",
		"GDR_ITEM_MALL_MYINFO_STA_GIFT_SILK_STR",
		"GDR_ITEM_MALL_MYINFO_STA_SILK_STR",
		"GDR_ITEM_MALL_MYINFO_STA_POINT_P",
		"GDR_ITEM_MALL_MYINFO_STA_GIFT_SILK",
		"GDR_ITEM_MALL_MYINFO_STA_SILK",
		"GDR_ITEM_MALL_MYINFO_POINT",
		"GDR_ITEM_MALL_MYINFO_GIFT_SILK",
		"GDR_ITEM_MALL_MYINFO_SILK",
		"GDR_ITEM_MALL_MYINFO_LEVEL",
		"GDR_ITEM_MALL_MYINFO_NAME",
		"GDR_ITEM_MALL_MYINFO_COUPON_EXCHANGE_BTN",
		"GDR_ITEM_MALL_MYINFO_BUY_SILK_BTN",
		"GDR_ITEM_MALL_MYINFO_BG"
	],
	itemSlot: [
		"GDR_RENEWAL_ITEM_MALL_ITEM_NAME",
		"GDR_RENEWAL_ITEM_MALL_ITEM_SILK",
		"GDR_RENEWAL_ITEM_MALL_ITEM_SILK_STR",
		"GDR_RENEWAL_ITEM_MALL_ITEM_COUT",
		"GDR_RENEWAL_SHOP_SLOT_ICON"
	]
} as const;

/*
================
decodeRenewalMall

The published catalogue, or null when the later client was never
imported (an absent file). A present file that does not decode is an
error: the importer and this decoder are one contract.
================
*/
export function decodeRenewalMall( raw: unknown ): RenewalMallData | null {
	if ( raw == null ) return null;
	const record = ( v: unknown ): v is Record<string, unknown> =>
		typeof v === "object" && v !== null && !Array.isArray( v );
	const numbers = ( v: unknown, count: number ) => {
		if (
			!Array.isArray( v ) || v.length !== count ||
			v.some( n => typeof n !== "number" || !Number.isFinite( n ) )
		) {
			throw Error( "Invalid renewal mall numbers" );
		}
		return v as number[];
	};
	if ( !record( raw ) || raw.format !== RENEWAL_MALL_FORMAT || !record( raw.sections ) ) {
		throw Error( "Invalid renewal mall catalogue" );
	}
	const sections: Record<string, RenewalMallSection> = {};
	for ( const key of SECTION_KEYS ) {
		const rows = raw.sections[key];
		if ( !Array.isArray( rows ) ) throw Error( "Missing renewal mall section " + key );
		const section: Record<string, RenewalMallControl> = {};
		for ( const row of rows ) {
			if (
				!record( row ) || typeof row.name !== "string" || typeof row.class !== "string" ||
				!Number.isInteger( row.id ) || typeof row.texture !== "string" || typeof row.text !== "string" ||
				typeof row.frame !== "boolean"
			) {
				throw Error( "Invalid renewal mall control" );
			}
			if ( row.texture && !row.texture.startsWith( "/assets/images/" ) ) {
				throw Error( "Foreign renewal mall texture" );
			}
			const color = numbers( row.fontColor, 4 );
			section[row.name] = {
				name: row.name,
				id: row.id as number,
				cls: row.class,
				rect: numbers( row.rect, 4 ) as unknown as UiRect,
				inset: numbers( row.inset, 4 ) as unknown as UiRect,
				texture: row.texture,
				frame: row.frame,
				text: row.text,
				fontIndex: Number.isInteger( row.fontIndex ) ? row.fontIndex as number : 0,
				fontColor: [ color[0]!, color[1]!, color[2]!, color[3]! ],
				hAlign: Number.isInteger( row.hAlign ) ? row.hAlign as number : 0,
				vAlign: Number.isInteger( row.vAlign ) ? row.vAlign as number : 0
			};
		}
		for ( const name of REQUIRED_CONTROLS[key] ) {
			if ( !section[name] ) throw Error( "Incomplete renewal mall catalogue: no " + name );
		}
		sections[key] = section;
	}
	const images = Array.isArray( raw.images ) ?
		raw.images.flatMap( image =>
			record( image ) && typeof image.path === "string" && image.path.startsWith( "/assets/images/" ) ?
				[ image.path ] :
				[]
		) :
		[];
	const strings: Record<string, string> = {};
	if ( record( raw.strings ) ) {
		for ( const [key, value] of Object.entries( raw.strings ) ) {
			if ( typeof value === "string" ) strings[key] = value;
		}
	}
	return {
		window: sections.window!,
		windowInfo: sections.windowInfo!,
		myInfo: sections.myInfo!,
		itemSlot: sections.itemSlot!,
		strings,
		images
	};
}

/*
================
optionalRenewalMall

The HUD's reading of the published catalogue. The renewal window is an
optional, port-only layer over the classic mall: a catalogue that does
not decode (a stale or partial import) leaves the classic window in
place and is reported once, never a failed game load.
================
*/
export function optionalRenewalMall( raw: unknown ): RenewalMallData | null {
	try {
		return decodeRenewalMall( raw );
	} catch ( error ) {
		console.warn( "renewal mall catalogue ignored; the classic Item Mall stands:", error );
		return null;
	}
}

/*
================
renewalMallControl

One authored control by name; a catalogue missing it is a broken
import, never a silent gap.
================
*/
export function renewalMallControl( section: RenewalMallSection, name: string ): RenewalMallControl {
	const control = section[name];
	if ( !control ) throw Error( "Missing renewal mall control " + name );
	return control;
}

/*
================
renewalMallOrigin

The window's top-left: centered on the screen, never above or left of it.
windowHeight is the window's own, taller than the authored 600 while the
wallet holds an extra row (renewal-mall-wallet.ts renewalMallHeight).
================
*/
export function renewalMallOrigin(
	width: number,
	height: number,
	windowHeight = RENEWAL_MALL_HEIGHT
): readonly [number, number] {
	return [
		Math.max( 0, Math.floor( (width - RENEWAL_MALL_WIDTH) / 2 ) ),
		Math.max( 0, Math.floor( (height - windowHeight) / 2 ) )
	];
}

/*
================
renewalGoodsRect

The window-relative rect of goods card index (0..9), row-major.
================
*/
export function renewalGoodsRect( index: number ): UiRect {
	const column = index % RENEWAL_GOODS_COLUMNS, row = Math.floor( index / RENEWAL_GOODS_COLUMNS );
	return [ GOODS_LEFT + column * GOODS_PITCH_X, GOODS_TOP + row * GOODS_PITCH_Y, GOODS_WIDTH, GOODS_HEIGHT ];
}

/*
================
RenewalRailRow

One entry of the category rail, window-relative: a category's main
slot, or a sub slot of the open category (sub is its index in that
category's tabs, -1 for a main slot).
================
*/
export interface RenewalRailRow {
	readonly category: number;
	readonly sub: number;
	readonly rect: UiRect;
}

/*
================
renewalRailRows

The rail as the list stacks it: every category's main slot, and under
the open one (-1 none) its subs sub slots, each entry starting at the
previous one's bottom (00B769B0).
================
*/
export function renewalRailRows( categories: number, open: number, subs: number ): readonly RenewalRailRow[] {
	const rows: RenewalRailRow[] = [];
	let top = RAIL_TOP;
	for ( let category = 0; category < categories; category++ ) {
		rows.push( { category, sub: -1, rect: [ RAIL_LEFT, top, RAIL_WIDTH, RAIL_MAIN_HEIGHT ] } );
		top += RAIL_MAIN_HEIGHT;
		if ( category !== open ) continue;
		for ( let sub = 0; sub < subs; sub++ ) {
			rows.push( { category, sub, rect: [ RAIL_LEFT, top, RAIL_WIDTH, RAIL_SUB_HEIGHT ] } );
			top += RAIL_SUB_HEIGHT;
		}
	}
	return rows;
}

/*
================
renewalRailSubTitle

The title box of a sub slot at rect (00B0D1E0): 43 pixels in, at the
layout file's 5 pixels down, 93x15.
================
*/
export function renewalRailSubTitle( rect: UiRect ): UiRect {
	return [
		rect[0] + RAIL_SUB_TITLE_LEFT,
		rect[1] + RAIL_SUB_TITLE_TOP,
		RAIL_SUB_TITLE_WIDTH,
		RAIL_SUB_TITLE_HEIGHT
	];
}

/*
================
renewalRailSubTitleFit

The box a sub's title of textWidth pixels draws in: the native box
(renewalRailSubTitle) cut at the slot's right edge, its left moved in as
far as the title needs, down to RAIL_SUB_TITLE_MIN_LEFT. A title wider
than even that is cut with "..." by the painter, inside the slot.
================
*/
export function renewalRailSubTitleFit( rect: UiRect, textWidth: number ): UiRect {
	const native = renewalRailSubTitle( rect );
	const right = rect[0] + rect[2] - RAIL_SUB_TITLE_RIGHT_INSET;
	const left = Math.max( rect[0] + RAIL_SUB_TITLE_MIN_LEFT, Math.min( native[0], right - textWidth ) );
	return [ left, native[1], right - left, native[3] ];
}

/*
================
renewalGenderRects

The gender filter's segment rects (All, Male, Female), window-relative:
the pager row's left, from the goods grid's left edge (issue #4480).
================
*/
export function renewalGenderRects(): readonly UiRect[] {
	const rects: UiRect[] = [];
	let left = GOODS_LEFT;
	for ( const width of GENDER_WIDTHS ) {
		rects.push( [ left, PAGER_TOP - 2, width, GENDER_HEIGHT ] );
		left += width + GENDER_GAP;
	}
	return rects;
}

/*
================
renewalBasketEmptyRect

The basket page's Empty button rect, window-relative: right-aligned
to the goods grid on the pager row, clear of the gender segments at
its left and the pager between them. The placement is the port's; the
button is the later client's own (UIIT_CTL_SILKMALL_DELETE_BASKET_ALL,
the Lump Buy button's pair, #3916).
================
*/
export function renewalBasketEmptyRect(): UiRect {
	return [
		GOODS_LEFT + GOODS_PITCH_X + GOODS_WIDTH - EMPTY_BASKET_WIDTH,
		PAGER_TOP - 2,
		EMPTY_BASKET_WIDTH,
		GENDER_HEIGHT
	];
}

/*
================
renewalPagerRects

The previous and next page arrows, window-relative.
================
*/
export function renewalPagerRects(): { readonly prev: UiRect; readonly next: UiRect; readonly label: UiRect; } {
	return {
		prev: [ PAGER_PREV_LEFT, PAGER_TOP, PAGER_WIDTH, PAGER_HEIGHT ],
		next: [ PAGER_NEXT_LEFT, PAGER_TOP, PAGER_WIDTH, PAGER_HEIGHT ],
		label: [ PAGER_PREV_LEFT + PAGER_WIDTH, PAGER_TOP - 2, PAGER_NEXT_LEFT - PAGER_PREV_LEFT - PAGER_WIDTH, 16 ]
	};
}

/*
================
renewalPopupRect

The card popup beside goods card index: to the card's right on the left
column, to its left on the right column, so it stays inside the window.
================
*/
export function renewalPopupRect( index: number ): UiRect {
	const card = renewalGoodsRect( index );
	const left = index % RENEWAL_GOODS_COLUMNS === 0 ?
		card[0] + card[2] - 40 :
		card[0] - RENEWAL_POPUP_WIDTH + 40;
	const top = Math.min( card[1], RENEWAL_MALL_HEIGHT - RENEWAL_POPUP_HEIGHT - 12 );
	return [ left, top, RENEWAL_POPUP_WIDTH, RENEWAL_POPUP_HEIGHT ];
}

/*
================
renewalPopupButtonRect

Button index (0 buy, 1 preview, 2 basket) inside the popup.
================
*/
export function renewalPopupButtonRect( popup: UiRect, index: number ): UiRect {
	return [ popup[0] + POPUP_BUTTON_LEFT, popup[1] + POPUP_BUTTON_TOP + index * POPUP_BUTTON_PITCH, 104, 32 ];
}

/*
================
renewalGoodsCells

The goods grid's cells, in reading order, for one filtered offer list:
each cell holds an index into offers, or -1 for an empty cell. A
gendered pair shares one row, male on the left and female on the right,
in the order the pair first appears. An outfit whose partner the list
does not hold at all flows like an offer without a sex: a search can
list one sex of an outfit, and the custom avatar board's second page
(MALL_AVATAR_BOARD_CU_2), a tab of its own until the window listed the
pages as one shelf (mall-shelves.ts), held only female packages, so
pairing them drew one right-hand column beside an empty one (#5856). Offers without a
partner flow two to a row, after the pair rows they appear among. INFERENCE: no v1.188 binary
is at hand; the later mall's avatar pages show each outfit's two
packages side by side, row by row.

An offer's name is its text key. The sex is the key's _M_ / _W_ segment
(SN_ITEM_MALL_AVATAR_M_DEVIL_WING_DRESS); a key without one falls back to
its English name's "(M)" / "(F)" ending, read through names, the client's
text table.

paired false (the gender filter on one sex, #4480) flows every offer two
to a row in list order: no partner can be listed, so pairing would leave
every right cell empty and show one column (owner, 2026-11-28).
================
*/
export function renewalGoodsCells(
	offers: readonly { readonly name: string; }[],
	names: Readonly<Record<string, string>> = {},
	paired = true
): number[] {
	if ( !paired ) return offers.map( ( _, index ) => index );
	const keySex = /_(M|W)(?=_|$)/;
	const nameSex = /\s*\((M|F)\)\s*$/;
	/*
	================
	pairOf

	The pair key and side (0 male, 1 female) of one name key, or null.
	================
	*/
	const pairOf = ( name: string ): { key: string; side: number; } | null => {
		const coded = keySex.exec( name );
		if ( coded ) {
			const key = name.slice( 0, coded.index ) + "_*" + name.slice( coded.index + coded[0].length );
			return { key, side: coded[1] === "M" ? 0 : 1 };
		}
		const text = names[name] ?? name;
		const written = nameSex.exec( text );
		if ( !written ) return null;
		return { key: text.slice( 0, written.index ).trim().toLowerCase(), side: written[1] === "M" ? 0 : 1 };
	};
	// The sides each pair key holds in this list: only a key holding both
	// pairs up.
	const sides = new Map<string, number>();
	const pairs = offers.map( offer => pairOf( offer.name ) );
	for ( const pair of pairs ) {
		if ( pair ) sides.set( pair.key, (sides.get( pair.key ) ?? 0) | (1 << pair.side) );
	}
	const cells: number[] = [];
	// Every row each pair key opened, oldest first: a partner fills the
	// earliest row still missing its sex.
	const pairRows = new Map<string, number[]>();
	let open = -1;
	for ( let index = 0; index < offers.length; index++ ) {
		const pair = pairs[index];
		if ( !pair || sides.get( pair.key ) !== BOTH_SIDES ) {
			// An ungendered offer takes the open half of the last plain row,
			// or starts a new row.
			if ( open >= 0 ) {
				cells[open] = index;
				open = -1;
			} else {
				cells.push( index, -1 );
				open = cells.length - 1;
			}
			continue;
		}
		const { key, side } = pair;
		const rows = pairRows.get( key ) ?? [];
		const row = rows.find( start => cells[start + side] === -1 );
		if ( row !== undefined ) {
			cells[row + side] = index;
			continue;
		}
		// A new pair row; a plain row left half open stays as it is.
		open = -1;
		rows.push( cells.length );
		pairRows.set( key, rows );
		cells.push( -1, -1 );
		cells[cells.length - 2 + side] = index;
	}
	return cells;
}

// A goods card's name box (GDR_RENEWAL_ITEM_MALL_ITEM_NAME, a 130x26
// CIFTextBox) holds two lines; a name needing more ends the second with
// "..." where it is drawn.
export const RENEWAL_NAME_LINES = 2;

/*
================
renewalNameLayout

A card name's drawn lines and their pitch: lines is the name already
broken at the box's width (text-lines.ts textLines); the box's height
shares out between RENEWAL_NAME_LINES lines, so two lines fit even where
the font's full line is taller than half the box. Lines past the last
are joined onto it, which the renderer then cuts with "...".
================
*/
export function renewalNameLayout(
	lines: readonly string[],
	height: number
): { readonly lines: readonly string[]; readonly pitch: number; } {
	const most = RENEWAL_NAME_LINES;
	const shown = lines.length > most ?
		[ ...lines.slice( 0, most - 1 ), lines.slice( most - 1 ).join( " " ) ] :
		[ ...lines ];
	return { lines: shown, pitch: Math.max( 1, Math.floor( height / most ) ) };
}

/*
================
renewalBadgeArt

The goods badge picture for a catalogue badge (mall_icon_*, 12x12).
================
*/
export function renewalBadgeArt(
	badge: import("@/engine/contracts/item-mall").MallBadge | undefined
): string | undefined {
	switch ( badge ) {
		case "new":
			return nativeImage( RENEWAL_ART + "mall_icon_new.ddj" );
		case "hot":
			return nativeImage( RENEWAL_ART + "mall_icon_popular.ddj" );
		case "recommended":
			return nativeImage( RENEWAL_ART + "mall_icon_recommendation .ddj" );
		default:
			return undefined;
	}
}

/*
================
renewalRailIcon

A rail category's 20x20 icon (the same icon names the classic rail uses).
================
*/
export function renewalRailIcon( icon: string ): string {
	return nativeImage( RENEWAL_ART + "mall_" + icon + "_icon.ddj" );
}
