/*
===========================================================================

market-window.ts - the consignment market window, drawn

Port-only, not native (SRO_CONSIGNMENT, published at world entry): v1.150
has no consignment, so the window has no authored layout. It is built
from the client's own chrome - the framed window, the native buttons,
item slots with their tooltips, the gold captions - so it reads as part
of the game. One page, two columns:

	left   the category chips; the search line with the degree, currency
	       and order steps; fifteen listings (item, degree, quantity,
	       price, seller, time left) each with its own Buy, PM and Offer;
	       the listing count and the pages
	right  List an item (the picked item, Gold or Silk, the price, the
	       fee, anonymous); below it My listings, History and Offers, or
	       the bag while the seller picks an item; the market's rules

A buy or an offer opens a box over the window that asks where the item
goes. Every rule and number shown is the server's (foundation/gameplay
market.ts); this file only lays them out (market-hud.ts holds the drafts).

===========================================================================
*/
import type { MarketRow } from "@/engine/contracts/market";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import {
	marketAmount,
	MARKET_MAX_DEGREE,
	MARKET_PRICE_DIGITS,
	marketTimeLeft
} from "@/engine/foundation/gameplay/market";
import { EARNED_SILK_CAPTION, silkWalletHelp } from "@/engine/foundation/ui/mall-wallet";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import {
	MARKET_SORT_ORDER,
	MARKET_WEAPON_CATEGORY,
	marketOwnRow,
	marketPriceValue,
	marketSearchNarrowed,
	type MarketMenu,
	type MarketHudState
} from "./market-hud";
import {
	BUTTON_HEIGHT,
	destinationButtons,
	DIM,
	EDGE,
	GOLD,
	HEIGHT,
	IFCOMMON,
	itemCaption,
	itemColor,
	LEFT_WIDTH,
	LINE,
	MARGIN,
	type MarketPaint,
	type MarketWindowView,
	OK,
	pager,
	type Pen,
	penOf,
	priceColor,
	priceText,
	REFUSED,
	RIGHT_LEFT,
	SILK,
	STRIPE,
	WIDTH
} from "./market-window-pen";
import { sideColumn } from "./market-window-side";

export type { MarketPaint, MarketWindowView } from "./market-window-pen";

