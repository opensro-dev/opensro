/*
===========================================================================

caravan-hire-copy.ts - the AI caravan hire window's text

Port-only, not native (SRO_AI_CARAVANS). v1.150 has no such window, so
every line it says rides a UIIT_PORT_CARAVAN_* key with its English here,
resolved by the HUD's copy (ui.ts hudCopy, through port-copy.ts) like any
textdata key: the window names the key and its arguments, never a finished
English sentence.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
const CARAVAN_HIRE_COPY = {
	// The party board's lead badge: its label and what a click does.
	UIIT_PORT_CARAVAN_LEAD_SELF: "You lead the caravan",
	UIIT_PORT_CARAVAN_LEAD_OTHER: "%s leads the caravan",
	UIIT_PORT_CARAVAN_LEAD_SELF_HELP: "You lead the caravan. Click to let your first Trader lead.",
	UIIT_PORT_CARAVAN_LEAD_OTHER_HELP: "%s leads the caravan. Click to lead it yourself.",
	UIIT_PORT_CARAVAN_TAKE_LEAD_SELF: "Lead the caravan yourself",
	UIIT_PORT_CARAVAN_TAKE_LEAD_SELF_HELP: "Lead the caravan yourself: your hired Traders follow you.",
	UIIT_PORT_CARAVAN_TAKE_LEAD_OTHER: "Let %s lead the caravan",
	UIIT_PORT_CARAVAN_TAKE_LEAD_OTHER_HELP: "Let %s lead the caravan: your other Traders follow %s.",
	// The list window.
	UIIT_PORT_CARAVAN_AVAILABLE: "%s of %s available - base fee %s gold",
	UIIT_PORT_CARAVAN_TRADER_GOODS: "Traders also carry goods you buy for them.",
	UIIT_PORT_CARAVAN_ONLY_AVAILABLE: "Show only available",
	UIIT_PORT_CARAVAN_NAME: "Name",
	UIIT_PORT_CARAVAN_STATUS: "Status",
	UIIT_PORT_CARAVAN_THIEF: "%s (Thief)",
	UIIT_PORT_CARAVAN_ROLE_TOWN: "%s (%s, %s)",
	UIIT_PORT_CARAVAN_EXTEND_PRICE: "Extend %s gold",
	UIIT_PORT_CARAVAN_HIRE_PRICE: "Hire %s gold",
	UIIT_PORT_CARAVAN_EXTEND_ROW: "Extend %s's hire",
	UIIT_PORT_CARAVAN_HIRE_ROW: "Hire %s",
	UIIT_PORT_CARAVAN_NONE_FREE: "Nobody is free right now.",
	UIIT_PORT_CARAVAN_NONE_HERE: "Nobody works here.",
	UIIT_PORT_CARAVAN_PREVIOUS: "Previous",
	UIIT_PORT_CARAVAN_PAGE: "Page %s / %s",
	UIIT_PORT_CARAVAN_NEXT: "Next page",
	UIIT_PORT_CARAVAN_REFRESH: "Refresh",
	UIIT_PORT_CARAVAN_CLICK_GREEN: "Click a green name to hire.",
	// The hire confirmation over the list.
	UIIT_PORT_CARAVAN_CONFIRM_EXTEND: "Extend hire: %s",
	UIIT_PORT_CARAVAN_CONFIRM_HIRE: "Confirm hire: %s",
	UIIT_PORT_CARAVAN_STARS_PROMPT: "How many stars of goods will this Trader carry?",
	UIIT_PORT_CARAVAN_STAR_ONE: "%s star",
	UIIT_PORT_CARAVAN_STAR_MANY: "%s stars",
	UIIT_PORT_CARAVAN_GOODS_PRICE: "Goods: %s gold",
	UIIT_PORT_CARAVAN_TOTAL_PRICE: "Pay %s gold in total (fee included)?",
	UIIT_PORT_CARAVAN_EXTEND_ONE_HOUR: "Extend %s's hire by one hour?",
	UIIT_PORT_CARAVAN_HIRE_ONE_RUN: "Hire %s (%s) for one trade run?",
	UIIT_PORT_CARAVAN_PAY: "Pay %s gold?",
	UIIT_PORT_CARAVAN_EXTEND: "Extend",
	UIIT_PORT_CARAVAN_HIRE: "Hire",
	UIIT_PORT_CARAVAN_CANCEL: "Cancel"
} as const;

/*
================
caravanHireCopy

The text of a caravan hire key; "" for any other key.
================
*/
export function caravanHireCopy( key: string ): string {
	return Object.hasOwn( CARAVAN_HIRE_COPY, key ) ? CARAVAN_HIRE_COPY[key as keyof typeof CARAVAN_HIRE_COPY] : "";
}
