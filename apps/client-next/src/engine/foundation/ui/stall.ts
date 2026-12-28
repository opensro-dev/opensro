/*
===========================================================================

stall.ts - what the stall window shows

The slot art and grid, the trading state's words and the chat rows CIFStall
is drawn from. The drawer (hud/stall-window.ts) and the prompts' owner
(hud/stall-hud.ts) both read them; nothing here holds state.

===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { ChatLine } from "@/engine/contracts/gameplay";
import type { StallLine } from "@/engine/foundation/gameplay/stall";

// CIFStall_SetTradingState uses byte alpha 128 for a visitor's closed stall.
const CLOSED_VISITOR_SLOT_ALPHA = 128, OPAQUE = 255;
// CIFStall OnCreate 5A2F76..5A2FA0 configures its display manager: 6px inset,
// two columns, 206px column pitch and 41px row pitch. Layout 6F3D43..6F3D81
// adds the inset to the display origin; slot art's final 3px are transparent.
export const STALL_CELL_INSET = 6;
export const STALL_CELL_PITCH_X = 206;
export const STALL_CELL_PITCH_Y = 41;
// The chat line's edit control.
export const STALL_CHAT_TEXT = "stall-chat-text";
// A chat line holds at most 100 UTF-16 units (ChatMessageMaxWideChars).
export const STALL_CHAT_LIMIT = 100;
// The controls of the box that asks something about a stall.
export const STALL_PROMPT = {
	text: "stall-prompt-text",
	quantity: "stall-prompt-quantity",
	price: "stall-prompt-price",
	ok: "stall-prompt-ok",
	cancel: "stall-prompt-cancel"
} as const;

/*
================
StallPrompt

What the open box asks. modify is a price change of an offer on the table;
goods names what a purchase was asked about (offerKey, listingKey).
================
*/
export type StallPrompt =
	| { readonly kind: "title"; readonly text: string; }
	| { readonly kind: "greeting"; readonly text: string; }
	| {
		readonly kind: "price";
		readonly slot: number;
		readonly bagSlot: number;
		readonly carried: number;
		readonly quantity: string;
		readonly price: string;
		readonly modify: boolean;
	}
	| { readonly kind: "buy"; readonly slot: number; readonly goods: string; }
	| { readonly kind: "network-buy"; readonly row: number; readonly goods: string; }
	| { readonly kind: "register"; };

/*
================
stallCellArt

CIFStallSlot_UpdateContents 0x5B0500 and Clear 0x5B06F0 select these backplates.
================
*/
export function stallCellArt( filled: boolean ): string {
	return nativeImage( filled ? "Media/interface/stall/stl_slot_02.ddj" : "Media/interface/stall/stl_slot_05.ddj" );
}

/*
================
stallTradingPresentation

Native 0x5A2140 selects both status resources and the owner/visitor gates.
The resource file's unpadded icon name is replaced before the window paints.
================
*/
export function stallTradingPresentation( owner: boolean, open: boolean ) {
	return {
		icon: nativeImage( "Media/interface/stall/stl_condition_icon_" + (open ? "01" : "02") + ".ddj" ),
		status: open ? "UIIT_STT_TRADING_NOW" : "UIIT_STT_STALL_MODIFYING",
		toggle: open ? "UIIT_STT_END_STALL" : "UIIT_STT_START_STALL",
		canModify: owner && !open,
		slotAlpha: !owner && !open ? CLOSED_VISITOR_SLOT_ALPHA / OPAQUE : 1
	};
}

/*
================
StallChatEntry

One row of the stall window's chat module: a player's channel-9 line,
printed "name:text", or one of the stall's own system lines.
================
*/
export type StallChatEntry =
	| { readonly kind: "chat"; readonly line: ChatLine; }
	| { readonly kind: "system"; readonly line: StallLine; };