// The search line: the name field, the dropdowns and the Search button.
const QUERY_WIDTH = 92;
const SEARCH_WIDTH = 56;
const MENU_GAP = 4;
const MENU_ROW = 20;
const TYPE_MENU_WIDTH = 88;
// The body armour types: Chinese garment, protector and armor, European
// robe, light and heavy armor (TypeID3 1-3, 9-11).
const ARMOR_CHOICES: FilterMenu["choices"] = [
	[ "", "UIIT_PORT_MARKET_ALL_TYPES" ],
	[ "garment", "UIIT_CTL_WNETWORK_CH_CLOTHES" ],
	[ "protector", "UIIT_CTL_WNETWORK_CH_LIGHT" ],
	[ "armor", "UIIT_CTL_WNETWORK_CH_HEAVY" ],
	[ "robe", "UIIT_CTL_WNETWORK_EU_ROBE" ],
	[ "light", "UIIT_CTL_WNETWORK_EU_LIGHT" ],
	[ "heavy", "UIIT_CTL_WNETWORK_EU_HEAVY" ]
];
// The weapon types (TypeID3 6, TypeID4 2-16) under the names the tooltip and
// character creation use, shortened to fit. The Chinese ones come first.
const WEAPON_CHOICES: FilterMenu["choices"] = [
	[ "", "UIIT_PORT_MARKET_ALL_TYPES" ],
	[ "sword", "UIIT_CTL_WNETWORK_CH_SWORD" ],
	[ "blade", "UIIT_CTL_WNETWORK_CH_BLADE" ],
	[ "spear", "UIIT_CTL_WNETWORK_CH_SPEAR" ],
	[ "glaive", "UIIT_CTL_WNETWORK_CH_TBLADE" ],
	[ "bow", "UIIT_CTL_WNETWORK_CH_BOW" ],
	[ "one-handed-sword", "UIIT_PORT_MARKET_SWORD_1H" ],
	[ "two-handed-sword", "UIIT_PORT_MARKET_SWORD_2H" ],
	[ "dual-axe", "UIIT_CTL_WNETWORK_EU_DUALAXE" ],
	[ "dark-staff", "UIIT_PORT_MARKET_WARLOCK_ROD" ],
	[ "two-handed-staff", "UIO_NEWCHAR_STT_EU_TWOHANDSTAFF" ],
	[ "crossbow", "UIIT_CTL_WNETWORK_EU_CROSSBOW" ],
	[ "dagger", "UIIT_CTL_WNETWORK_EU_DAGGER" ],
	[ "harp", "UIIT_CTL_WNETWORK_EU_HARP" ],
	[ "light-staff", "UIIT_PORT_MARKET_CLERIC_ROD" ],
	[ "siege", "UIIT_STT_FORT_ETC_SIEGEWEAPON" ]
];
// The open list's lit rows: the current choice (the option window's) and
// the one under the pointer.
const MENU_CURRENT: UiQuad["color"] = [ .2, .25, .3, 1 ];
const MENU_HOVER: UiQuad["color"] = [ .12, .14, .17, 1 ];
// The body's tile: the NPC talk window's on the same mframe (com_bg_tile_d),
// dark enough to meet the frame's inner edge art without a seam.
const WINDOW_TILE = nativeImage( IFCOMMON + "bg_tile/com_bg_tile_d.ddj" );
// The Price header's sort mark: two triangles of four pixel rows in a
// 10-pixel box, set this far right of the caption.
const SORT_TRIANGLE_ROWS = 4;
const SORT_MARK_HEIGHT = 10;
const SORT_MARK_GAP = 6;
const CHIP_TOP = 38;
const FILTER_TOP = 68;
const TABLE_TOP = 100;
const HEADER_HEIGHT = 22;
const ROW_PITCH = 28;
// The table runs to the window's bottom margin, level with the rules
// panel; its last band is the footer bar (count, status, pages).
const TABLE_HEIGHT = HEIGHT - TABLE_TOP - 12;
const ROW_ICON = 22;
const BROWSE_ROWS = 15;
const FOOTER_HEIGHT = TABLE_HEIGHT - HEADER_HEIGHT - BROWSE_ROWS * ROW_PITCH - 2;
// The empty result's card, centred in the table's rows.
const EMPTY_CARD_WIDTH = 380;
const EMPTY_CARD_HEIGHT = 116;
const CLEAR_SEARCH_WIDTH = 110;
// The buy and offer box.
const DIALOG_WIDTH = 330;
const DIALOG_HEIGHT = 170;
// A sealed (rare) item's name, as the bag's help colours one.
const SEALED: UiQuad["color"] = [ 255 / 255, 200 / 255, 60 / 255, 1 ];
/*
================
Column

One listing column, offset from the table's left edge.
================
*/
interface Column {
	readonly x: number;
	readonly width: number;
	readonly align: 0 | 1 | 2;
}
const COLUMN = {
	item: { x: 8, width: 164, align: 0 },
	degree: { x: 172, width: 46, align: 1 },
	qty: { x: 218, width: 26, align: 1 },
	price: { x: 246, width: 106, align: 0 },
	seller: { x: 354, width: 80, align: 0 },
	left: { x: 436, width: 56, align: 0 }
} as const satisfies Record<string, Column>;
// Where each row's Buy, Send PM and Make offer start.
const ACTIONS_LEFT = 496;
const HEADER: UiQuad["color"] = [ .09, .075, .04, .9 ];
const SORT_CAPTIONS: Readonly<Record<(typeof MARKET_SORT_ORDER)[number], string>> = {
	"newest": "UIIT_PORT_MARKET_SORT_NEWEST",
	"ending": "UIIT_PORT_MARKET_SORT_ENDING",
	"price-asc": "UIIT_PORT_MARKET_SORT_PRICE_ASC",
	"price-desc": "UIIT_PORT_MARKET_SORT_PRICE_DESC"
};

