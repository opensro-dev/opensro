/*
===========================================================================

port-copy.ts - text the port adds under its own UIIT_PORT_ keys

The v1.150 text tables have no row for a line the port invents, so the
line rides a UIIT_PORT_ key and its English text lives in a table here,
resolved by the HUD's copy (ui.ts hudCopy) like any textdata key: a notice
names the key and its arguments, never a finished English sentence.

Each window keeps its words in its own <window>-copy.ts table; a new
window adds its table to portCopyTables and nothing else. A word two windows
share (the pager, a degree, a seal) is one row of SHARED_COPY.

===========================================================================
*/
import { ARENA_CHEST_COPY } from "@/engine/foundation/ui/arena-chest-copy";
import { CARAVAN_HIRE_COPY } from "@/engine/foundation/ui/caravan-hire-copy";
import { CHAT_PANEL_COPY } from "@/engine/foundation/ui/chat-panel-copy";
import { CLICK_BAR_COPY } from "@/engine/foundation/ui/click-bar-copy";
import { CRAFT_COPY } from "@/engine/foundation/ui/craft-copy";
import { DYNAMIC_RANKING_COPY } from "@/engine/foundation/ui/dynamic-ranking-copy";
import { FORTRESS_COPY } from "@/engine/foundation/ui/fortress-copy";
import { GUILD_COPY } from "@/engine/foundation/ui/guild-copy";
import { SPIRIT_ITEM_COPY } from "@/engine/foundation/ui/item-tooltip-spirit";
import { JOB_HONOR_COPY } from "@/engine/foundation/ui/job-honor-copy";
import { JOB_STANDINGS_COPY } from "@/engine/foundation/ui/job-standings-copy";
import { MACRO_POTION_COPY } from "@/engine/foundation/ui/macro-potion-copy";
import { MACRO_V150_COPY } from "@/engine/foundation/ui/macro-v150-copy";
import { MACRO_HUNT_COPY } from "@/engine/foundation/ui/macro-hunt-copy";
import { MACRO_WINDOW_COPY } from "@/engine/foundation/ui/macro-window-copy";
import { MARKET_COPY } from "@/engine/foundation/ui/market-copy";
import { PRIVATE_PROMPT_COPY } from "@/engine/foundation/ui/notice-dialog";
import { PET_GEAR_FILTER_COPY } from "@/engine/foundation/ui/pet-gear-filter-copy";
import { portShopTabCopy } from "@/engine/foundation/ui/port-shop-copy";
import { PVP_DUEL_COPY } from "@/engine/foundation/ui/pvp-duel-copy";
import { QUICKBAR_KEYS_COPY } from "@/engine/foundation/ui/quickbar-keys-copy";
import { STYRIA_COPY } from "@/engine/foundation/ui/styria-copy";
import { TRADE_RECEIPT_COPY } from "@/engine/foundation/ui/trade-receipt";
import { UNIQUE_HISTORY_COPY } from "@/engine/foundation/ui/unique-history-copy";
import { UNIQUE_STATUS_COPY } from "@/engine/foundation/ui/unique-status-copy";
import { WEAPON_SWITCH_COPY } from "@/engine/foundation/ui/weapon-switch-copy";

