/*
===========================================================================

merchant.ts - the NPC store window's selection, quote and paging

Presentation state for CIFStore: the authored thirty-slot pages and tabs,
what a click selects (buy, sell, buyback), the quantity editor mode and the
price quote, including honor-priced packages.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { ShopState, ShopOffer, BuybackOffer } from "@/engine/foundation/gameplay/commerce";
import { SHOP_CURRENCY_GOLD, SHOP_CURRENCY_HONOR } from "@/engine/foundation/gameplay/commerce";
import { isMagicCube } from "@/engine/foundation/gameplay/magic-cube";
import type { AuthoredLayout } from "./authored-layout";

// The worn slots that open the inventory (0-12); a bag sale starts after them.
const MERCHANT_EQUIPMENT_SLOTS = 13;
// CGInterface_ShowSystemNotification category 1 (storage) lines the store's
// drop check prints: CANNOT_DEAL_AT_SHOP and CANT_SELL_EQUIPED_ITEM.
export const MERCHANT_NOTICE_CATEGORY = 1;
export const MERCHANT_BAG_BUSY_CODE = 0x3b;
export const MERCHANT_EQUIPPED_CODE = 0x3f;

/*
================
MerchantDrop

An item offered to the store: whether it comes from the player's own
inventory (bag or worn slots), its slot, and whether the store is trading
a transport's goods (interaction lock 0x800, shop.cosGid set).
================
*/
export interface MerchantDrop {
	readonly fromInventory: boolean;
	readonly slot: number;
	readonly transportTrade: boolean;
}

/*
================
merchantDropRefusal

CIFMerchant_ValidateSlotAction (5B2630) by source window: a worn item
(message 0x47) is always refused with {1, 0x3F} (5B27B6); a bag item
(0x46) while the store trades a transport's goods is refused with
{1, 0x3B} (5B2720). Returns the native code, or null when the sale goes on.
================
*/
export function merchantDropRefusal( drop: MerchantDrop ): number | null {
	if ( !drop.fromInventory ) return null;
	if ( drop.slot < MERCHANT_EQUIPMENT_SLOTS ) return MERCHANT_EQUIPPED_CODE;
	return drop.transportTrade ? MERCHANT_BAG_BUSY_CODE : null;
}

/*
================
merchantDialogPage
================
*/
export function merchantDialogPage( layout: AuthoredLayout, confirm: boolean ): AuthoredLayout {
	return Object.fromEntries(
		Object.entries( layout ).filter( ( [name] ) =>
			confirm ?
				name.startsWith( "GDR_MBS_CONFIRM_" ) || name.startsWith( "GDR_ITEMMALL_CONFIRM_" ) :
				name.startsWith( "GDR_MBS_" ) && !name.startsWith( "GDR_MBS_CONFIRM_" )
		)
	);
}

// Modal identity is captured at open, never an array index that can shift after
// a sale/catalogue update. A replacement item cannot inherit an old confirmation.
export type MerchantSelection =
	| {
		readonly kind: "buy";
		readonly cosGid?: number;
		readonly npc: number;
		readonly tab: number;
		readonly slot: number;
		readonly binding: string;
	}
	| {
		readonly kind: "sell";
		readonly cosGid?: number;
		readonly npc: number;
		readonly slot: number;
		readonly binding: string;
		readonly previousQuotes: ShopState["saleQuotes"];
	}
	| { readonly kind: "buyback"; readonly npc: number; readonly id: number; readonly binding: string; };

/*
================
merchantQuantityMode

Active package purchase 6C0540 always focuses the quantity editor.
Sale 5983A0 selects focus by type; buyback 5980F0 restores the whole record.
================
*/
export function merchantQuantityMode(
	kind: MerchantSelection["kind"],
	item: InventoryItem | ShopOffer | BuybackOffer
): "hidden" | "editable" | "readonly" {
	if ( kind === "buyback" ) return "readonly";
	if ( kind === "buy" ) return "editable";
	const reference = "typeFlags" in item ?
		item :
		"maxStack" in item ?
		item.items?.find( row => row.refObjId === item.refObjId ) ??
			item.previews?.find( row => row.refObjId === item.refObjId ) :
		item.item ?? item.preview;
	// Missing reference metadata cannot authorize an editable quantity.
	if ( !reference ) return "readonly";
	if ( (reference.typeFlags & 0x7e) === 0x6c ) return "editable";
	return "readonly";
}