/*
================
drawMarketWindow
================
*/
export function drawMarketWindow(
	frame: UiAuthoredFrame,
	frameDraw: MarketPaint,
	view: MarketWindowView,
	copy: ( key: string ) => string
) {
	const admission = frameDraw.beginWindow( frame );
	const [px, py] = frameDraw.windowOrigin( frame, {
		name: "ConsignmentMarket",
		initial: [ Math.max( 0, (frame.w - WIDTH) / 2 ), Math.max( 0, (frame.h - HEIGHT) / 3 ), WIDTH, HEIGHT ],
		id: "window-drag:ConsignmentMarket"
	} );
	frameDraw.windowBox( frame, {
		title: copy( "UIIT_PORT_MARKET_TITLE" ),
		x: px,
		y: py,
		width: WIDTH,
		height: HEIGHT,
		tile: WINDOW_TILE
	} );
	frameDraw.closeButton( frame, px + WIDTH - 26, py + 10, "market-close" );
	const pen = penOf( frame, frameDraw, view, copy, px, py );
	// Every balance labelled on its own (#4480): caption and amount side
	// by side along the title band, the two Silk balances carrying the
	// mall wallet's hover help (foundation/ui/mall-wallet.ts is the one
	// owner of that text; this window invents no second wording).
	const mine = view.market?.mine;
	const wallet = [
		{
			id: "market-wallet-gold",
			caption: copy( "UIIT_STT_GOLD" ),
			amount: marketAmount( view.gold ),
			color: GOLD,
			help: ""
		},
		{
			id: "market-wallet-silk",
			caption: copy( "UIIT_STT_SILKMALL_SILK" ),
			amount: marketAmount( mine?.silk ?? 0 ),
			color: SILK,
			help: silkWalletHelp( mine?.paidSilk ? "paid" : "silk", false )
		},
		{
			id: "market-wallet-earned",
			caption: EARNED_SILK_CAPTION,
			amount: marketAmount( mine?.earnedSilk ?? 0 ),
			color: SILK,
			help: silkWalletHelp( "earned", false )
		}
	].filter( row => !mine?.paidSilk || row.id !== "market-wallet-earned" );
	let walletRight = px + WIDTH - 40;
	for ( const row of [ ...wallet ].reverse() ) {
		const amountWidth = frame.text.run( row.amount ).width;
		const captionWidth = frame.text.run( row.caption ).width;
		const left = walletRight - amountWidth - 6 - captionWidth;
		pen.text( row.caption, [ left, py + 8, captionWidth + 2, 22 ], DIM );
		pen.text( row.amount, [ walletRight - amountWidth, py + 8, amountWidth, 22 ], row.color, 2 );
		if ( row.help ) {
			pen.frame.controls.push( {
				id: row.id,
				kind: "region",
				label: row.help,
				helpText: row.help,
				rect: [ left, py + 8, walletRight - left, 22 ]
			} );
		}
		walletRight = left - 18;
	}
	// The column rule between the listings and the seller's side.
	frameDraw.rect( frame, {
		r: [ px + RIGHT_LEFT - MARGIN / 2, py + CHIP_TOP, 1, HEIGHT - CHIP_TOP - 12 ],
		color: LINE
	} );
	browseColumn( pen );
	sideColumn( pen );
	if ( view.hud.menu ) filterMenu( pen );
	if ( view.hud.dialog ) dialogBox( pen );
	frameDraw.endWindow( frame, admission, "market" );
}

// ============================================================================