// The caravan hire rows and answers (port-only) carry their own text
// after this prefix.
const CARAVAN_LINE_KEY = "UIIT_PORT_CARAVAN:";
// The words several windows share.
const SHARED_COPY = {
	UIIT_PORT_PREVIOUS: "Previous",
	UIIT_PORT_NEXT: "Next",
	UIIT_PORT_PAGE: "Page %s / %s",
	UIIT_PORT_DEGREE_N: "Degree %s",
	UIIT_PORT_SEAL_OF_STAR: "Seal of Star",
	UIIT_PORT_SEAL_OF_MOON: "Seal of Moon",
	UIIT_PORT_SEAL_OF_SUN: "Seal of Sun"
} as const;
// The HUD's scrollbar controls' labels (chat-scrollbar.ts): names a
// screen reader reads, never drawn.
export const SCROLLBAR_COPY = {
	UIIT_PORT_SCROLL_UP: "Scroll up",
	UIIT_PORT_SCROLL_DOWN: "Scroll down",
	UIIT_PORT_SCROLL_MESSAGES: "Scroll messages"
} as const;
// The select screen's delete warning on a shard whose wait is not the
// native seven days (title/deletion-window.ts); it takes the hours.
export const CHARACTER_DELETE_COPY = {
	UIIT_PORT_CHAR_DELETE_CONFIRM:
		"The character will be deleted.\nYou can restore it for %s hours.\nAfter that, it is deleted for good.\n\nDo you really want to delete the character?"
} as const;
// The port's own notices and the Survival Arena's talk rows.
const PORT_NOTICE_COPY = {
	UIIT_PORT_PARTY_APPOINT: "Make %s the new party leader?",
	// The alchemy window's refusal of a worn spirit item.
	UIIT_PORT_NASRUN_TAKE_OFF_FOR_ALCHEMY:
		"Take the Devil's Spirit off to strengthen it: the alchemy window takes items from your bag. Its awakening time keeps running.",
	// Port-only (SRO_JOB_EQUIPMENT, #4575): the switch is off (worn-gear.ts).
	UIIT_PORT_JOB_GEAR_OFF: "Job equipment can't be worn on this server right now.",
	// Port-only, custom (#6167): the reward window's Activity Honor row.
	UIIT_PORT_QUESTREWARD_HONOR: "Activity Honor",
	// Port-only, custom (SRO_SERVER_MISSIONS F37; unique-notices.ts
	// ENRAGED_APPEAR_KEY): the unique's name, which carries its build
	// ("[STR] Enraged Tiger Girl"), and its region's name, in the native
	// appearance lines' voice.
	UIIT_PORT_ENRAGED_UNIQUE_APPEAR: "%s has appeared in %s!",
	// The layer-close alert (port-only copy, #5284): the native key's line
	// has no row in the v1.150 catalogue.
	UIIT_PORT_INSTANCE_CLOSE_ALERT: "After %d minutes, you will be moved to your saved return place.",
	UIIT_PORT_SOOK_ARENA: "Survival Arena (waves x5, bosses x0.25)",
	UIIT_PORT_SOOK_STAGE_2: "GM: Enter Survival Arena stage 2",
	UIIT_PORT_SOOK_STAGE_3: "GM: Enter Survival Arena stage 3",
	UIIT_PORT_SOOK_STAGE_4: "GM: Enter Survival Arena stage 4",
	UIIT_PORT_SOOK_STAGE_5: "GM: Enter Survival Arena stage 5"
} as const;
// Shipped lines in the port's words, where the English cannot be understood
// or does not fit.
const REWORDED_COPY = {
	// The translated "Position allocating" wraps outside the guild role button.
	UIIT_CTL_GUILD_POSITION_GRANT: "Assign role",
	// Reads "Cannot the skill on the vehicle to move or transport".
	UIIT_MSG_SKILL_USE_FAIL_CANT_USESKILL_IN_RIDESTATE: "You can't use skills while riding a mount or transport."
} as const;
// Later clients' keys the v1.150 catalogue has no row for.
const LATER_CLIENT_COPY = {
	// The two title-indicator option rows (#3502), in the catalogue's own
	// "Indicate ..." voice.
	UIIT_STT_CHAR_TITLE_SIGN: "Indicate own title",
	UIIT_STT_OTHER_TITLE_SIGN: "Indicate other titles",
	// The basket window's Empty button (#3916).
	UIIT_CTL_SILKMALL_DELETE_BASKET_ALL: "Empty",
	// The temple gate notices (#3787, #5994), v1.696 textuisystem's rows.
	// The countdown takes the pair name and minutes left; the union line
	// takes the state and the pair name. The tie line is the port's own
	// words: the later row says that on equal reputation no side can enter,
	// with the window's "Show all" as the side.
	UIIT_MSG_EGYPT_SHRINE_ENTRANCE_ALARM: "[%s] entering has only %d minutes left.",
	UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_01: "%s can enter %s.",
	UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_04: "The guilds are tied, so no one can enter %s.",
	// The gate refusals (native-notice.ts LATER_CLIENT_CATEGORY13).
	UIIT_MSG_EGYPT_SHRINE_ENTRANCE_CONDITION_ERROR_02: "You are not allowed through this gate.",
	UIIT_MSG_EGYPT_SHRINE_ENTRANCE_CONDITION_ERROR_04:
		"Too many members of your guild's side are already in the temple."
} as const;

/*
================
portCopyTables

Every table createPortCopy indexes. No key is in two of them
(tests/runtime/port-copy.test.mjs).
================
*/
export function portCopyTables(): readonly Readonly<Record<string, string>>[] {
	return [
		SHARED_COPY,
		SCROLLBAR_COPY,
		CHARACTER_DELETE_COPY,
		PORT_NOTICE_COPY,
		REWORDED_COPY,
		LATER_CLIENT_COPY,
		ARENA_CHEST_COPY,
		CARAVAN_HIRE_COPY,
		CHAT_PANEL_COPY,
		CLICK_BAR_COPY,
		CRAFT_COPY,
		DYNAMIC_RANKING_COPY,
		FORTRESS_COPY,
		GUILD_COPY,
		JOB_HONOR_COPY,
		JOB_STANDINGS_COPY,
		MACRO_POTION_COPY,
		MACRO_V150_COPY,
		MACRO_HUNT_COPY,
		MACRO_WINDOW_COPY,
		MARKET_COPY,
		PET_GEAR_FILTER_COPY,
		PRIVATE_PROMPT_COPY,
		PVP_DUEL_COPY,
		QUICKBAR_KEYS_COPY,
		SPIRIT_ITEM_COPY,
		STYRIA_COPY,
		TRADE_RECEIPT_COPY,
		UNIQUE_HISTORY_COPY,
		UNIQUE_STATUS_COPY,
		WEAPON_SWITCH_COPY
	];
}

/*
================
createPortCopy

The lookup over every table, indexed once: the HUD asks it for each label
of each frame. It answers a port key's text and "" for any other key. The
shop tabs keep their own lookup, which the site catalogue's build reads too
(port-shop-copy.ts).
================
*/
export function createPortCopy(): ( key: string ) => string {
	const texts = new Map( portCopyTables().flatMap( table => Object.entries( table ) ) );
	return key => {
		if ( key.startsWith( CARAVAN_LINE_KEY ) ) return key.slice( CARAVAN_LINE_KEY.length );
		return texts.get( key ) ?? portShopTabCopy( key );
	};
}
