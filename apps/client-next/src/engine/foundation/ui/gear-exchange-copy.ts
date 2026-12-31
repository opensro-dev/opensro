/*
===========================================================================

gear-exchange-copy.ts - the protector trader's clothing and jewelry exchange text

Port-only, custom (the shard's SRO_GEAR_EXCHANGE). The v1.150 text tables
have no line for the exchange, so the server sends keys (server
action/gearexchange.go) and the English text lives here. A line about one
piece carries its facts after the key, split by "|": bag slot, plus, fee,
the piece's name symbol, its seal's symbol and the name symbol of the piece
it becomes. A piece without a seal leaves that fact empty. The names come from the game's own tables, through copy.

===========================================================================
*/

// Every exchange key starts with this; the server owns the list.
const GEAR_EXCHANGE_KEY = "UIIT_PORT_GEAR_EXCHANGE:";
const FACT_SPLIT = "|";
// A bag page's slots (inventory-layout.ts BAG_PAGE_SLOTS, 4 x 8).
const BAG_PAGE_SLOTS = 32;

// The lines that carry no facts, by the rest of their key.
const FIXED_LINES = {
	ROW: "Exchange clothing and jewelry",
	CHOOSE:
		"I can swap clothing and jewelry that you cannot wear for the same piece made for your race and gender. Which piece shall I exchange?",
	LEAVE: "Never mind",
	NOTHING:
		"You carry no clothing or jewelry made for another race or gender. Put the piece in your bag, then talk to me again.",
	NOGOLD: "You do not have enough gold for this exchange. Nothing was taken.",
	BUSY: "Close your trade or stall first. Nothing was taken.",
	CHANGED: "That piece is no longer where it was in your bag. Nothing was taken.",
	DONE: "Done. The piece is in the same slot of your bag, made for you."
} as const;

/*
================
GearExchangePiece

The facts of a piece line, read from its key.
================
*/
interface GearExchangePiece {
	readonly place: string;
	readonly name: string;
	readonly becomes: string;
	readonly fee: string;
}

/*
================
gearExchangePiece

Null when a fact is missing: the key then shows as it came.
================
*/
function gearExchangePiece(
	facts: readonly string[],
	copy: ( symbol: string ) => string
): GearExchangePiece | null {
	const [slot, plus, fee, name, seal, twin] = facts;
	if ( !slot || !plus || !fee || !name || seal === undefined || !twin ) return null;
	const index = Number( slot ) - 1, enhanced = plus === "0" ? "" : ` (+${plus})`;
	return {
		place: `page ${Math.floor( index / BAG_PAGE_SLOTS ) + 1}, slot ${index % BAG_PAGE_SLOTS + 1}`,
		name: `${copy( name )}${enhanced}${seal && ", " + copy( seal )}`,
		becomes: copy( twin ) + enhanced,
		fee: Number( fee ).toLocaleString( "en-US" ) + " gold"
	};
}

/*
================
gearExchangeCopy

The text of an exchange key; null for any other symbol.
================
*/
export function gearExchangeCopy( symbol: string, copy: ( symbol: string ) => string ): string | null {
	if ( !symbol.startsWith( GEAR_EXCHANGE_KEY ) ) return null;
	const [line = "", ...facts] = symbol.slice( GEAR_EXCHANGE_KEY.length ).split( FACT_SPLIT );
	if ( Object.hasOwn( FIXED_LINES, line ) ) return FIXED_LINES[line as keyof typeof FIXED_LINES];
	const piece = gearExchangePiece( facts, copy );
	if ( !piece ) return symbol;
	if ( line === "PIECE" ) return `${piece.name} - ${piece.fee} (${piece.place})`;
	if ( line !== "ASK" ) return symbol;
	return `Exchange ${piece.name} (${piece.place}) for ${piece.becomes}, made for your race and gender, ` +
		`for ${piece.fee}? Its plus, blue options and stat percentages stay the same. A piece of another race ` +
		"has slightly different base stats, so the numbers can shift a little. This cannot be undone.";
}