/*
================
browseColumn

The left column: chips, the search line, the listings and their pages.
================
*/
function browseColumn( pen: Pen ) {
	const { px, py, view } = pen, hud = view.hud, browse = view.market?.browse;
	const left = px + MARGIN;
	// The category chips: All, then every category the server names.
	let x = left;
	const copy = pen.copy;
	const chips = [
		{ slug: "", name: copy( "UIIT_CTL_WARENETWORK_DETAIL_TOTAL" ) },
		...(view.market?.categories ?? [])
	];
	for ( const chip of chips ) {
		const width = Math.max( 40, pen.frame.text.run( chip.name ).width + 22 );
		if ( x + width > left + LEFT_WIDTH ) break;
		pen.button(
			"market-category:" + chip.slug,
			chip.name,
			x,
			py + CHIP_TOP,
			width,
			false,
			hud.category === chip.slug
		);
		x += width + 4;
	}
	// The search line: the name, the six dropdowns (filterMenus) and Search.
	const y = py + FILTER_TOP;
	pen.field(
		"market-query",
		hud.query,
		[ left, y, QUERY_WIDTH, BUTTON_HEIGHT ],
		copy( "UIIT_PORT_MARKET_SEARCH_PLACEHOLDER" ),
		64
	);
	for ( const menu of filterMenus( hud, pen.copy, goldOnlyMarket( view ) ) ) {
		pen.frameDraw.comboBox( pen.frame, {
			r: [ left + menu.x, y, menu.width, BUTTON_HEIGHT ],
			id: "market-menu:" + menu.name,
			label: menu.label,
			value: menu.caption
		} );
	}
	pen.button(
		"market-search",
		copy( "UIIT_CTL_WARENETWORK_SCAN" ),
		left + LEFT_WIDTH - SEARCH_WIDTH,
		y,
		SEARCH_WIDTH
	);
	// The listings.
	const table: UiRect = [ left, py + TABLE_TOP, LEFT_WIDTH, TABLE_HEIGHT ];
	pen.panel( table );
	pen.frameDraw.rect( pen.frame, {
		r: [ table[0] + 1, table[1] + 1, table[2] - 2, HEADER_HEIGHT - 1 ],
		color: HEADER
	} );
	const headers: readonly (readonly [string, Column])[] = [
		[ copy( "UIIT_CTL_WARENETWORK_RESULT_ITEM" ), COLUMN.item ],
		[ copy( "UIIT_PORT_MARKET_COLUMN_DEGREE" ), COLUMN.degree ],
		[ copy( "UIIT_PORT_MARKET_COLUMN_QTY" ), COLUMN.qty ],
		[ copy( "UIIT_CTL_WARENETWORK_RESULT_PRICE" ), COLUMN.price ],
		[ copy( "UIIT_PORT_MARKET_COLUMN_SELLER" ), COLUMN.seller ],
		[ copy( "UIIT_STT_QUEST_REMAIN" ), COLUMN.left ]
	];
	for ( const [caption, column] of headers ) {
		pen.text( caption, [ left + column.x, table[1], column.width, HEADER_HEIGHT ], GOLD, column.align );
	}
	// The Price header sorts: cheapest first, then dearest first.
	sortMark(
		pen,
		left + COLUMN.price.x + pen.frame.text.run( copy( "UIIT_CTL_WARENETWORK_RESULT_PRICE" ) ).width + SORT_MARK_GAP,
		table[1] + (HEADER_HEIGHT - SORT_MARK_HEIGHT) / 2,
		hud.sort
	);
	pen.frame.controls.push( {
		id: "market-sort-price",
		label: copy( "UIIT_PORT_MARKET_SORT_BY_PRICE" ),
		kind: "button",
		rect: [ left + COLUMN.price.x, table[1], COLUMN.price.width, HEADER_HEIGHT ],
		selected: hud.sort === "price-asc" || hud.sort === "price-desc"
	} );
	const rows = browse?.rows ?? [];
	rows.slice( 0, BROWSE_ROWS ).forEach( ( row, i ) => {
		const top = table[1] + HEADER_HEIGHT + i * ROW_PITCH;
		const own = marketOwnRow( row, view.localName ), picked = hud.selected === row.id;
		const buyable = row.state === "open" && !own;
		const cell = ( column: Column ): UiRect => [ left + column.x, top, column.width, ROW_PITCH ];
		pen.row(
			"market-pick:" + row.id,
			[ left + 1 + ROW_ICON + 8, top, ACTIONS_LEFT - ROW_ICON - 12, ROW_PITCH ],
			i,
			picked,
			row.item.name ?? ""
		);
		pen.item(
			"market-item:browse:" + row.id,
			row.item,
			[ left + 5, top + (ROW_PITCH - ROW_ICON) / 2, ROW_ICON, ROW_ICON ],
			picked
		);
		pen.text(
			itemCaption( row.item ),
			[ left + COLUMN.item.x + ROW_ICON + 6, top, COLUMN.item.width - ROW_ICON - 6, ROW_PITCH ],
			row.sealed ? SEALED : itemColor( pen, row.item )
		);
		pen.text( row.degree ? String( row.degree ) : "-", cell( COLUMN.degree ), pen.frame.white, 1 );
		pen.text( String( Math.max( 1, row.item.quantity ) ), cell( COLUMN.qty ), pen.frame.white, 1 );
		pen.text( priceText( row.price, row.currency ), cell( COLUMN.price ), priceColor( row.currency ) );
		pen.text(
			own ? copy( "UIIT_PORT_MARKET_YOURS" ) : row.seller || copy( "UIIT_PORT_MARKET_ANONYMOUS" ),
			cell( COLUMN.seller ),
			own || !row.seller ? DIM : pen.frame.white
		);
		pen.text( marketTimeLeft( row.expiresMs, view.now ), cell( COLUMN.left ), DIM );
		const by = top + (ROW_PITCH - BUTTON_HEIGHT) / 2;
		let x = left + ACTIONS_LEFT;
		for (
			const [kind, caption, width, disabled] of [
				[ "buy", copy( "UIIT_STT_BUY" ), 34, !buyable || pen.busy ],
				[ "whisper", copy( "UIIT_PORT_MARKET_SEND_PM" ), 58, !buyable || !row.seller ],
				[ "offer", copy( "UIIT_PORT_MARKET_MAKE_OFFER" ), 76, !buyable || pen.busy ]
			] as const
		) {
			pen.button( `market-row-${kind}:${row.id}`, caption, x, by, width, disabled );
			x += width + 2;
		}
	} );
	// The empty slots keep the table's stripes and rules, so a short page
	// reads as a table and not as a hole; an empty result is one card on a
	// clean ground instead.
	for ( let i = Math.min( rows.length, BROWSE_ROWS ); i < BROWSE_ROWS && rows.length; i++ ) {
		const slot: UiRect = [ left + 1, table[1] + HEADER_HEIGHT + i * ROW_PITCH, LEFT_WIDTH - 2, ROW_PITCH ];
		if ( i % 2 ) pen.frameDraw.rect( pen.frame, { r: slot, color: STRIPE } );
		pen.frameDraw.rect( pen.frame, { r: [ slot[0], slot[1] + slot[3] - 1, slot[2], 1 ], color: LINE } );
	}
	if ( browse && !rows.length ) {
		emptyResult( pen, [ left, table[1] + HEADER_HEIGHT, LEFT_WIDTH, BROWSE_ROWS * ROW_PITCH ] );
	}
	// The footer bar inside the table: the count, the last write's outcome
	// and, when there is more than one, the pages.
	const bar: UiRect = [ table[0] + 1, table[1] + table[3] - FOOTER_HEIGHT, table[2] - 2, FOOTER_HEIGHT - 1 ];
	pen.frameDraw.rect( pen.frame, { r: bar, color: HEADER } );
	pen.frameDraw.rect( pen.frame, { r: [ bar[0], bar[1], bar[2], 1 ], color: EDGE } );
	const total = browse?.total ?? 0;
	pen.text(
		tooltipFormat(
			copy( total === 1 ? "UIIT_PORT_MARKET_LISTING_ONE" : "UIIT_PORT_MARKET_LISTINGS" ),
			marketAmount( total )
		),
		[ bar[0] + 10, bar[1], 160, bar[3] ],
		GOLD
	);
	statusLine( pen, [ bar[0] + 170, bar[1], bar[2] - 2 * 170, bar[3] ] );
	pager(
		pen,
		"market-",
		hud.page - 1,
		Math.max( 1, browse?.pages ?? 1 ),
		bar[0] + bar[2] - 6,
		bar[1] + (bar[3] - BUTTON_HEIGHT) / 2
	);
}

