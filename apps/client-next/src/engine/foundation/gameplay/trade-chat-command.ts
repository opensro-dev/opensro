/*
===========================================================================

trade-chat-command.ts - the trade, stall and reserved chat commands

CIFChatViewer's command parser (v1.150 6AD990) splits the line on single
spaces and compares word 0 with each localized command:
- "/Exchange name" asks that player to trade (6ADB6B -> 6FE8F0); the
  player must be in view, and without a name nothing happens;
- "/Stall" opens the stall (6ADDC0 -> 695420 action 1009);
- "/Acquire" and "/Fight" are swallowed (6ADB0E, 6ADC1C jump straight to
  the parser's end): the line is never sent as chat and nothing happens.

The command words compare without case, as the party and premium
commands do in this port; the name keeps what was typed.

===========================================================================
*/
import type { GameplayCommand } from "@/engine/contracts/gameplay";

// 695420 case 9: the stall's action id (stall.ts).
const ACTION_STALL = 1009;
const COMMAND_SEPARATOR = " ";

export type TradeChatCommand =
	| { readonly kind: "exchange"; readonly name: string; }
	| { readonly kind: "stall"; }
	| { readonly kind: "reserved"; };

/*
================
commandWord

The localized command, compared without case, or "" when the text table
has none.
================
*/
function commandWord( copy: ( symbol: string ) => string, symbol: string ): string {
	return copy( symbol ).trim().toLowerCase();
}

/*
================
tradeChatCommand

The command a chat line names, or null when word 0 is none of them.
================
*/
export function tradeChatCommand( text: string, copy: ( symbol: string ) => string ): TradeChatCommand | null {
	const line = text.trim();
	if ( !line.startsWith( "/" ) ) return null;
	const words = line.split( COMMAND_SEPARATOR ).filter( word => word !== "" );
	const first = words[0]!.toLowerCase();
	if ( first === commandWord( copy, "UIIT_STT_CHAT_COMMAND_TRADE" ) ) {
		// 6ADB9C: fewer than two words is consumed without a request.
		return words[1] ? { kind: "exchange", name: words[1] } : { kind: "reserved" };
	}
	if ( first === commandWord( copy, "UIIT_STT_CHAT_COMMAND_STREETSTORE" ) ) return { kind: "stall" };
	if ( first === commandWord( copy, "UIIT_STT_CHAT_COMMAND_FINDUSER" ) ) return { kind: "reserved" };
	if ( first === commandWord( copy, "UIIT_STT_CHAT_COMMAND_PVP_PROPOSAL" ) ) return { kind: "reserved" };
	return null;
}

/*
================
tradeChatOrder

The request a command makes, or null where it sends nothing. The world
core finds the named player in view (as the party's named invite).
================
*/
export function tradeChatOrder( command: TradeChatCommand ): GameplayCommand | null {
	switch ( command.kind ) {
		case "exchange":
			return { kind: "exchange-request-named", name: command.name };
		case "stall":
			return { kind: "action-command", id: ACTION_STALL };
		case "reserved":
			return null;
	}
}
