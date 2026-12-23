/*
===========================================================================

socket-alchemy.ts - the socket alchemy request and its answers (#3911)

Port-only, not native to v1.150, behind the server's SRO_SOCKET_ALCHEMY: the
later client's own pair, 0x716A and 0xB16A (the server's
item/alchemy/socketwire.go; change both together).

	request  [1][9]                        stop the insertion
	         [2][9][target][stone][index]  put a stone in a socket
	         [3][8][target][index]         make a socket
	         [4][10][target][index]        destroy a socket's stone
	answer   [2][action][u16 code]         refused
	         [1][1][9]                     the insertion stopped
	         [1][action][target][item]     done

===========================================================================
*/
import type { SocketAlchemyAction, SocketAlchemyRequest } from "@/engine/contracts/item-process";
import { SOCKET_ALCHEMY_RESULT_OPCODE } from "@/engine/contracts/opcodes";
import type { SystemNotice } from "./system-notices";

const CANCEL_ACTION = 1;
const INSERT_KIND = 9;
const MAKE_KIND = 8;
const REMOVE_KIND = 10;
const ACTIONS: Readonly<Record<SocketAlchemyAction, number>> = { insert: 2, make: 3, remove: 4 };
const DONE = 1;
const REFUSED = 2;
const REFUSED_LENGTH = 4;
const STOPPED_LENGTH = 3;
const DONE_HEADER = 3;

// The v1.696 client's own line for each of the server's refusals
// (item/alchemy/socket.go).
const REFUSAL_TEXTS = new Map<number, string>( [
	[ 0x6c06, "UIIT_STT_SOCKETERR_NOT_ABNORMAL" ],
	[ 0x6c08, "UIIT_STT_SOCKETERR_NOT_EXIST_RECIPE" ],
	[ 0x6c09, "UIIT_STT_SOCKETERR_OVERFLOW_RESERVED_SOCKET_HOLE_COUNT" ],
	[ 0x6c0a, "UIIT_STT_SOCKETERR_CANT_HOLE_PUNCHING_THIS_ITEM" ],
	[ 0x6c0b, "UIIT_STT_SOCKETERR_THIS_HOLE_PUNCHED_ALREADY" ],
	[ 0x6c0c, "UIIT_STT_SOCKETERR_SAME_SOCKET_STONE_IS_INSERTED" ],
	[ 0x6c0d, "UIIT_STT_SOCKETERR_THERE_IS_NO_EMPTY_HOLE" ],
	[ 0x6c0e, "UIIT_STT_SOCKETERR_THE_ITEM_ISNT_PARING_THIS_SOCKET_STONE" ],
	[ 0x6c0f, "UIIT_STT_SOCKETERR_THIS_HOLE_USED_ALREADY" ],
	[ 0x6c10, "UIIT_STT_SOCKETERR_ITEM_LEVEL_LESS_THAN_THIS_SOCKET_STONE" ],
	[ 0x6c11, "UIIT_STT_SOCKETERR_THIS_HOLE_IS_EMPTY" ],
	[ 0x6c13, "UIIT_STT_SOCKETERR_ITS_NOT_SOCKET_STUFF" ]
] );
const UNKNOWN_REFUSAL_TEXT = "UIIT_STT_SOCKETERR_NOT_ABNORMAL";

export type SocketAlchemyAnswer =
	| { readonly kind: "refused"; readonly code: number; }
	| { readonly kind: "stopped"; }
	// The item's body follows at offset.
	| { readonly kind: "done"; readonly action: SocketAlchemyAction; readonly target: number; readonly offset: number; };

/*
================
socketAlchemyPayload
================
*/
export function socketAlchemyPayload( request: SocketAlchemyRequest ): Uint8Array {
	const action = ACTIONS[request.action];
	if ( request.action === "insert" ) {
		return Uint8Array.of( action, INSERT_KIND, request.target, request.stone!, request.index );
	}
	return Uint8Array.of(
		action,
		request.action === "make" ? MAKE_KIND : REMOVE_KIND,
		request.target,
		request.index
	);
}

/*
================
socketAlchemyCancelPayload
================
*/
export function socketAlchemyCancelPayload(): Uint8Array {
	return Uint8Array.of( CANCEL_ACTION, INSERT_KIND );
}

/*
================
decodeSocketAlchemyAnswer
================
*/
export function decodeSocketAlchemyAnswer( payload: Uint8Array ): SocketAlchemyAnswer {
	if ( payload[0] === REFUSED && payload.length === REFUSED_LENGTH ) {
		return { kind: "refused", code: payload[2]! | payload[3]! << 8 };
	}
	if ( payload[0] !== DONE || payload.length < STOPPED_LENGTH ) throw Error( "Invalid socket alchemy answer" );
	if ( payload[1] === CANCEL_ACTION ) {
		if ( payload.length !== STOPPED_LENGTH || payload[2] !== INSERT_KIND ) {
			throw Error( "Invalid socket alchemy stop" );
		}
		return { kind: "stopped" };
	}
	const action = (Object.keys( ACTIONS ) as SocketAlchemyAction[]).find( name => ACTIONS[name] === payload[1] );
	if ( !action || payload.length === DONE_HEADER ) throw Error( "Invalid socket alchemy result" );
	return { kind: "done", action, target: payload[2]!, offset: DONE_HEADER };
}

/*
================
socketAlchemyNotice

The line a refused request shows, or null for any other frame.
================
*/
export function socketAlchemyNotice( opcode: number, payload: Uint8Array ): SystemNotice | null {
	if ( opcode !== SOCKET_ALCHEMY_RESULT_OPCODE || payload[0] !== REFUSED ) return null;
	const answer = decodeSocketAlchemyAnswer( payload );
	const key = answer.kind === "refused" ? REFUSAL_TEXTS.get( answer.code ) : undefined;
	return { key: key ?? UNKNOWN_REFUSAL_TEXT, value: 0, nativeType: 0 };
}