/*
================
sortMark

The sort triangles beside a header: a dim pair while the column does
not sort, a gold one pointing the way it does. Drawn as rows of pixels:
the game font has no arrow glyphs and ifcommon has no up arrow.
================
*/
function sortMark( pen: Pen, x: number, y: number, sort: MarketHudState["sort"] ) {
	const up = sort === "price-asc", down = sort === "price-desc";
	const centre = Math.floor( (SORT_MARK_HEIGHT - SORT_TRIANGLE_ROWS) / 2 );
	if ( !down ) sortTriangle( pen, x, y + (up ? centre : 0), true, up ? GOLD : DIM );
	if ( !up ) {
		sortTriangle( pen, x, y + (down ? centre : SORT_MARK_HEIGHT - SORT_TRIANGLE_ROWS), false, down ? GOLD : DIM );
	}
}

/*
================
sortTriangle
================
*/
function sortTriangle( pen: Pen, x: number, y: number, up: boolean, color: UiQuad["color"] ) {
	for ( let row = 0; row < SORT_TRIANGLE_ROWS; row++ ) {
		const width = 2 * (up ? row : SORT_TRIANGLE_ROWS - 1 - row) + 1;
		pen.frameDraw.rect( pen.frame, {
			r: [ x + SORT_TRIANGLE_ROWS - 1 - (width - 1) / 2, y + row, width, 1 ],
			color
		} );
	}
}

