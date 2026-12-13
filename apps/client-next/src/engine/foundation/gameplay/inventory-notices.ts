/*
===========================================================================

inventory-notices.ts - inventory and item-use refusals as notices

75A3D0 / 755E40 -> 689420 category 1; packet boundaries stay here.

===========================================================================
*/
import { actionRefusal, gachaRefusal, REFUSAL_COLOR } from "./action-refusals";
import { resolveNativeNotice } from "./native-notice";
import type { SystemNotice } from "./system-notices";
import {
	EXCHANGE_RESULT_OPCODE,
	GACHA_RESULT_OPCODE,
	ITEM_MOVE_RESPONSE_OPCODE,
	ITEM_USE_RESPONSE_OPCODE
} from "@/engine/contracts/opcodes";

/*
================
inventoryNotice

The notice for an inventory (0xB06D), item-use (0xB5BD) or Magic Pang
(0xB053) refusal, or null when the answer is not a refusal. The shard gives Gori and
Magic Pop their own refusal codes. Prefer them to unrelated bag text.
================
*/
export function inventoryNotice(
	opcode: number,
	payload: Uint8Array,
	country?: number,
	itemMallOpen = false,
	// Port-only (#3910): the arena coin store is open to this client.
	arenaStore = false
): SystemNotice | null {
	// 766A42..766A79: B053 sends every non-1 result to category 1. The
	// refusal body is [2][u8 code]; the notice rides on payload[1]. The
	// success body stays [1][u8]. 766A90: a 0xB1BE answer whose flag is
	// 2 shows the fixed category-1 notice 2, whatever its second byte
	// holds; any other exchange answer is silent here.
	// Ordinary inventory/item-use acknowledgements recognize result 2 only.
	if ( opcode === GACHA_RESULT_OPCODE ) {
		if ( payload[0] === 1 ) {
			if ( payload.length !== 2 ) throw Error( "Invalid Magic Pang result" );
			return null;
		}
		if ( payload.length !== 2 ) throw Error( "Invalid Magic Pang result" );
		if ( payload[0] === 2 ) {
			const reason = gachaRefusal( payload[1]!, false );
			if ( reason ) return reason;
		}
		const refused = resolveNativeNotice( 1, payload[1]!, { country, itemMallOpen } );
		return refused.kind === "notice" ? refused.notice : null;
	}
	if ( opcode === EXCHANGE_RESULT_OPCODE ) {
		if ( payload.length !== 2 ) throw Error( "Invalid Magic Pang exchange result" );
		if ( payload[0] !== 2 ) return null;
		return gachaRefusal( payload[1]!, true );
	}
	if ( (opcode !== ITEM_MOVE_RESPONSE_OPCODE && opcode !== ITEM_USE_RESPONSE_OPCODE) || payload[0] !== 2 ) {
		return null;
	}
	if ( payload.length !== 2 ) throw Error( "Invalid inventory rejection" );
	// 75AA1D: a result-2 answer reads its code byte and prints through
	// the category-1 printer (push 1, code -> 689420) with no mall
	// branch and no code-2 case; category 1 code 2 is silent there.
	// TRADE_FAILURE prints only from 75D330 (answer 0x37E5, the silk
	// billing channel this port does not have), never on this opcode.
	const result = resolveNativeNotice( 1, payload[1]!, { country, itemMallOpen, arenaStore } );
	if ( result.kind === "silent" ) {
		if ( opcode === ITEM_MOVE_RESPONSE_OPCODE && payload[1] === 0xf9 ) {
			return actionRefusal( "Awaken Devil's Spirit before equipping it." );
		}
		if ( payload[1] === 0x69 && opcode === ITEM_USE_RESPONSE_OPCODE ) {
			return actionRefusal( "You cannot use this item in your current state." );
		}
		if ( payload[1] === 2 && itemMallOpen && opcode === ITEM_MOVE_RESPONSE_OPCODE ) {
			return actionRefusal( "Purchase refused. Check the offer and its limits." );
		}
	}
	if ( itemMallOpen && opcode === ITEM_MOVE_RESPONSE_OPCODE && result.kind === "notice" ) {
		return { ...result.notice, colorArgb: REFUSAL_COLOR };
	}
	return result.kind === "notice" ? result.notice : null;
}
