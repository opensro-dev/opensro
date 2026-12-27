/*
===========================================================================

trade-receipt.ts - what the trade tax card says

Port-only, custom (Experimental tradeTaxCard). The original names a town's
fortress tax only in the line over a merchant's menu (5D9337) and folds it
into every price after that, so a trader sees what it took only in the gold
that arrives. The card says it where the choice is made: the towns that tax
a sale while the goods are bought, and the price, the tax and the gold paid
while they are sold.

Every number is the server's (commerce.ts townTaxes and a quote's prices,
taxes and totals); nothing here works out a tax.

===========================================================================
*/
import type { ShopState } from "@/engine/foundation/gameplay/commerce";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";

export const TRADE_RECEIPT_COPY = {
	UIIT_PORT_TRADE_RECEIPT_SALE: "Your sale",
	UIIT_PORT_TRADE_RECEIPT_PRICE: "Sale price",
	UIIT_PORT_TRADE_RECEIPT_TAX: "%s tax, %s%%",
	UIIT_PORT_TRADE_RECEIPT_BONUS: "%s bonus, %s%%",
	UIIT_PORT_TRADE_RECEIPT_PARTY: "Party share",
	UIIT_PORT_TRADE_RECEIPT_GOLD: "You get",
	UIIT_PORT_TRADE_RECEIPT_LOSS: "Loss on this sale",
	UIIT_PORT_TRADE_RECEIPT_HOLDER: "The tax goes to the fortress's guild.",
	// The short card's words, for a screen with little room.
	UIIT_PORT_TRADE_RECEIPT_TAX_SHORT: "Tax, %s%%",
	UIIT_PORT_TRADE_RECEIPT_BONUS_SHORT: "Bonus, %s%%",
	UIIT_PORT_TRADE_RECEIPT_LOSS_SHORT: "Loss",
	UIIT_PORT_TRADE_RECEIPT_AHEAD: "Tax when you sell",
	UIIT_PORT_TRADE_RECEIPT_FULL: "Taken from the full price,",
	UIIT_PORT_TRADE_RECEIPT_FULL_2: "not only from your profit.",
	UIIT_PORT_TRADE_RECEIPT_PROFIT: "Taken only from your profit.",
	UIIT_PORT_TRADE_RECEIPT_HERE: "This price includes %s%% tax."
} as const;

/*
================
ReceiptRow

One line: what it is, its number and how the number reads.
================
*/
export interface ReceiptRow {
	readonly label: string;
	/** The label where there is little room. */
	readonly brief?: string;
	readonly value: string;
	readonly tone: "plain" | "tax" | "good" | "bad";
}

/*
================
TradeReceipt

The rows, then under a rule the result, then the small print.
================
*/
export interface TradeReceipt {
	readonly title: string;
	readonly rows: readonly ReceiptRow[];
	readonly result: readonly ReceiptRow[];
	readonly notes: readonly string[];
}

/*
================
ReceiptWords

copy is the HUD's text lookup; town names a fortress; here is the fortress
the open shop is bound to, 0 for none.
================
*/
export interface ReceiptWords {
	readonly copy: ( key: string ) => string;
	readonly town: ( fortress: number ) => string;
	readonly here: number;
}

type SaleQuote = NonNullable<ShopState["saleQuotes"]>[number];

/*
================
grouped
================
*/
function grouped( value: bigint ): string {
	return value.toLocaleString( "en-US" );
}

/*
================
taxRow

A tax takes; a rate below zero adds.
================
*/
function taxRow( tax: bigint, rate: number, { copy, town, here }: ReceiptWords ): ReceiptRow {
	const bonus = tax < 0n, percent = String( Math.abs( rate ) );
	return {
		label: tooltipFormat(
			copy( bonus ? "UIIT_PORT_TRADE_RECEIPT_BONUS" : "UIIT_PORT_TRADE_RECEIPT_TAX" ),
			town( here ),
			percent
		),
		brief: tooltipFormat(
			copy( bonus ? "UIIT_PORT_TRADE_RECEIPT_BONUS_SHORT" : "UIIT_PORT_TRADE_RECEIPT_TAX_SHORT" ),
			percent
		),
		value: (bonus ? "+" : "-") + grouped( bonus ? -tax : tax ),
		tone: bonus ? "good" : "tax"
	};
}

/*
================
GoodsStack

One stack of trade goods on the transport; price is what a unit cost.
================
*/
export interface GoodsStack {
	readonly slot: number;
	readonly refObjId?: number;
	readonly quantity: number;
	readonly price: number;
}

/*
================
SaleSum

The gold of one sale, or of several added up.
================
*/
interface SaleSum {
	readonly price: bigint;
	readonly tax: bigint;
	readonly gold: bigint;
	readonly cost: bigint;
}

/*
================
quoteSum

One quote at an amount, or null while the server has quoted no tax for it.
================
*/
function quoteSum( quote: SaleQuote | undefined, amount: number, unitCost: number ): SaleSum | null {
	const at = amount - 1, price = quote?.prices?.[at], tax = quote?.taxes?.[at], gold = quote?.totals?.[at];
	if ( price === undefined || tax === undefined || gold === undefined ) return null;
	return {
		price: BigInt( price ),
		tax: BigInt( tax ),
		gold: BigInt( gold ),
		cost: BigInt( amount ) * BigInt( unitCost )
	};
}

