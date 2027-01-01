/*
===========================================================================

commerce.ts - NPC shop, sale and buyback wire projections

Decodes the shop catalogue and item references the server publishes as
JSON, the native 0xB06D sale results (09, and 14 with a COS GID), and the
buyback ledger. Pure decoders: the inventory owner applies their results.

===========================================================================
*/
import { itemTooltipReference, type ItemTooltipReference } from "./item-tooltip-reference";
import { decodeJsonEnvelope } from "./json-envelope";
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { ITEM_MOVE_RESPONSE_OPCODE } from "@/engine/contracts/opcodes";
import { viewOf } from "@/engine/foundation/binary/byte-view";
import { bodyReference } from "./inventory-item";
import { isMagicCube } from "./magic-cube";

// Port-only: the most fortresses a shop answer names, and the widest rate a
// holder may set, in percent (fortress-tax-hud.ts, the server's own limit).
const MAX_TAXED_TOWNS = 16, MAX_TOWN_TAX = 20;

/*
================
saleResult

v1.150 697e80 / 759a30: native result 09, and 14 with a leading COS GID.
The trailing byte is retained without inventing a buyback-slot interpretation.
================
*/
export function saleResult( opcode: number, p: Uint8Array ) {
	if ( opcode !== ITEM_MOVE_RESPONSE_OPCODE || p[0] !== 1 || (p[1] !== 9 && p[1] !== 20) ) return null;
	const cos = p[1] === 20, offset = cos ? 6 : 2;
	if ( p.length !== offset + 8 ) throw Error( "Invalid sale result" );
	const v = viewOf( p ),
		cosGid = cos ? v.getUint32( 2, true ) : undefined,
		slot = p[offset]!,
		quantity = v.getUint16( offset + 1, true ),
		context = v.getUint32( offset + 3, true );
	if ( !quantity || cos && !cosGid ) throw Error( "Invalid sale identity or quantity" );
	return { cosGid, slot, quantity, context, tag: p[offset + 7]! };
}

/*
================
soldInventory

Remove sold units from a bag projection. A Magic Cube's quantity field is
StoredItemCount (0 when empty), not the bag stack; the server always sells
the cube as Quantity 1 and the whole row leaves the bag.
================
*/
export function soldInventory(
	items: readonly InventoryItem[],
	slot: number,
	quantity: number
): readonly InventoryItem[] {
	const item = items.find( row => row.slot === slot );
	if ( !item || !Number.isInteger( quantity ) || quantity < 1 ) {
		throw Error( "Stale sale result" );
	}
	if ( isMagicCube( item.typeFlags ) ) {
		if ( quantity !== 1 ) throw Error( "Stale sale result" );
		return items.filter( row => row.slot !== slot );
	}
	if ( quantity > item.quantity ) throw Error( "Stale sale result" );
	return items.flatMap( row =>
		row.slot !== slot ? [ row ] : quantity === row.quantity ? [] : [ { ...row, quantity: row.quantity - quantity } ]
	);
}

export interface CommercePreview {
	readonly refObjId: number;
	readonly typeFlags: number;
	readonly name: string;
	readonly body: readonly number[];
}
// refpricepolicyofitem payment types an NPC shop takes: gold, the guild
// store's guild points and Training Camp honor. Each is the bit 1 << index
// of the native payment index 5592B0 walks (0 gold, 3 GP, 5 honor).
export const SHOP_CURRENCY_GOLD = 1;
export const SHOP_CURRENCY_GUILD_POINT = 8;
export const SHOP_CURRENCY_HONOR = 32;
// Kind 64 was the port-only Devil's Spirit token balance; it folded into
// honor (#5860): the server prices those goods in honor and sends no
// token balance or token offers, so no client kind names it.
// Port-only, not native to v1.150 (#3910, the shard's SRO_BATTLE_ARENA): the
// arena coin store's coin row (the v1.696 store's payment device 1024,
// ITEM_ETC_ARENA_COIN; the server's PaymentArenaCoin bit). Only the store's
// own offers carry it, beside their gold row.
export const SHOP_CURRENCY_ARENA_COIN = 128;
// The most price rows a package can carry: one per native currency above,
// and the arena coin row.
const SHOP_PRICE_ROWS_MAX = 4;

