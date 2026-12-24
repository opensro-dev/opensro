/*
===========================================================================

item-tooltip-sockets.ts - an item's sockets in its tooltip (#3911)

Port-only, not native: v1.150 has no sockets. The words are the later
client's; where it draws them and in what colour is not traced, so the place
(after the magic options) and the colours are the port's. The help line
(C87715) appears while the item lends a skill.

===========================================================================
*/
import type { InventoryItem, ItemSocket } from "@/engine/contracts/gameplay";
import { itemLendsSocketSkill } from "@/engine/foundation/gameplay/lent-skills";
import type { TooltipRow } from "./tooltip-rows";

const FILLED_COLOR = 0xff89e4cb;
const EMPTY_COLOR = 0xffa0a0a0;
const HELP_COLOR = 0xffffffff;
const HELP_TEXT = "UIIT_STT_SOCKET_N_EQUIPMENT_SKILL_HELP_TIP";

/*
================
socketRow
================
*/
function socketRow( socket: ItemSocket, title: string, empty: string ): TooltipRow {
	const place = `${title} ${socket.index + 1}: `;
	if ( socket.stone === 0 ) return { value: place + empty, color: EMPTY_COLOR };
	return { value: `${place}${socket.name ?? `#${socket.stone}`} Lv.${socket.level}`, color: FILLED_COLOR };
}

/*
================
itemTooltipSockets

One row per made socket, followed by the help line when the viewer can
open the skill column.
================
*/
export function itemTooltipSockets(
	item: InventoryItem,
	text: ( symbol: string ) => string,
	worn = false
): TooltipRow[] {
	if ( !item.sockets?.length ) return [];
	const title = text( "UIIT_CTL_SOCKET_TAP_TITLE" ) || "Socket",
		empty = text( "UIIT_STT_SOCKET_EMPTY_SLOT" ) || "Empty slot";
	const rows = item.sockets.map( socket => socketRow( socket, title, empty ) );
	const help = worn && itemLendsSocketSkill( item ) && text( HELP_TEXT );
	return help ? [ ...rows, { value: help, color: HELP_COLOR } ] : rows;
}
