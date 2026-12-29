/*
===========================================================================

awaken-stones.ts - the Awaken Stone request and its answers (#4574)

Port-only, later-native (v1.696), behind the server's SRO_AWAKEN_STONES: the
later client's own pair, 0x7568 and 0xB568 (the server's
item/alchemy/awakenwire.go; change both together).

	request  [2][0x14]                          stop the upgrade
	         [1][0x14][2][gear][stone]          upgrade
	answer   [2][0x14][u16 code]                refused
	         [1][0x14][2]                       the upgrade stopped
	         [1][0x14][1][n] n x [slot][u16 left]
	             [u32 made][gear][stone][item]  done; item only when made is set

===========================================================================
*/
import type { AwakenRequest } from "@/engine/contracts/item-process";
import { AWAKEN_RESULT_OPCODE } from "@/engine/contracts/opcodes";
import type { SystemNotice } from "./system-notices";

const START = 1;
const STOP = 2;
const UPGRADE = 0x14;
const REQUEST_SLOTS = 2;

const DONE = 1;
const REFUSED = 2;
const REFUSED_LENGTH = 4;
const FINISHED = 1;
const STOPPED = 2;
const STOPPED_LENGTH = 3;
const FINISHED_HEADER = 4;
const STACK_LENGTH = 3;
// The u32 result and the two slots after the stacks.
const RESULT_LENGTH = 6;
const RESULT_TARGET = 4;

// The later client has several refusal codes and one line for them all.
const REFUSED_TEXT = "UIIT_MSG_UPGRADE_CONDITION_TYPE_ERROR";
const STOPPED_TEXT = "UIIT_MSG_UPGRADE_CANCEL";
const MADE_TEXT = "UIIT_MSG_UPGRADE_SUCCESS";
const FAILED_TEXT = "UIIT_MSG_UPGRADE_FAIL_BREAKDOWN";

export type AwakenAnswer =
	| { readonly kind: "refused"; }
	| { readonly kind: "stopped"; }
	// The new item's body follows at offset when made is set.
	| {
		readonly kind: "done";
		readonly stacks: readonly { readonly slot: number; readonly left: number; }[];
		readonly made: boolean;
		readonly target: number;
		readonly offset: number;
	};

/*
================
awakenPayload
================
*/
export function awakenPayload( { target, stone }: AwakenRequest ): Uint8Array {
	return Uint8Array.of( START, UPGRADE, REQUEST_SLOTS, target, stone );
}

/*
================
awakenStopPayload
================
*/
export function awakenStopPayload(): Uint8Array {
	return Uint8Array.of( STOP, UPGRADE );
}

/*
================
decodeAwakenAnswer
================
*/
export function decodeAwakenAnswer( payload: Uint8Array ): AwakenAnswer {
	const [result, kind, state] = payload;
	if ( kind !== UPGRADE ) throw Error( "Invalid awaken answer" );
	if ( result === REFUSED && payload.length === REFUSED_LENGTH ) return { kind: "refused" };
	if ( result === DONE && state === STOPPED && payload.length === STOPPED_LENGTH ) return { kind: "stopped" };
	if ( result !== DONE || state !== FINISHED ) throw Error( "Invalid awaken answer" );
	return finishedAnswer( payload );
}

/*
================
finishedAnswer
================
*/
function finishedAnswer( payload: Uint8Array ): AwakenAnswer {
	const view = new DataView( payload.buffer, payload.byteOffset, payload.byteLength );
	const count = payload[FINISHED_HEADER - 1] ?? 0, at = FINISHED_HEADER + count * STACK_LENGTH;
	const offset = at + RESULT_LENGTH;
	if ( payload.length < offset ) throw Error( "Invalid awaken result" );
	const made = view.getUint32( at, true ) !== 0;
	if ( made === (payload.length === offset) ) throw Error( "Invalid awaken item" );
	const stacks = Array.from( { length: count }, ( _, i ) => FINISHED_HEADER + i * STACK_LENGTH )
		.map( start => ({ slot: payload[start]!, left: view.getUint16( start + 1, true ) }) );
	return { kind: "done", stacks, made, target: payload[at + RESULT_TARGET]!, offset };
}

/*
================
answerText
================
*/
function answerText( answer: AwakenAnswer ): string {
	if ( answer.kind === "refused" ) return REFUSED_TEXT;
	if ( answer.kind === "stopped" ) return STOPPED_TEXT;
	return answer.made ? MADE_TEXT : FAILED_TEXT;
}

/*
================
awakenNotice

The chat line of any answer, or null for any other frame.
================
*/
export function awakenNotice( opcode: number, payload: Uint8Array ): SystemNotice | null {
	if ( opcode !== AWAKEN_RESULT_OPCODE ) return null;
	return { key: answerText( decodeAwakenAnswer( payload ) ), value: 0, nativeType: 0 };
}