/*
================
ShopPrice

One price row of a package: its payment bit and amount. A package priced in
two currencies (an honor store or guild store good: gold and honor, or gold
and guild points) carries every row, in payment order, and the purchase
charges them all (v1.188 CShopApp_CheckPurchasePayment 617360).
================
*/
export interface ShopPrice {
	readonly currency: number;
	readonly amount: string;
}
export interface ShopOffer {
	readonly resale?: string;
	readonly purchaseLimit?: number;
	readonly previews?: readonly CommercePreview[];
	readonly items?: readonly InventoryItem[];
	readonly icon?: string;
	readonly contents?: readonly {
		readonly refObjId: number;
		readonly name: string;
		readonly quantity: number;
		readonly plus: number;
	}[];
	readonly tab: number;
	readonly slot: number;
	readonly refObjId: number;
	readonly name: string;
	readonly price: string;
	readonly currency?: number;
	// Every price row when the package has more than one; price and currency
	// then repeat its first row.
	readonly prices?: readonly ShopPrice[];
	readonly maxStack: number;
}
export interface BuybackOffer {
	readonly preview?: CommercePreview;
	readonly item?: InventoryItem;
	readonly icon?: string;
	readonly index: number;
	readonly id: number;
	readonly refObjId: number;
	readonly name: string;
	readonly quantity: number;
	readonly price: string;
	readonly plus: number;
}
export interface ShopState {
	readonly cosGid?: number;
	// Port-only: the towns whose specialty shops tax this character now, in
	// signed percent, and whether the tax is taken from the profit alone.
	readonly townTaxes?: readonly { readonly fortressId: number; readonly rate: number; }[];
	readonly taxOnProfit?: boolean;
	readonly saleQuotes?: readonly {
		readonly cosGid?: number;
		readonly totals?: readonly string[];
		// Port-only (server tradetax_notice.go): the price before the tax and
		// the tax for the same amounts, while a town tax is taken.
		readonly prices?: readonly string[];
		readonly taxes?: readonly string[];
		readonly noBuyback?: boolean;
		readonly disposal?: string;
		readonly retire?: boolean;
		readonly slot: number;
		readonly refObjId: number;
		readonly quantity: number;
		readonly price: string;
	}[];
	readonly tabs?: readonly { readonly index: number; readonly labelSymbol: string; }[];
	readonly buyback?: readonly BuybackOffer[];
	// The open page is the specialty-goods page: the catalogue's goods are
	// trade goods. Derived where the catalogue lands (inventory.ts); the
	// sell-end notice tests it before closing the shop (75113D).
	readonly specialty?: boolean;
	readonly npc: number;
	readonly name: string;
	readonly offers: readonly ShopOffer[];
	readonly error?: string;
	// The Devil's Spirit goods ride the ordinary offers in honor since
	// the #5860 fold. Port-only (SRO_ACTIVITY_HONOR): a shop with an
	// honor-priced offer sends the buyer's Activity Honor balance.
	readonly honorPoints?: number;
}

/*
================
liveShopTransport

The specialty shop buys into the transport the player has out when the
buy happens: the native buy handler reads the active COS record then
(830410 at 567824, a class byte of 1 composing the COS buy, 0x13 at
699B61), never one captured when the shop opened. So while a specialty
page is open the shop's COS follows the summoned transport, or none;
any other page keeps what the shop answer carried.
================
*/
export function liveShopTransport<T extends ShopState>( shop: T, transportGid: number | undefined ): T {
	if ( !shop.specialty || shop.cosGid === transportGid ) return shop;
	return { ...shop, cosGid: transportGid };
}

