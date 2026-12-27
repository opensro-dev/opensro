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
	const bonus = tax < 0n;
	return {
		label: tooltipFormat(
			copy( bonus ? "UIIT_PORT_TRADE_RECEIPT_BONUS" : "UIIT_PORT_TRADE_RECEIPT_TAX" ),
			town( here ),
			String( Math.abs( rate ) )
		),
		value: (bonus ? "+" : "-") + grouped( bonus ? -tax : tax ),
		tone: bonus ? "good" : "tax"
	};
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
goodsSaleReceipt

Part of one cargo row, as the trade goods window sells it.
================
*/
export function goodsSaleReceipt(
	shop: ShopState,
	sale: { readonly slot: number; readonly amount: number; readonly unitCost: number; },
	words: ReceiptWords
): TradeReceipt | null {
	const quote = shop.saleQuotes?.find( row => row.slot === sale.slot && row.cosGid === shop.cosGid );
	return saleReceipt( shop, quoteSum( quote, sale.amount, sale.unitCost ), words );
}

/*
================
cargoSaleReceipt

Every quoted cargo row whole, as Sell All sells them. Null when a row has no
quote yet: a sum that leaves goods out would promise the wrong gold.
================
*/
export function cargoSaleReceipt(
	shop: ShopState,
	cargo: readonly { readonly slot: number; readonly quantity: number; readonly price: number; }[],
	words: ReceiptWords
): TradeReceipt | null {
	let price = 0n, tax = 0n, gold = 0n, cost = 0n;
	for ( const row of cargo ) {
		if ( row.quantity <= 0 ) continue;
		const quote = shop.saleQuotes?.find( entry =>
			entry.slot === row.slot && entry.cosGid === shop.cosGid && entry.quantity === row.quantity
		);
		const sum = quoteSum( quote, row.quantity, row.price );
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
