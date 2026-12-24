/*
===========================================================================

market-copy.ts - the consignment market window's text

Port-only, not native (SRO_CONSIGNMENT). v1.150 has no consignment
market, so every line the window says rides a UIIT_PORT_MARKET_* key
with its English here: the choices of its six filter menus, the listing
table, the seller's column, the buy and offer box and the market's rules.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order; %% is a literal percent sign.
const MARKET_COPY = {
	// The window and its two currencies.
	UIIT_PORT_MARKET_TITLE: "Consignment Market",
	UIIT_PORT_MARKET_GOLD: "Gold",
	UIIT_PORT_MARKET_SILK: "Silk",
	UIIT_PORT_MARKET_GOLD_SILK: "Gold + Silk",
	UIIT_PORT_MARKET_ANONYMOUS: "Anonymous",
	// The category chips' first chip.
	UIIT_PORT_MARKET_ALL: "All",
	// The search line.
	UIIT_PORT_MARKET_SEARCH_PLACEHOLDER: "Search items...",
	UIIT_PORT_MARKET_SEARCH: "Search",
	UIIT_PORT_MARKET_CLEAR_SEARCH: "Clear search",
	UIIT_PORT_MARKET_WAITING: "Waiting for the market...",
	// The table's column heads.
	UIIT_PORT_MARKET_COLUMN_ITEM: "Item",
	UIIT_PORT_MARKET_COLUMN_DEGREE: "Degree",
	UIIT_PORT_MARKET_COLUMN_QTY: "Qty",
	UIIT_PORT_MARKET_COLUMN_PRICE: "Price",
	UIIT_PORT_MARKET_COLUMN_SELLER: "Seller",
	UIIT_PORT_MARKET_COLUMN_LEFT: "Left",
	UIIT_PORT_MARKET_SORT_BY_PRICE: "Sort by price",
	UIIT_PORT_MARKET_YOURS: "Yours",
	// A row's three actions.
	UIIT_PORT_MARKET_BUY: "Buy",
	UIIT_PORT_MARKET_SEND_PM: "Send PM",
	UIIT_PORT_MARKET_MAKE_OFFER: "Make offer",
	// The footer's listing count.
	UIIT_PORT_MARKET_LISTING_ONE: "%s listing",
	UIIT_PORT_MARKET_LISTINGS: "%s listings",
	// The buy and offer box.
	UIIT_PORT_MARKET_BUY_ITEM: "Buy item",
	UIIT_PORT_MARKET_MAKE_AN_OFFER: "Make an offer",
	UIIT_PORT_MARKET_PRICE: "Price %s",
	UIIT_PORT_MARKET_ASKING: "Asking %s",
	UIIT_PORT_MARKET_REWARD_LOCK: "Account-bound. No resale.",
	UIIT_PORT_MARKET_OFFER_PLACEHOLDER: "Your offer, below the asking price",
	UIIT_PORT_MARKET_PAID_EARNED: "Paid from Earned Silk first, then Silk.",
	UIIT_PORT_MARKET_PAID_GOLD: "Paid from your Gold.",
	UIIT_PORT_MARKET_SHARE_STORAGE: "Share through personal storage.",
	UIIT_PORT_MARKET_WHERE_GOES: "Where should the item go?",
	UIIT_PORT_MARKET_SEND_OFFER: "Send offer",
	UIIT_PORT_MARKET_CANCEL: "Cancel",
	// An empty result.
	UIIT_PORT_MARKET_NO_MATCH: "No listings match",
	UIIT_PORT_MARKET_NOTHING_ON_SALE: "Nothing is on sale yet",
	UIIT_PORT_MARKET_NO_MATCH_QUERY: 'Nothing for "%s" with these filters.',
	UIIT_PORT_MARKET_NO_MATCH_FILTERS: "Nothing with these filters.",
	UIIT_PORT_MARKET_BE_FIRST: "Be the first: list an item on the right.",
	UIIT_PORT_MARKET_NARROW_HINT: "Try fewer words, another category or a lower degree.",
	// The sort captions.
	UIIT_PORT_MARKET_SORT_NEWEST: "Newest",
	UIIT_PORT_MARKET_SORT_ENDING: "Ending soon",
	UIIT_PORT_MARKET_SORT_PRICE_ASC: "Price: low",
	UIIT_PORT_MARKET_SORT_PRICE_DESC: "Price: high",
	// The filter menus' labels.
	UIIT_PORT_MARKET_DEGREE: "Degree",
	UIIT_PORT_MARKET_ALL_DEGREES: "All degrees",
	UIIT_PORT_MARKET_DEGREE_N: "Degree %s",
	UIIT_PORT_MARKET_RACE: "Race",
	UIIT_PORT_MARKET_ALL_RACES: "All races",
	UIIT_PORT_MARKET_CHINESE: "Chinese",
	UIIT_PORT_MARKET_EUROPEAN: "European",
	UIIT_PORT_MARKET_RARITY: "Rarity",
	UIIT_PORT_MARKET_ALL_RARITIES: "All rarities",
	UIIT_PORT_MARKET_ANY_SEAL: "Any seal",
	UIIT_PORT_MARKET_SEAL_OF_STAR: "Seal of Star",
	UIIT_PORT_MARKET_SEAL_OF_MOON: "Seal of Moon",
	UIIT_PORT_MARKET_SEAL_OF_SUN: "Seal of Sun",
	UIIT_PORT_MARKET_NORMAL: "Normal",
	UIIT_PORT_MARKET_WEAPON_TYPE: "Weapon type",
	UIIT_PORT_MARKET_ARMOR_TYPE: "Armour type",
	UIIT_PORT_MARKET_CURRENCY: "Currency",
	UIIT_PORT_MARKET_SORT: "Sort",
	// The type menu's choices: every armour type, then every weapon type.
	UIIT_PORT_MARKET_ALL_TYPES: "All types",
	UIIT_PORT_MARKET_GARMENT: "Garment",
	UIIT_PORT_MARKET_PROTECTOR: "Protector",
	UIIT_PORT_MARKET_ARMOR: "Armor",
	UIIT_PORT_MARKET_ROBE: "Robe",
	UIIT_PORT_MARKET_LIGHT_ARMOR: "Light armor",
	UIIT_PORT_MARKET_HEAVY_ARMOR: "Heavy armor",
	UIIT_PORT_MARKET_SWORD: "Sword",
	UIIT_PORT_MARKET_BLADE: "Blade",
	UIIT_PORT_MARKET_SPEAR: "Spear",
	UIIT_PORT_MARKET_GLAIVE: "Glaive",
	UIIT_PORT_MARKET_BOW: "Bow",
	UIIT_PORT_MARKET_SWORD_1H: "1H sword",
	UIIT_PORT_MARKET_SWORD_2H: "2H sword",
	UIIT_PORT_MARKET_DUAL_AXE: "Dual axe",
	UIIT_PORT_MARKET_WARLOCK_ROD: "Warlock rod",
	UIIT_PORT_MARKET_STAFF: "Staff",
	UIIT_PORT_MARKET_CROSSBOW: "Crossbow",
	UIIT_PORT_MARKET_DAGGER: "Dagger",
	UIIT_PORT_MARKET_HARP: "Harp",
	UIIT_PORT_MARKET_CLERIC_ROD: "Cleric rod",
	UIIT_PORT_MARKET_SIEGE_WEAPON: "Siege weapon",
	UIIT_PORT_MARKET_PM: "PM",
	// The seller's column: List an item.
	UIIT_PORT_MARKET_LIST_AN_ITEM: "List an item",
	UIIT_PORT_MARKET_PICK_ITEM: "Pick an item from your bag.",
	UIIT_PORT_MARKET_GOLD_SALE: "One sale for gold. Binds on purchase.",
	UIIT_PORT_MARKET_CLICK_BACK: "Click it to put it back.",
	UIIT_PORT_MARKET_DRAG_HINT: "Or Ctrl+click / drag a bag item here.",
	UIIT_PORT_MARKET_PRICE_LABEL: "Price",
	UIIT_PORT_MARKET_FEE_PROCEEDS: "Fee %s · you get %s",
	UIIT_PORT_MARKET_FEE_PERCENT: "Fee %s%% of the price",
	UIIT_PORT_MARKET_PICK_FROM_BAG: "Pick from bag",
	UIIT_PORT_MARKET_LIST_IT: "List it",
	// The account's pages.
	UIIT_PORT_MARKET_TAB_MY_LISTINGS: "My listings",
	UIIT_PORT_MARKET_TAB_HISTORY: "History",
	UIIT_PORT_MARKET_TAB_OFFERS: "Offers",
	UIIT_PORT_MARKET_TAB_OFFERS_COUNT: "Offers (%s)",
	UIIT_PORT_MARKET_ON_SALE: "On sale",
	UIIT_PORT_MARKET_SOLD: "Sold",
	UIIT_PORT_MARKET_RETURNED: "Returned",
	UIIT_PORT_MARKET_TAKE_BACK: "Take back",
	UIIT_PORT_MARKET_NOTHING_SOLD_YET: "Nothing on sale.",
	UIIT_PORT_MARKET_ANON_SUFFIX: " (anon.)",
	UIIT_PORT_MARKET_FULL_OTHERS: "%s / %s listed, %s on your other characters.",
	UIIT_PORT_MARKET_FULL: "%s / %s listed: cancel one to list more.",
	UIIT_PORT_MARKET_LISTED_HEAD: "%s / %s listed · %s h each",
	UIIT_PORT_MARKET_EMPTY_LISTINGS_HINT: "List an item above; sold and returned ones are in History.",
	UIIT_PORT_MARKET_SEND_TO: "Send to",
	UIIT_PORT_MARKET_INVENTORY: "Inventory",
	UIIT_PORT_MARKET_WAREHOUSE: "Warehouse",
	UIIT_PORT_MARKET_PICK_TO_CANCEL: "Pick one to cancel it.",
	UIIT_PORT_MARKET_CANCEL_LISTING: "Cancel listing",
	UIIT_PORT_MARKET_BOUGHT_BAG: "Bought · to your inventory",
	UIIT_PORT_MARKET_BOUGHT_WAREHOUSE: "Bought · to your warehouse",
	UIIT_PORT_MARKET_SOLD_NOTE: "Sold",
	UIIT_PORT_MARKET_CANCELLED_NOTE: "Cancelled or unsold · back to you",
	UIIT_PORT_MARKET_NOTHING_HISTORY: "Nothing bought or sold yet.",
	// Offers.
	UIIT_PORT_MARKET_OFFER_WAITING: "Waiting",
	UIIT_PORT_MARKET_OFFER_ACCEPTED: "Accepted",
	UIIT_PORT_MARKET_OFFER_REJECTED: "Declined",
	UIIT_PORT_MARKET_OFFER_WITHDRAWN: "Withdrawn",
	UIIT_PORT_MARKET_OFFER_CLOSED: "Closed",
	UIIT_PORT_MARKET_RECEIVED_COUNT: "Received (%s)",
	UIIT_PORT_MARKET_MADE_COUNT: "Made (%s)",
	UIIT_PORT_MARKET_NO_OFFERS_IN: "No offers on your items.",
	UIIT_PORT_MARKET_NO_OFFERS_OUT: "You have made no offers.",
	UIIT_PORT_MARKET_DECLINE: "Decline",
	UIIT_PORT_MARKET_ACCEPT: "Accept",
	UIIT_PORT_MARKET_WITHDRAW_OFFER: "Withdraw offer",
	// The bag picker and the rules.
	UIIT_PORT_MARKET_PICK_TO_SELL: "Pick the item to sell",
	UIIT_PORT_MARKET_RULE_GOLD: "Sale gold goes to the listing character,",
	UIIT_PORT_MARKET_RULE_SILK: "Silk to your account. Unsold items return.",
	UIIT_PORT_MARKET_RULE_FEE: "The seller pays a %s%% fee on each sale.",
	UIIT_PORT_MARKET_RULE_HOTKEY: "Hotkey: K, or the market button by FPS.",
	// The shared pager and delivery buttons (market-window-pen.ts).
	UIIT_PORT_MARKET_PREVIOUS: "Previous",
	UIIT_PORT_MARKET_NEXT: "Next",
	UIIT_PORT_MARKET_TO_INVENTORY: "To inventory",
	UIIT_PORT_MARKET_TO_WAREHOUSE: "To warehouse"
} as const;

/*
================
marketCopy

The text of a consignment market key; "" for any other key.
================
*/
export function marketCopy( key: string ): string {
	return Object.hasOwn( MARKET_COPY, key ) ? MARKET_COPY[key as keyof typeof MARKET_COPY] : "";
}