/*
================
commerceJson
================
*/
export function commerceJson( p: Uint8Array ): Record<string, unknown> {
	if ( p.length > 1048576 ) throw Error( "Oversized commerce response" );
	const r = decodeJsonEnvelope( p ) as Record<string, unknown> | null;
	if ( !r || typeof r !== "object" || Array.isArray( r ) || r.version !== 1 ) {
		throw Error( "Unsupported commerce response" );
	}
	return r;
}

/*
================
commerceInteger
================
*/
export function commerceInteger( n: unknown, max = 0xffffffff, min = 0 ): number {
	if ( typeof n !== "number" || !Number.isInteger( n ) || n < min || n > max ) {
		throw Error( "Invalid commerce integer" );
	}
	return n;
}

/*
================
commerceGold
================
*/
function commerceGold( value: unknown ): boolean {
	return typeof value === "string" && /^\d{1,19}$/.test( value ) && BigInt( value ) <= 0x7fffffffffffffffn;
}

/*
================
signedGold
================
*/
function signedGold( value: unknown ): boolean {
	return typeof value === "string" && commerceGold( value.replace( /^-/, "" ) );
}

/*
================
townTaxRows

Port-only: each fortress once, with a rate in the range a holder may set.
================
*/
function townTaxRows( value: unknown ) {
	if ( !Array.isArray( value ) || value.length > MAX_TAXED_TOWNS ) throw Error( "Invalid town taxes" );
	const seen = new Set<number>();
	for ( const row of value ) {
		if ( !row || typeof row !== "object" ) throw Error( "Invalid town tax" );
		seen.add( commerceInteger( row.fortressId, 0xffffffff, 1 ) );
		commerceInteger( row.rate, MAX_TOWN_TAX, -MAX_TOWN_TAX );
	}
	if ( seen.size !== value.length ) throw Error( "Duplicate town tax" );
}

/*
================
saleTaxColumns

Port-only: a taxed quote carries the price and the tax for every amount its
totals answer, or neither.
================
*/
function saleTaxColumns( quote: { totals?: unknown; prices?: unknown; taxes?: unknown; } ) {
	const { totals, prices, taxes } = quote;
	if ( prices === undefined && taxes === undefined ) return;
	if (
		!Array.isArray( totals ) || !Array.isArray( prices ) || !Array.isArray( taxes ) ||
		prices.length !== totals.length || taxes.length !== totals.length ||
		!prices.every( commerceGold ) || !taxes.every( signedGold )
	) throw Error( "Invalid sale tax" );
}

/*
================
shopCurrency
================
*/
function shopCurrency( value: unknown, arenaStore: boolean ) {
	return value === SHOP_CURRENCY_GOLD || value === SHOP_CURRENCY_GUILD_POINT || value === SHOP_CURRENCY_HONOR ||
		arenaStore && value === SHOP_CURRENCY_ARENA_COIN;
}

/*
================
shopPrices

A package's price rows: two or more known currencies, each once, in payment
order, the first matching the offer's own price and currency.
================
*/
function shopPrices( value: unknown, currency: number, price: string, arenaStore = false ) {
	if ( !Array.isArray( value ) || value.length < 2 || value.length > SHOP_PRICE_ROWS_MAX ) {
		throw Error( "Invalid shop price list" );
	}
	let previous = 0;
	for ( const row of value ) {
		if (
			!row || typeof row !== "object" || !shopCurrency( row.currency, arenaStore ) || row.currency <= previous ||
			!commerceGold( row.amount )
		) throw Error( "Invalid shop price row" );
		previous = row.currency;
	}
	if ( value[0].currency !== currency || value[0].amount !== price ) throw Error( "Mismatched shop price list" );
}