interface FilterMenu {
	readonly name: MarketMenu;
	readonly label: string;
	readonly width: number;
	readonly current: string;
	readonly choices: readonly [string, string][];
}

/*
================
typeMenu

The type dropdown: the weapon types under Weapons, the body armour types
under every other category.
================
*/
function typeMenu( hud: MarketHudState, copy: ( key: string ) => string ): FilterMenu {
	const choices = ( table: FilterMenu["choices"] ) =>
		table.map( ( [value, caption] ) => [ value, copy( caption ) ] as [string, string] );
	if ( hud.category === MARKET_WEAPON_CATEGORY ) {
		return {
			name: "weapon",
			label: copy( "UIIT_STT_WEAPON_TYPE" ),
			width: TYPE_MENU_WIDTH,
			current: hud.weapon,
			choices: choices( WEAPON_CHOICES )
		};
	}
	return {
		name: "armor",
		label: copy( "UIIT_PORT_MARKET_ARMOR_TYPE" ),
		width: TYPE_MENU_WIDTH,
		current: hud.armor,
		choices: choices( ARMOR_CHOICES )
	};
}

/*
================
goldOnlyMarket

Whether the server's rules close the market to Silk.
================
*/
function goldOnlyMarket( view: Pen["view"] ): boolean {
	return view.market?.mine?.rules.goldOnly === true;
}

/*
================
filterMenus

The search line's dropdowns: each one's caption for the current choice,
its place on the line, and its choices as [value, caption].
================
*/
function filterMenus( hud: MarketHudState, copy: ( key: string ) => string, goldOnly: boolean ) {
	const degrees: [string, string][] = [ [ "0", copy( "UIIT_PORT_MARKET_ALL_DEGREES" ) ] ];
	for ( let degree = 1; degree <= MARKET_MAX_DEGREE; degree++ ) {
		degrees.push( [ String( degree ), tooltipFormat( copy( "UIIT_PORT_MARKET_DEGREE_N" ), degree ) ] );
	}
	const menus: FilterMenu[] = [
		{
			name: "degree",
			label: copy( "UIIT_PORT_MARKET_DEGREE" ),
			width: 80,
			current: String( hud.degree ),
			choices: degrees
		},
		{
			name: "race",
			label: copy( "UIIT_CTL_PARTYMATCH_PSEARCH_LIST_RACE" ),
			width: 80,
			current: hud.race,
			choices: [
				[ "", copy( "UIIT_PORT_MARKET_ALL_RACES" ) ],
				[ "ch", copy( "UIO_NEWCHAR_CTL_CHINESE" ) ],
				[ "eu", copy( "UIO_NEWCHAR_CTL_EUROPEAN" ) ]
			]
		},
		{
			name: "rarity",
			label: copy( "UIIT_PORT_MARKET_RARITY" ),
			width: 84,
			current: hud.rarity,
			choices: [
				[ "", copy( "UIIT_PORT_MARKET_ALL_RARITIES" ) ],
				[ "sealed", copy( "UIIT_PORT_MARKET_ANY_SEAL" ) ],
				[ "star", copy( "UIIT_PORT_MARKET_SEAL_OF_STAR" ) ],
				[ "moon", copy( "UIIT_PORT_MARKET_SEAL_OF_MOON" ) ],
				[ "sun", copy( "UIIT_PORT_MARKET_SEAL_OF_SUN" ) ],
				[ "normal", copy( "UIIT_STT_NORMAL" ) ]
			]
		},
		typeMenu( hud, copy ),
		{
			name: "currency",
			label: copy( "UIIT_PORT_MARKET_CURRENCY" ),
			width: 84,
			current: hud.currency,
			choices: goldOnly ? [ [ "", copy( "UIIT_STT_GOLD" ) ] ] : [
				[ "", copy( "UIIT_PORT_MARKET_GOLD_SILK" ) ],
				[ "gold", copy( "UIIT_STT_GOLD" ) ],
				[ "silk", copy( "UIIT_STT_SILKMALL_SILK" ) ]
			]
		},
		{
			name: "sort",
			label: copy( "UIIT_PORT_MARKET_SORT" ),
			width: 84,
			current: hud.sort,
			choices: MARKET_SORT_ORDER.map( sort => [ sort, copy( SORT_CAPTIONS[sort] ) ] as [string, string] )
		}
	];
	let x = QUERY_WIDTH + MENU_GAP;
	return menus.map( menu => {
		const placed = {
			...menu,
			x,
			caption: menu.choices.find( ( [value] ) => value === menu.current )?.[1] ?? menu.choices[0]![1]
		};
		x += menu.width + MENU_GAP;
		return placed;
	} );
}