/*
================
merchantBinding
================
*/
export function merchantBinding( item: InventoryItem | ShopOffer | BuybackOffer ): string {
	if ( "slot" in item && "typeFlags" in item ) {
		return JSON.stringify( [
			item.refObjId,
			item.quantity,
			item.plus,
			item.durability,
			item.variance,
			item.magic,
			item.sockets,
			item.typeFlags,
			item.summon,
			item.durationMs,
			item.label,
			item.binding
		] );
	}
	if ( "maxStack" in item ) {
		return JSON.stringify( [
			item.refObjId,
			item.price,
			item.maxStack,
			item.purchaseLimit,
			item.contents,
			item.resale,
			item.currency,
			item.prices
		] );
	}
	return JSON.stringify( [ item.refObjId, item.price, item.quantity, item.plus ] );
}

/*
================
merchantSelection
================
*/
export function merchantSelection(
	kind: "buy" | "sell" | "buyback",
	index: number,
	shop: ShopState,
	inventory: readonly InventoryItem[]
): MerchantSelection | null {
	if ( kind === "buy" ) {
		const item = shop.offers[index];
		return item ?
			{
				kind,
				cosGid: shop.cosGid,
				npc: shop.npc,
				tab: item.tab,
				slot: item.slot,
				binding: merchantBinding( item )
			} :
			null;
	}
	if ( kind === "sell" ) {
		const item = inventory.find( i => i.slot === index );
		return item && item.slot >= (shop.cosGid ? 0 : MERCHANT_EQUIPMENT_SLOTS) ?
			{
				kind,
				cosGid: shop.cosGid,
				npc: shop.npc,
				slot: item.slot,
				binding: merchantBinding( item ),
				previousQuotes: shop.saleQuotes
			} :
			null;
	}
	const item = shop.buyback?.[index];
	return item ? { kind, npc: shop.npc, id: item.id, binding: merchantBinding( item ) } : null;
}

/*
================
merchantSaleQuantity

Bag stack count for a merchant sell. A Magic Cube's InventoryItem.quantity
is StoredItemCount (CSOItem Data), not the bag stack; the server quotes and
commits an empty cube as Quantity 1. A non-empty cube is not sellable
(UIIT_STT_MAGIC_CUBE_STORE_SELL_ERROR) — return 0 so the quote stays invalid.
================
*/
export function merchantSaleQuantity( item: InventoryItem ): number {
	if ( !isMagicCube( item.typeFlags ) ) return item.quantity;
	return item.quantity === 0 ? 1 : 0;
}