/*
================
shopCatalog
================
*/
export function shopCatalog( p: Uint8Array, arenaStore = false ): ShopState {
	const r = commerceJson( p );
	commerceInteger( r.npc, 0xffffffff, 1 );
	// Port-only (#3910, the shard's SRO_BATTLE_ARENA): the arena coin store's
	// goods travel apart from the stock, because a
	// client built before them refuses their coin row. With the arena off they
	// are dropped unread and the shop is the native stock; on, each must
	// carry a coin row and joins the stock, whose checks then cover it.
	if ( r.arenaOffers !== undefined ) {
		if ( arenaStore ) {
			if ( !Array.isArray( r.arenaOffers ) || !Array.isArray( r.offers ) ) throw Error( "Invalid arena offers" );
			for ( const row of r.arenaOffers ) {
				if ( !row || typeof row !== "object" || !Array.isArray( row.prices ) ) {
					throw Error( "Invalid arena offer" );
				}
				let coinPriced = false;
				for ( const price of row.prices as { currency?: unknown; }[] ) {
					if ( price?.currency === SHOP_CURRENCY_ARENA_COIN ) coinPriced = true;
				}
				if ( !coinPriced ) throw Error( "Invalid arena offer" );
			}
			r.offers = [ ...r.offers, ...r.arenaOffers ];
		}
		delete r.arenaOffers;
	}
	if (
		typeof r.name !== "string" || r.name.length > 256 ||
		r.error !== undefined && (typeof r.error !== "string" || r.error.length > 256) || !Array.isArray( r.offers ) ||
		r.offers.length > 65536
	) throw Error( "Invalid shop catalogue" );
	const seen = new Set<string>();
	for ( const row of r.offers ) {
		if ( !row || typeof row !== "object" ) throw Error( "Invalid shop offer" );
		commerceInteger( row.tab, 255 );
		commerceInteger( row.slot, 255 );
		commerceInteger( row.refObjId, 0xffffffff, 1 );
		commerceInteger( row.maxStack, 65535, 1 );
		if ( row.resale !== undefined && row.resale !== "variable" && !commerceGold( row.resale ) ) {
			throw Error( "Invalid NPC resale" );
		}
		if ( row.purchaseLimit !== undefined ) commerceInteger( row.purchaseLimit, 65535, 1 );
		if ( typeof row.name !== "string" || row.name.length > 256 || !commerceGold( row.price ) ) {
			throw Error( "Invalid shop price" );
		}
		if (
			row.currency !== undefined && row.currency !== SHOP_CURRENCY_GOLD && row.currency !== SHOP_CURRENCY_HONOR
		) throw Error( "Invalid shop currency" );
		if ( row.prices !== undefined ) {
			shopPrices( row.prices, row.currency ?? SHOP_CURRENCY_GOLD, row.price, arenaStore );
		}
		if ( row.contents !== undefined ) {
			if ( !Array.isArray( row.contents ) || row.contents.length > 96 ) throw Error( "Invalid package contents" );
			for ( const item of row.contents ) {
				if ( !item || typeof item !== "object" || typeof item.name !== "string" || item.name.length > 256 ) {
					throw Error( "Invalid package item" );
				}
				commerceInteger( item.refObjId, 0xffffffff, 1 );
				commerceInteger( item.quantity, 65535, 1 );
				commerceInteger( item.plus, 255 );
			}
		}
		if ( row.previews !== undefined ) {
			if ( !Array.isArray( row.previews ) || row.previews.length > 96 ) throw Error( "Invalid shop previews" );
			for ( const preview of row.previews ) commercePreview( preview );
			if ( !row.previews.length || row.previews[0].refObjId !== row.refObjId ) {
				throw Error( "Mismatched shop preview" );
			}
		}
		const key = row.tab + ":" + row.slot;
		if ( seen.has( key ) ) throw Error( "Duplicate shop offer" );
		seen.add( key );
	}
	if ( r.tabs !== undefined ) {
		if ( !Array.isArray( r.tabs ) || r.tabs.length > 256 ) throw Error( "Invalid shop tabs" );
		const seenTabs = new Set<number>();
		for ( const tab of r.tabs ) {
			if (
				!tab || typeof tab !== "object" || typeof tab.labelSymbol !== "string" || tab.labelSymbol.length > 256
			) throw Error( "Invalid shop tab" );
			const index = commerceInteger( tab.index, 255 );
			if ( seenTabs.has( index ) ) throw Error( "Duplicate shop tab" );
			seenTabs.add( index );
		}
	}
	if ( r.cosGid !== undefined ) commerceInteger( r.cosGid, 0xffffffff, 1 );
	if ( r.townTaxes !== undefined ) townTaxRows( r.townTaxes );
	if ( r.taxOnProfit !== undefined && r.taxOnProfit !== true ) throw Error( "Invalid tax rule" );
	if ( r.honorPoints !== undefined ) commerceInteger( r.honorPoints, Number.MAX_SAFE_INTEGER );
	if ( r.buyback !== undefined && r.buyback !== null ) buybackEntries( r.buyback );
	if ( r.saleQuotes !== undefined && r.saleQuotes !== null ) {
		if ( !Array.isArray( r.saleQuotes ) || r.saleQuotes.length > 256 ) throw Error( "Invalid sale quotes" );
		const slots = new Set<string>();
		for ( const q of r.saleQuotes ) {
			if ( !q || typeof q !== "object" ) throw Error( "Invalid sale quote" );
			if (
				q.disposal !== undefined &&
				(typeof q.disposal !== "string" || !/^[1-9][0-9]{0,19}$/.test( q.disposal ) ||
					BigInt( q.disposal ) > 0xffffffffffffffffn || !q.noBuyback || q.price !== "0" || q.cosGid ||
					q.totals)
			) throw Error( "Invalid disposal quote" );
			if ( q.retire !== undefined && (q.retire !== true || !q.disposal) ) {
				throw Error( "Invalid retirement quote" );
			}
			if ( q.noBuyback !== undefined && typeof q.noBuyback !== "boolean" ) {
				throw Error( "Invalid buyback policy" );
			}
			const cos = q.cosGid === undefined ? 0 : commerceInteger( q.cosGid, 0xffffffff, 1 );
			const slot = commerceInteger( q.slot, 255, cos ? 0 : 13 );
			const key = `${cos}:${slot}`;
			commerceInteger( q.refObjId, 0xffffffff, 1 );
			commerceInteger( q.quantity, 65535, 1 );
			if (
				q.totals !== undefined && (!Array.isArray( q.totals ) || q.totals.length !== q.quantity ||
					q.totals.length > 40)
			) throw Error( "Invalid cargo sale totals" );
			saleTaxColumns( q );
			if ( Array.isArray( q.totals ) ) {
				for ( const total of q.totals ) {
					if ( !commerceGold( total ) ) throw Error( "Invalid cargo sale total" );
				}
			}
			if ( slots.has( key ) || !commerceGold( q.price ) ) throw Error( "Invalid sale quote" );
			slots.add( key );
		}
	}
	return r as unknown as ShopState;
}

