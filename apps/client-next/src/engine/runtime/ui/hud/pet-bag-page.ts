/*
===========================================================================

pet-bag-page.ts - draws the pet window's bag page

CIFCOSInventory (resinfo ifcosinventory.txt): a page of twenty-eight cells,
the pet's name and the page arrows, and for a transport the cargo's cost,
its trade stars and the sell-all button. ui.ts keeps the open page and the
picked cell and takes the clicks.

===========================================================================
*/
import type { CosRecord, GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import {
	cargoBuyTotal,
	COS_TRADE_LEVEL,
	COS_TRADE_SELL_ALL,
	COS_TRADE_STAR_FIRST,
	COS_TRADE_STAR_LAST,
	COS_TRADE_TOTAL,
	cosCargoRows,
	sellAllEnabled,
	tradeProgressLine,
	tradeStarCount,
	tradeStarTint
} from "@/engine/foundation/gameplay/cos-trade-info";
import type { AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { COS_CLASS_TRANSPORT, cosClass } from "@/engine/foundation/ui/cos-command";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext } from "./hud-view";

const PAGE_SLOTS = 28;
const COLUMNS = 7;
const CELL_LEFT = 41;
const CELL_TOP = 59;
const CELL_PITCH = 36;
const CELL_SIZE = 32;
const NAME_CONTROL = "GDR_COS_INVENTORY_NAME";
const NAME_ID = 6;
const SPIN_ID = 17;
const STARS = Array.from(
	{ length: COS_TRADE_STAR_LAST - COS_TRADE_STAR_FIRST + 1 },
	( _, i ) => COS_TRADE_STAR_FIRST + i
);
// 6A9420 creates TradeInfo, the page's second section, for a transport only.
const TRADE_SECTION = 1;
// The distance to the next star, one line under the trade level.
const PROGRESS_DROP = 14;
const PROGRESS_SIZE = [ 240, 12 ] as const;

export interface PetBagPaint extends
	Pick<
		AuthoredControlPaint,
		"nativePage" | "authoredText" | "authoredImage" | "authoredLabeledButton" | "image" | "nativeSpin"
	> {
	nativeItem(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { id: string; item: InventoryItem | undefined; r: UiRect; disabled: boolean; selected?: boolean; }
	): void;
}

/*
================
PetBagView

One frame of the page at the window's page origin ox, oy. picked is the
chosen cell's slot, blocked the art of a cell past the bag's size, and
selling whether a transport's sale is still on its way.
================
*/
export interface PetBagView {
	readonly page: AuthoredLayout;
	readonly ox: number;
	readonly oy: number;
	readonly game: GameplayState | null | undefined;
	readonly record: CosRecord | undefined;
	readonly bagPage: number;
	readonly picked: number;
	readonly blocked: string;
	readonly itemSlots: HudItemSlotContext;
	readonly selling: boolean;
	readonly busy: boolean;
}

/*
================
drawCell

INFERENCE: a cell past the bag's capacity (a 99-slot transport's last page)
shows the pet folder's pt_block, as the player bag's cells past its size do;
it stays a disabled control so a drop there is refused.
================
*/
function drawCell( frame: UiAuthoredFrame, draw: PetBagPaint, view: PetBagView, cell: { slot: number; r: UiRect; } ) {
	const { record, itemSlots } = view, { slot, r } = cell, id = "cos-slot:" + slot;
	if ( slot >= (record?.status ?? 0) ) {
		draw.image( frame, { r, path: view.blocked } );
		draw.nativeItem( frame, itemSlots, { id, item: undefined, r, disabled: true } );
		return;
	}
	draw.nativeItem( frame, itemSlots, {
		id,
		item: record?.inventory?.find( row => row.slot === slot ),
		r,
		disabled: view.busy,
		selected: slot === view.picked
	} );
}

/*
================
drawTradeInfo
================
*/
function drawTradeInfo( frame: UiAuthoredFrame, draw: PetBagPaint, view: PetBagView, record: CosRecord ) {
	const { ox, oy, game } = view, nodes = Object.values( view.page );
	const node = ( id: number ) => nodes.find( n => n.id === id );
	const rows = cosCargoRows( record.inventory ?? [] );
	const total = node( COS_TRADE_TOTAL ), level = node( COS_TRADE_LEVEL ), sell = node( COS_TRADE_SELL_ALL );
	// 6A8240: the cargo's cost at its buy prices.
	if ( total ) draw.authoredText( frame, { node: total, ox, oy, value: cargoBuyTotal( rows ) } );
	// 6A7DD0: the server's trade level, every star tinted by the count.
	const count = tradeStarCount( game?.tradeStars ?? 0 ), tint = tradeStarTint( count );
	for ( const star of STARS.slice( 0, count ).map( node ) ) {
		if ( star ) draw.authoredImage( frame, { node: star, ox, oy, path: star.texture, fraction: 1, tint } );
	}
	// Port-only (#3163): the distance to the next star, in stacks of the goods
	// in front of the player: the picked cargo row, else the first stocked one.
	// Nothing without the server's published answer.
	const stocked = rows.filter( row => row.quantity > 0 );
	const front = stocked.find( row => row.slot === view.picked ) ?? stocked[0];
	const line = tradeProgressLine( game?.tradeProgress, front ? front.price * front.maxStack : 0 );
	if ( level && line ) {
		const rect: UiRect = [ level.rect[0], level.rect[1] + PROGRESS_DROP, ...PROGRESS_SIZE ];
		draw.authoredText( frame, { node: { ...level, rect }, ox, oy, value: line } );
	}
	if ( !sell ) return;
	const offered = { busy: view.busy, specialTradeOpen: game?.shop?.cosGid === record.gid, rows };
	draw.authoredLabeledButton( frame, {
		node: sell,
		ox,
		oy,
		id: "cos-allsell",
		caption: frame.copy( sell.text ),
		disabled: view.selling || !sellAllEnabled( offered )
	} );
}

/*
================
drawPetBagPage

Returns the page shown: a smaller bag has fewer.
================
*/
export function drawPetBagPage( frame: UiAuthoredFrame, draw: PetBagPaint, view: PetBagView ): number {
	const { page, ox, oy, record } = view, nodes = Object.values( page );
	const transport = !!record && cosClass( record.band ) === COS_CLASS_TRANSPORT;
	const pages = Math.max( 1, Math.ceil( (record?.status ?? 0) / PAGE_SLOTS ) );
	const shown = Math.min( view.bagPage, pages - 1 );
	const name = page[NAME_CONTROL] ?? nodes.find( n => n.id === NAME_ID ), spin = nodes.find( n => n.id === SPIN_ID );
	// A transport's stars and sell-all button are drawn below with their state.
	const exclude = transport ?
		[ ...STARS, COS_TRADE_SELL_ALL ] :
		nodes.filter( n => n.creationSection === TRADE_SECTION ).map( n => n.id );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude } );
	for ( let i = 0; i < PAGE_SLOTS; i++ ) {
		const x = ox + CELL_LEFT + (i % COLUMNS) * CELL_PITCH,
			y = oy + CELL_TOP + Math.floor( i / COLUMNS ) * CELL_PITCH;
		drawCell( frame, draw, view, { slot: shown * PAGE_SLOTS + i, r: [ x, y, CELL_SIZE, CELL_SIZE ] } );
	}
	if ( name ) draw.authoredText( frame, { node: name, ox, oy, value: record?.name ?? "" } );
	if ( spin ) {
		draw.nativeSpin( frame, {
			node: spin,
			px: ox,
			py: oy,
			previous: "cos-prev",
			next: "cos-next",
			page: shown,
			pages,
			keepsCarry: true
		} );
	}
	if ( transport ) drawTradeInfo( frame, draw, view, record );
	return shown;
}
