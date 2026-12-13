// Feedback for explicit failed actions whose server codes have no native text.
import type { SystemNotice } from "./system-notices";
import { constantNativeNotice } from "./native-notice";
import { STALL_NOTICE_CATEGORY } from "./stall";

export const REFUSAL_COLOR = 0xffff7070;
const STALL_REASONS: Readonly<Record<number, string>> = {
	0x06: "Choose an item in your bag.",
	0x07: "Check how many items you can offer.",
	0x09: "Check the length of the stall name.",
	0x0a: "Check the stall greeting.",
	0x0f: "You are no longer visiting this stall.",
	0x10: "That stall slot is unavailable.",
	0x13: "This item is already listed in your stall.",
	0x14: "You already have a stall.",
	0x2d: "This item cannot be traded.",
	0x30: "Your stall is full. Remove an offer first.",
	0x31: "The stall could not change its open status.",
	0x3a: "Dismiss the pet before listing it.",
	0x3c: "This item has no Stall Network category.",
	0x55: "This item is still in its rental period."
} as const;

const GACHA_REASONS: Readonly<Record<number, string>> = {
	0: "The NPC is no longer available.",
	2: "That prize is unavailable. Select another prize.",
	3: "Move closer to the NPC and try again.",
	4: "Move closer to the NPC and try again.",
	6: "Select a valid inventory slot.",
	9: "The selected slot is empty.",
	15: "This NPC does not offer that service."
} as const;

export function gachaRefusal( code: number, exchange: boolean ): SystemNotice | null {
	const reason = GACHA_REASONS[code];
	if ( reason ) return actionRefusal( reason );
	if ( exchange ) {
		return actionRefusal( "Gori could not finish the exchange. Check your vouchers and free bag slots." );
	}
	return code === 5 ?
		actionRefusal( "Magic Pop could not complete the draw. Check your ticket and try again." ) :
		null;
}

export function actionRefusal( text: string ): SystemNotice {
	return { key: "", text, value: 0, nativeType: 5, colorArgb: REFUSAL_COLOR };
}

export function stallNotice( category: number, code: number ): SystemNotice | null {
	const native = constantNativeNotice( category, code );
	if ( native || category !== STALL_NOTICE_CATEGORY ) return native;
	const text = STALL_REASONS[code];
	return text ? actionRefusal( text ) : null;
}

export function questRefusal( aborting: boolean, code: number, reward: boolean ): SystemNotice {
	if ( aborting && code === 4 ) {
		return { key: "UIIT_MSG_SR_ABORT_QUEST_ERROR_NOT_ALLOWED", value: 0, colorArgb: REFUSAL_COLOR };
	}
	if ( reward ) return { key: "UIIT_STT_QUESTREWARD_ERROR", value: 0, colorArgb: REFUSAL_COLOR };
	return actionRefusal( aborting ? "Could not abandon the quest." : "Could not accept the quest." );
}