/*
================
buybackEntries
================
*/
export function buybackEntries( value: unknown ): readonly BuybackOffer[] {
	if ( !Array.isArray( value ) || value.length > 5 ) throw Error( "Invalid buyback ledger" );
	const seen = new Set<number>();
	for ( const row of value ) {
		if ( !row || typeof row !== "object" ) throw Error( "Invalid buyback entry" );
		const id = commerceInteger( row.id, 0xffffffff, 1 );
		commerceInteger( row.index, 4 );
		commerceInteger( row.refObjId, 0xffffffff, 1 );
		commerceInteger( row.quantity, 65535, 1 );
		commerceInteger( row.plus, 255 );
		if (
			seen.has( id ) || value.filter( e => e?.index === row.index ).length !== 1 ||
			typeof row.name !== "string" || row.name.length > 256 || !commerceGold( row.price )
		) throw Error( "Invalid buyback entry" );
		if ( row.preview !== undefined ) {
			commercePreview( row.preview );
			if ( row.preview.refObjId !== row.refObjId ) throw Error( "Mismatched buyback preview" );
		}
		seen.add( id );
	}
	return value as readonly BuybackOffer[];
}

/*
================
restoreSlotEntry

The entry the store's repurchase slot shows. CIFStore_RefreshTabSlots
(5B6440) walks the restore list from its back, so slot 0 holds the newest
sale (the highest list ordinal) and slot 4 the oldest, which the next sale
evicts (CGInterface_AllocateNotice148 68F480). Entry indices are list
ordinals, the ones the 0x77E7 request and its 0xB06D removal count.
================
*/
export function restoreSlotEntry( entries: readonly BuybackOffer[], slot: number ): BuybackOffer | undefined {
	return entries.find( row => row.index === entries.length - 1 - slot );
}