/*
================
filterMenu

The open dropdown's list under its button, over the listings.
================
*/
function filterMenu( pen: Pen ) {
	const { px, py, view } = pen;
	const menu = filterMenus( view.hud, pen.copy, goldOnlyMarket( view ) ).find( row => row.name === view.hud.menu );
	if ( !menu ) return;
	// The option window's open combo (ui.ts video combos): a black list
	// under the box, the current choice lit, the hovered one lit softer.
	const list: UiRect = [
		px + MARGIN + menu.x,
		py + FILTER_TOP + BUTTON_HEIGHT,
		menu.width,
		menu.choices.length * MENU_ROW
	];
	pen.frameDraw.rect( pen.frame, { r: list, color: [ 0, 0, 0, 1 ] } );
	pen.frame.blocks.push( list );
	menu.choices.forEach( ( [value, caption], i ) => {
		const id = `market-choose:${menu.name}:${value}`;
		const cell: UiRect = [ list[0], list[1] + i * MENU_ROW, list[2], MENU_ROW ];
		const current = value === menu.current;
		if ( current ) pen.frameDraw.rect( pen.frame, { r: cell, color: MENU_CURRENT } );
		else if ( pen.frame.hover === id ) pen.frameDraw.rect( pen.frame, { r: cell, color: MENU_HOVER } );
		pen.text( caption, [ cell[0] + 5, cell[1], cell[2] - 10, MENU_ROW ], current ? GOLD : pen.frame.white );
		pen.frame.controls.push( { id, label: caption, rect: cell, kind: "button", selected: current } );
	} );
}

/*
================
statusLine

The last write's outcome, or that one is on its way.
================
*/
function statusLine( pen: Pen, r: UiRect ) {
	const status = pen.view.hud.status;
	if ( pen.writing ) pen.text( pen.copy( "UIIT_PORT_MARKET_WAITING" ), r, DIM, 1 );
	else if ( status ) pen.text( status.text, r, status.ok ? OK : REFUSED, 1 );
}

/*
================
emptyResult

A search that found nothing: a card in the middle of the rows saying
what was searched for and, when the search line narrows anything, the
one click that clears it. An unnarrowed empty market says so instead.
================
*/
function emptyResult( pen: Pen, rows: UiRect ) {
	const hud = pen.view.hud, copy = pen.copy, narrowed = marketSearchNarrowed( hud );
	const card: UiRect = [
		rows[0] + (rows[2] - EMPTY_CARD_WIDTH) / 2,
		rows[1] + (rows[3] - EMPTY_CARD_HEIGHT) / 2,
		EMPTY_CARD_WIDTH,
		narrowed ? EMPTY_CARD_HEIGHT : EMPTY_CARD_HEIGHT - BUTTON_HEIGHT - 10
	];
	pen.panel( card, EDGE );
	pen.frameDraw.rect( pen.frame, { r: [ card[0] + 1, card[1] + 1, card[2] - 2, 30 ], color: HEADER } );
	pen.text(
		copy( narrowed ? "UIIT_PORT_MARKET_NO_MATCH" : "UIIT_PORT_MARKET_NOTHING_ON_SALE" ),
		[ card[0], card[1] + 6, card[2], 20 ],
		GOLD,
		1
	);
	const query = hud.query.trim();
	pen.text(
		narrowed ?
			query ?
				tooltipFormat( copy( "UIIT_PORT_MARKET_NO_MATCH_QUERY" ), query ) :
				copy( "UIIT_PORT_MARKET_NO_MATCH_FILTERS" ) :
			copy( "UIIT_PORT_MARKET_BE_FIRST" ),
		[ card[0] + 12, card[1] + 38, card[2] - 24, 18 ],
		pen.frame.white,
		1
	);
	if ( !narrowed ) return;
	pen.text(
		copy( "UIIT_PORT_MARKET_NARROW_HINT" ),
		[ card[0] + 12, card[1] + 56, card[2] - 24, 18 ],
		DIM,
		1
	);
	pen.button(
		"market-clear-search",
		copy( "UIIT_PORT_MARKET_CLEAR_SEARCH" ),
		card[0] + (card[2] - CLEAR_SEARCH_WIDTH) / 2,
		card[1] + card[3] - BUTTON_HEIGHT - 10,
		CLEAR_SEARCH_WIDTH,
		pen.busy
	);
}