/*
================
merchantQuote
================
*/
export function merchantQuote(
	selection: MerchantSelection | null,
	shop: ShopState | undefined,
	inventory: readonly InventoryItem[],
	draft: string,
	gold: string | undefined
) {
	if ( !selection || !shop || shop.error || shop.npc !== selection.npc ) return null;
	if ( selection.kind !== "buyback" && (selection.cosGid ?? 0) !== (shop.cosGid ?? 0) ) return null;
	const item = selection.kind === "buy" ?
		shop.offers.find( i => i.tab === selection.tab && i.slot === selection.slot ) :
		selection.kind === "sell" ?
		inventory.find( i => i.slot === selection.slot ) :
		shop.buyback?.find( i => i.id === selection.id );
	if ( !item || merchantBinding( item ) !== selection.binding ) return null;
	const maximum = selection.kind === "buy" ?
		("maxStack" in item ? item.purchaseLimit ?? item.maxStack : 1) :
		selection.kind === "sell" && "typeFlags" in item ?
		merchantSaleQuantity( item ) :
		"quantity" in item ?
		item.quantity :
		1;
	const quantity = selection.kind === "buyback" ? maximum : /^\d{1,5}$/.test( draft ) ? Number( draft ) : 0;
	// No frame between click and worker acknowledgement may reuse a previous
	// quote. Only the inventory owner replaces this array on a catalogue reply.
	const sale = selection.kind === "sell" && shop.saleQuotes !== selection.previousQuotes ?
		shop.saleQuotes?.find( q =>
			q.slot === selection.slot && (q.cosGid ?? 0) === (selection.cosGid ?? 0) && q.refObjId === item.refObjId &&
			q.quantity === maximum
		) :
		undefined;
	const unit = selection.kind === "sell" ? sale?.price : "price" in item ? item.price : undefined;
	const quotedTotal = sale?.totals?.[quantity - 1];
	const total = sale?.totals ?
		(quotedTotal === undefined ? null : BigInt( quotedTotal )) :
		unit === undefined ?
		null :
		BigInt( unit ) * BigInt( selection.kind === "buyback" ? 1 : quantity );
	// Natively the client holds no honor balance; the server answers a
	// short one with the native UIIT_MSG_TC_LACK_HONOR_POINT refusal. The
	// Devil's Spirit goods price in honor since the #5860 fold, so they
	// take this same road. Port-only (SRO_ACTIVITY_HONOR): a shop that
	// sends the Activity Honor balance lets the client refuse a short buy
	// first (merchantHonorAffordable).
	const honor = "currency" in item && item.currency === SHOP_CURRENCY_HONOR;
	const affordable = (honor || gold !== undefined && total !== null && total <= BigInt( gold )) &&
		merchantHonorAffordable( item, quantity, shop?.honorPoints );
	const valid = quantity >= 1 && quantity <= maximum && total !== null && total <= 0x7fffffffffffffffn &&
		(selection.kind === "sell" || affordable);
	return {
		item,
		quantity,
		maximum,
		total,
		valid,
		...(sale?.disposal ? { disposal: sale.disposal, retire: sale.retire } : {}),
		quantityMode: merchantQuantityMode( selection.kind, item )
	};
}

/*
================
merchantHonorAffordable

Whether the Activity Honor balance the shop sent covers an offer's honor
price for quantity packages (port-only, SRO_ACTIVITY_HONOR): the honor row
of a gold-and-honor package (the Honor Shop's arms) or the single price of
an honor-only offer (the Devil's Spirit goods since the #5860 fold), so
both refuse a short buy the same way. Without a balance (natively) the
server alone decides, with the native UIIT_MSG_TC_LACK_HONOR_POINT
refusal, so this never refuses. The server's commerce.Offer.HonorAmount
names the same two shapes: a new way to price a good in honor teaches
both, so every honor good refuses a short buy alike.
================
*/
export function merchantHonorAffordable(
	item: ShopOffer | BuybackOffer | InventoryItem,
	quantity: number,
	honorPoints: number | undefined
): boolean {
	if ( honorPoints === undefined || !("price" in item) ) return true;
	const row = "prices" in item ? item.prices?.find( price => price.currency === SHOP_CURRENCY_HONOR ) : undefined;
	const amount = row ?
		row.amount :
		"currency" in item && item.currency === SHOP_CURRENCY_HONOR ?
		item.price :
		undefined;
	if ( amount === undefined ) return true;
	return BigInt( amount ) * BigInt( quantity ) <= BigInt( honorPoints );
}

// MERCHANT_PRICE_ROW_STEP is the height of one currency row in the package
// purchase confirm (CIFItemMallConfirmBuy's slot, as the item mall stacks it).
export const MERCHANT_PRICE_ROW_STEP = 22;

/*
================
MerchantPriceRow

One currency the purchase confirm prices: its amount for the quoted
quantity and the currency (SHOP_CURRENCY_*).
================
*/
export interface MerchantPriceRow {
	readonly currency: number;
	readonly amount: bigint;
}

