/*
===========================================================================

port-copy.ts - text the port adds under its own UIIT_PORT_ keys

The v1.150 text tables have no row for a line the port invents, so the
line rides a UIIT_PORT_ key and its English text lives here, resolved by
the HUD's copy (ui.ts hudCopy) like any textdata key: a notice names the
key and its arguments, never a finished English sentence.

  - the shop tabs the port synthesizes (port-shop-copy.ts);
  - Unique Status's custom labels (unique-status-copy.ts);
  - Unique History's custom labels (unique-history-copy.ts);
  - the consignment market's custom lines (market-copy.ts)
  - the AI caravan hire window's lines (caravan-hire-copy.ts);
  - the job guild standings window's custom labels (job-standings-copy.ts);
  - the Enraged unique's appearance (port-only, custom,
    SRO_SERVER_MISSIONS F37): the unique's name, which carries its build
    ("[STR] Enraged Tiger Girl"), and its region's name, in the native
    appearance lines' voice.

===========================================================================
*/
import { marketCopy } from "@/engine/foundation/ui/market-copy";
import { petGearFilterCopy } from "@/engine/foundation/ui/pet-gear-filter-copy";
import { caravanHireCopy } from "@/engine/foundation/ui/caravan-hire-copy";
import { jobHonorCopy } from "@/engine/foundation/ui/job-honor-copy";
import { dynamicRankingCopy } from "@/engine/foundation/ui/dynamic-ranking-copy";
import { jobStandingsCopy } from "@/engine/foundation/ui/job-standings-copy";
import { chatPanelCopy } from "@/engine/foundation/ui/chat-panel-copy";
import { macroV150Copy } from "@/engine/foundation/ui/macro-v150-copy";
import { macroPotionCopy } from "@/engine/foundation/ui/macro-potion-copy";
import { pvpDuelCopy } from "@/engine/foundation/ui/pvp-duel-copy";
import { macroHuntCopy } from "@/engine/foundation/ui/macro-hunt-copy";
import { uniqueStatusCopy } from "@/engine/foundation/ui/unique-status-copy";
import { uniqueHistoryCopy } from "@/engine/foundation/ui/unique-history-copy";
import { portShopTabCopy } from "@/engine/foundation/ui/port-shop-copy";

// The HUD's scrollbar controls' labels (chat-scrollbar.ts): names a
// screen reader reads, never drawn.
const SCROLLBAR_COPY = {
	UIIT_PORT_SCROLL_UP: "Scroll up",
	UIIT_PORT_SCROLL_DOWN: "Scroll down",
	UIIT_PORT_SCROLL_MESSAGES: "Scroll messages"
} as const;

// Port notice key -> its English template (unique-notices.ts
// ENRAGED_APPEAR_KEY names the first).
const PORT_NOTICE_COPY = {
	UIIT_PORT_PARTY_APPOINT: "Make %s the new party leader?",
	UIIT_PORT_ENRAGED_UNIQUE_APPEAR: "%s has appeared in %s!"
} as const;

/*
================
portCopy

The text of a port key; "" for any other key.
================
*/
export function portCopy( key: string ): string {
	if ( /^UIIT_PORT_SOOK_STAGE_[2-5]$/.test( key ) ) return `GM: Enter Survival Arena stage ${key.slice( -1 )}`;
	if ( key === "UIIT_PORT_SOOK_ARENA" ) return "Survival Arena (waves x5, bosses x0.25)";
	// The caravan hire rows and answers (port-only) carry their own text.
	if ( key.startsWith( "UIIT_PORT_CARAVAN:" ) ) return key.slice( "UIIT_PORT_CARAVAN:".length );
	// Later-native (#3502): the two title-indicator labels are the
	// later client's own option rows; the v1.150 system-text
	// catalogue has no such codes, so the text is carried here in
	// the catalogue's own "Indicate ..." voice.
	if ( key === "UIIT_STT_CHAR_TITLE_SIGN" ) return "Indicate own title";
	if ( key === "UIIT_STT_OTHER_TITLE_SIGN" ) return "Indicate other titles";
	// Later-native (#3916): the basket window's Empty button; the
	// v1.150 catalogue has no row for the later key.
	if ( key === "UIIT_CTL_SILKMALL_DELETE_BASKET_ALL" ) return "Empty";
	// The layer-close alert (port-only copy, #5284): the native
	// key's line has no row in the v1.150 catalogue.
	if ( key === "UIIT_PORT_INSTANCE_CLOSE_ALERT" ) {
		return "After %d minutes, you will be moved to your saved return place.";
	}
	// The temple gate notices (#3787, #5994): v1.696 textuisystem's rows,
	// which the v1.150 catalogue lacks. The countdown takes the pair name
	// and minutes left; the union line takes the state and the pair name.
	// The tie line is the port's own words: the later row says that on equal
	// reputation no side can enter, with the window's "Show all" as the side.
	if ( key === "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_ALARM" ) {
		return "[%s] entering has only %d minutes left.";
	}
	if ( key === "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_01" ) return "%s can enter %s.";
	if ( key === "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_04" ) {
		return "The guilds are tied, so no one can enter %s.";
	}
	// The gate refusals (native-notice.ts LATER_CLIENT_CATEGORY13).
	if ( key === "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_CONDITION_ERROR_02" ) return "You are not allowed through this gate.";
	if ( key === "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_CONDITION_ERROR_04" ) {
		return "Too many members of your guild's side are already in the temple.";
	}
	const market = marketCopy( key );
	if ( market ) return market;
	const petFilter = petGearFilterCopy( key );
	if ( petFilter ) return petFilter;
	const caravan = caravanHireCopy( key );
	if ( caravan ) return caravan;
	const standings = jobStandingsCopy( key );
	if ( standings ) return standings;
	const chatPanel = chatPanelCopy( key );
	if ( chatPanel ) return chatPanel;
	const macroV150 = macroV150Copy( key );
	if ( macroV150 ) return macroV150;
	const macroPotion = macroPotionCopy( key );
	if ( macroPotion ) return macroPotion;
	const hunt = macroHuntCopy( key );
	if ( hunt ) return hunt;
	const honor = jobHonorCopy( key );
	if ( honor ) return honor;
	const duel = pvpDuelCopy( key );
	if ( duel ) return duel;
	const ranking = dynamicRankingCopy( key );
	if ( ranking ) return ranking;
	const status = uniqueStatusCopy( key );
	if ( status ) return status;
	const history = uniqueHistoryCopy( key );
	if ( history ) return history;
	const tab = portShopTabCopy( key );
	if ( tab ) return tab;
	if ( Object.hasOwn( SCROLLBAR_COPY, key ) ) return SCROLLBAR_COPY[key as keyof typeof SCROLLBAR_COPY];
	return Object.hasOwn( PORT_NOTICE_COPY, key ) ? PORT_NOTICE_COPY[key as keyof typeof PORT_NOTICE_COPY] : "";
}