/*
================
dialogBox

The buy or offer box over the window. A buy names its price; an offer
takes one below the asking price. Both ask where the item goes.
================
*/
function dialogBox( pen: Pen ) {
	const { px, py, view, frame } = pen, dialog = view.hud.dialog!, copy = pen.copy;
	// The window behind the box is shaded; while the box is up its clicks
	// do nothing (market-hud.ts activate).
	if ( frame.gameWindows ) frame.gameWindows.child( frame, "market-dialog" );
	else pen.frameDraw.rect( frame, { r: [ px + 4, py + 30, WIDTH - 8, HEIGHT - 34 ], color: [ 0, 0, 0, .55 ] } );
	const x = px + (WIDTH - DIALOG_WIDTH) / 2, y = py + (HEIGHT - DIALOG_HEIGHT) / 2;
	pen.frameDraw.windowBox( frame, {
		title: copy( dialog.kind === "buy" ? "UIIT_PORT_MARKET_BUY_ITEM" : "UIIT_PORT_MARKET_MAKE_AN_OFFER" ),
		x,
		y,
		width: DIALOG_WIDTH,
		height: DIALOG_HEIGHT,
		tile: WINDOW_TILE
	} );
	const listing = dialog.listing;
	pen.item( "market-item:dialog:" + listing.id, listing.item, [ x + 16, y + 38, 32, 32 ] );
	pen.text( itemCaption( listing.item ), [ x + 56, y + 38, DIALOG_WIDTH - 72, 16 ], GOLD );
	pen.text(
		tooltipFormat(
			copy( dialog.kind === "buy" ? "UIIT_PORT_MARKET_PRICE" : "UIIT_PORT_MARKET_ASKING" ),
			priceText( listing.price, listing.currency )
		),
		[ x + 56, y + 54, DIALOG_WIDTH - 72, 16 ],
		priceColor( listing.currency )
	);
	let ready = true;
	if ( listing.rewardSale ) {
		pen.text( copy( "UIIT_PORT_MARKET_REWARD_LOCK" ), [ x + 56, y + 69, DIALOG_WIDTH - 72, 14 ], GOLD );
	}
	if ( dialog.kind === "offer" ) {
		pen.field(
			"market-offer-price",
			dialog.price,
			[ x + 16, y + (listing.rewardSale ? 83 : 78), DIALOG_WIDTH - 32, 22 ],
			copy( "UIIT_PORT_MARKET_OFFER_PLACEHOLDER" ),
			MARKET_PRICE_DIGITS
		);
		const price = marketPriceValue( dialog.price );
		ready = price >= 1 && price < listing.price;
	} else {
		// Which balance pays, before the buyer commits (#4480): a Silk
		// price draws Earned Silk first, then Silk (#4133).
		if ( !listing.rewardSale ) {
			pen.text(
				copy( listing.currency === "silk" ? "UIIT_PORT_MARKET_PAID_EARNED" : "UIIT_PORT_MARKET_PAID_GOLD" ),
				[ x + 56, y + 70, DIALOG_WIDTH - 72, 14 ],
				DIM
			);
		}
		pen.text(
			copy( listing.rewardSale ? "UIIT_PORT_MARKET_SHARE_STORAGE" : "UIIT_PORT_MARKET_WHERE_GOES" ),
			[
				x + 16,
				y + 88,
				DIALOG_WIDTH - 32,
				20
			],
			DIM
		);
	}
	destinationButtons( pen, "market-dialog-to:", dialog.to, x + 16, y + 106 );
	pen.button(
		"market-dialog-cancel",
		copy( "UIIT_CTL_CANCEL" ),
		x + DIALOG_WIDTH - 172,
		y + DIALOG_HEIGHT - 34,
		76
	);
	pen.button(
		"market-dialog-confirm",
		copy( dialog.kind === "buy" ? "UIIT_STT_BUY" : "UIIT_PORT_MARKET_SEND_OFFER" ),
		x + DIALOG_WIDTH - 92,
		y + DIALOG_HEIGHT - 34,
		76,
		!ready || pen.busy
	);
}