/*
================
merchantPriceRows

The purchase confirm's currency rows, one per price the package carries,
in the server's payment order (gold first, honor after): a package sold
for gold and honor reads "Price 27000000 Gold" over "1000 HP". The
first row keeps the quoted total (which carries the merchant's tax); the
others are their authored amount times the quantity. A single-price
offer has one row in its own currency.

Port-only, not native: the rows above list only under Activity Honor
(everyCurrency, SRO_ACTIVITY_HONOR published at world entry). Off keeps
the native confirm: one row, the quoted total, in gold's word.
================
*/
export function merchantPriceRows(
	item: ShopOffer | BuybackOffer | InventoryItem | undefined,
	quantity: number,
	total: bigint | null,
	everyCurrency: boolean
): readonly MerchantPriceRow[] {
	if ( !item || total === null ) return [];
	if ( !everyCurrency ) return [ { currency: SHOP_CURRENCY_GOLD, amount: total } ];
	const currency = "currency" in item && item.currency !== undefined ? item.currency : SHOP_CURRENCY_GOLD;
	const prices = "prices" in item ? item.prices : undefined;
	if ( !prices || prices.length < 2 ) return [ { currency, amount: total } ];
	return prices.map( ( price, index ) => ({
		currency: price.currency,
		amount: index === 0 ? total : BigInt( price.amount ) * BigInt( quantity )
	}) );
}

/*
================
merchantPriceLabel

The unit a confirm row names: the native gold word, "HP" (honor points)
for an honor price - the unit cell is sized for "Gold", so a longer word
ends in an ellipsis (port-only label; the native tooltip spells honor
out in a full line, not a unit) - and gold's word for any other currency
as before.
================
*/
export function merchantPriceLabel( currency: number, goldWord: string ): string {
	return currency === SHOP_CURRENCY_HONOR ? MERCHANT_HONOR_UNIT : goldWord;
}

// MERCHANT_HONOR_UNIT is the honor row's unit in the purchase confirm.
const MERCHANT_HONOR_UNIT = "HP";

/*
================
merchantPage

Authored store: thirty fixed slots (6 x 5). Sparse wire slots stay sparse.
Tabs come from authored tab metadata, including empty tabs, not offer order.
================
*/
export function merchantPage( shop: ShopState | undefined, tab: number, page: number, branchTabs?: readonly number[] ) {
	const tabs = (shop?.tabs?.map( t => t.index ) ?? [ ...new Set( shop?.offers.map( i => i.tab ) ?? [] ) ]).filter(
		index => !branchTabs || branchTabs.includes( index )
	);
	const selected = tabs.includes( tab ) ? tab : tabs[0] ?? 0;
	const offers = (shop?.offers ?? []).map( ( item, index ) => ({ item, index }) ).filter( r =>
		r.item.tab === selected
	);
	const pages = Math.max( 1, Math.ceil( (Math.max( -1, ...offers.map( r => r.item.slot ) ) + 1) / 30 ) );
	const current = Math.max( 0, Math.min( pages - 1, page ) );
	return {
		tabs,
		tab: selected,
		page: current,
		pages,
		slots: Array.from( { length: 30 }, ( _, i ) => offers.find( r => r.item.slot === current * 30 + i ) )
	};
}

/*
================
merchantCommand

Container identity is captured with the quote, so a replaced transport cannot
inherit a pending buy or sell confirmation.
================
*/
export function merchantCommand( selection: MerchantSelection, quantity: number, disposal?: string ) {
	if ( selection.kind === "buyback" ) return { kind: "shop-buyback" as const, id: selection.id };
	if ( selection.kind === "buy" ) {
		return selection.cosGid ?
			{
				kind: "cos-shop-buy" as const,
				gid: selection.cosGid,
				tab: selection.tab,
				slot: selection.slot,
				quantity
			} :
			{ kind: "shop-buy" as const, tab: selection.tab, slot: selection.slot, quantity };
	}
	return selection.cosGid ?
		{ kind: "cos-shop-sell" as const, gid: selection.cosGid, slot: selection.slot, quantity } :
		{ kind: "shop-sell" as const, slot: selection.slot, quantity, ...(disposal ? { disposal } : {}) };
}

/*
================
merchantRows
================
*/
export function merchantRows( game: import("@/engine/contracts/ui").UiView["gameplay"] | undefined ) {
	return game?.shop?.cosGid ?
		game.cosRecords?.find( record => record.gid === game.shop?.cosGid )?.inventory ?? [] :
		game?.inventory ?? [];
}