/*
================
saleReceipt
================
*/
function saleReceipt( shop: ShopState, sum: SaleSum | null, words: ReceiptWords ): TradeReceipt | null {
	if ( !sum || sum.tax === 0n ) return null;
	const { copy, here } = words, rate = shop.townTaxes?.find( row => row.fortressId === here )?.rate ?? 0;
	const party = sum.gold - (sum.price - sum.tax);
	const rows: ReceiptRow[] = [
		{ label: copy( "UIIT_PORT_TRADE_RECEIPT_PRICE" ), value: grouped( sum.price ), tone: "plain" },
		taxRow( sum.tax, rate, words )
	];
	if ( party !== 0n ) {
		rows.push( {
			label: copy( "UIIT_PORT_TRADE_RECEIPT_PARTY" ),
			value: (party > 0n ? "+" : "") + grouped( party ),
			tone: party > 0n ? "good" : "plain"
		} );
	}
	const result: ReceiptRow[] = [
		{ label: copy( "UIIT_PORT_TRADE_RECEIPT_GOLD" ), value: grouped( sum.gold ), tone: "plain" }
	];
	if ( sum.gold < sum.cost ) {
		result.push( {
			label: copy( "UIIT_PORT_TRADE_RECEIPT_LOSS" ),
			brief: copy( "UIIT_PORT_TRADE_RECEIPT_LOSS_SHORT" ),
			value: grouped( sum.gold - sum.cost ),
			tone: "bad"
		} );
	}
	return {
		title: copy( "UIIT_PORT_TRADE_RECEIPT_SALE" ),
		rows,
		result,
		notes: [
			...(sum.tax > 0n ? [ copy( "UIIT_PORT_TRADE_RECEIPT_HOLDER" ) ] : []),
			...(shop.taxOnProfit ? [ copy( "UIIT_PORT_TRADE_RECEIPT_PROFIT" ) ] : [])
		]
	};
}

/*
================
stackQuote

The quote of exactly this stack: a stack that changed or was replaced since
the server's answer has none.
================
*/
function stackQuote( shop: ShopState, stack: GoodsStack ): SaleQuote | undefined {
	return shop.saleQuotes?.find( quote =>
		quote.slot === stack.slot && quote.cosGid === shop.cosGid && quote.refObjId === stack.refObjId &&
		quote.quantity === stack.quantity
	);
}

/*
================
goodsSaleReceipt

Part of one cargo stack, as the trade goods window sells it.
================
*/
export function goodsSaleReceipt(
	shop: ShopState,
	stack: GoodsStack,
	amount: number,
	words: ReceiptWords
): TradeReceipt | null {
	return saleReceipt( shop, quoteSum( stackQuote( shop, stack ), amount, stack.price ), words );
}

/*
================
cargoSaleReceipt

Every cargo stack whole, as Sell All sells them. Null when a stack has no
quote yet: a sum that leaves goods out would promise the wrong gold.
================
*/
export function cargoSaleReceipt(
	shop: ShopState,
	cargo: readonly GoodsStack[],
	words: ReceiptWords
): TradeReceipt | null {
	let price = 0n, tax = 0n, gold = 0n, cost = 0n;
	for ( const stack of cargo ) {
		if ( stack.quantity <= 0 ) continue;
		const sum = quoteSum( stackQuote( shop, stack ), stack.quantity, stack.price );
		if ( !sum ) return null;
		price += sum.price;
		tax += sum.tax;
		gold += sum.gold;
		cost += sum.cost;
	}
	return saleReceipt( shop, { price, tax, gold, cost }, words );
}

/*
================
purchaseReceipt

What buying here leads to: the tax already in this price, and the towns
that tax the sale. Null while no town takes any.
================
*/
export function purchaseReceipt( shop: ShopState, words: ReceiptWords ): TradeReceipt | null {
	const { copy, town, here } = words, taxes = shop.townTaxes ?? [];
	if ( !taxes.length ) return null;
	const local = taxes.find( row => row.fortressId === here )?.rate ?? 0;
	const notes = shop.taxOnProfit ?
		[ copy( "UIIT_PORT_TRADE_RECEIPT_PROFIT" ) ] :
		[ copy( "UIIT_PORT_TRADE_RECEIPT_FULL" ), copy( "UIIT_PORT_TRADE_RECEIPT_FULL_2" ) ];
	if ( local > 0 && !shop.taxOnProfit ) {
		notes.push( tooltipFormat( copy( "UIIT_PORT_TRADE_RECEIPT_HERE" ), String( local ) ) );
	}
	return {
		title: copy( "UIIT_PORT_TRADE_RECEIPT_AHEAD" ),
		rows: taxes.map( ( { fortressId, rate } ) => ({
			label: town( fortressId ),
			value: (rate < 0 ? "+" : "") + Math.abs( rate ) + "%",
			tone: rate < 0 ? "good" : "tax"
		}) ),
		result: [],
		notes
	};
}

/*
================
compactReceipt

The card for a screen with little room: what is taken and what is left, or
the towns that tax the sale, without the small print.
================
*/
export function compactReceipt( receipt: TradeReceipt ): TradeReceipt {
	if ( !receipt.result.length ) return { ...receipt, notes: [] };
	const brief = ( row: ReceiptRow ) => ({ ...row, label: row.brief ?? row.label });
	return { title: "", rows: receipt.rows.slice( 1 ).map( brief ), result: receipt.result.map( brief ), notes: [] };
}