export interface CommerceItemReference {
	readonly tooltip?: ItemTooltipReference;
	readonly icon?: string;
	readonly maxStack?: number;
	readonly refObjId: number;
	readonly typeFlags: number;
	readonly name: string;
	readonly codename?: string;
	// A rental kind (native _RefRentItem, #4240): an owned row of this
	// reference carries a rent deadline in its item body.
	readonly rent?: boolean;
}

/*
================
commerceReferences
================
*/
export function commerceReferences( p: Uint8Array ): readonly CommerceItemReference[] {
	const r = commerceJson( p );
	if ( !Array.isArray( r.items ) || r.items.length > 256 ) throw Error( "Invalid commerce references" );
	const seen = new Set<number>();
	for ( const row of r.items ) {
		if ( !row || typeof row !== "object" || typeof row.name !== "string" || row.name.length > 256 ) {
			throw Error( "Invalid commerce reference" );
		}
		if ( row.icon !== undefined && (typeof row.icon !== "string" || row.icon.length > 256) ) {
			throw Error( "Invalid item icon" );
		}
		if ( row.codename !== undefined && (typeof row.codename !== "string" || row.codename.length > 256) ) {
			throw Error( "Invalid item codename" );
		}
		const id = commerceInteger( row.refObjId, 0xffffffff, 1 );
		commerceInteger( row.typeFlags, 65535 );
		if ( row.maxStack !== undefined ) commerceInteger( row.maxStack, 65535, 1 );
		if ( row.purchaseLimit !== undefined ) commerceInteger( row.purchaseLimit, 65535, 1 );
		if ( row.rent !== undefined && typeof row.rent !== "boolean" ) throw Error( "Invalid item rent mark" );
		if ( seen.has( id ) ) throw Error( "Duplicate commerce reference" );
		seen.add( id );
	}
	return r.items.map( row => ({
		...row,
		tooltip: itemTooltipReference( row.nativeFields, row.descriptionSymbol, row.recipe )
	}) ) as readonly CommerceItemReference[];
}

/*
================
commercePreview
================
*/
function commercePreview( value: unknown ): asserts value is CommercePreview {
	const row = value as CommercePreview;
	if (
		!row || typeof row !== "object" || typeof row.name !== "string" || row.name.length > 256 ||
		!Array.isArray( row.body ) || row.body.length < 4 || row.body.length > 2048
	) throw Error( "Invalid commerce preview" );
	commerceInteger( row.refObjId, 0xffffffff, 1 );
	commerceInteger( row.typeFlags, 65535 );
	for ( const byte of row.body ) commerceInteger( byte, 255 );
	const bytes = Uint8Array.from( row.body );
	// A sold item keeps its bound and socket marks, so only the id is compared.
	if ( bodyReference( new DataView( bytes.buffer ).getUint32( 0, true ) ) !== row.refObjId ) {
		throw Error( "Mismatched commerce preview body" );
	}
}
