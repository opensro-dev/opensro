/*
===========================================================================

event-calls.ts - an event call's join link (port-only, custom)

SRO_EVENT_CALLS (server action/eventcall.go, wire/eventcall.go): Capture
the Flag, the Battle Arena and Styria Clash post chat calls whose
"Click here" joins the event from wherever the player stands. The chat
layout draws the link as a control whose id carries the event and its
option; a click turns that id back into the join command (0x7FE2). A
server with the switch off sends no call, so no link ever shows.

===========================================================================
*/

import type { EventCall, GameplayCommand } from "@/engine/contracts/gameplay";
import type { WireFrame } from "@/engine/contracts/network";

// The control id prefix of a call's link: event-call:<event>:<option>:<line>:<part>.
export const EVENT_CALL_ID = "event-call:";
// The link's accessible label.
export const EVENT_CALL_LABEL = "Join the event";
// The highest byte the event and option fields hold.
const EVENT_CALL_BYTE_MAX = 0xff;
// C->S, port-only: join the event a call names, {u8 event, u8 option}.
export const OP_EVENT_JOIN_REQUEST = 0x7fe2;

/*
================
eventCallControlId

The link's control id for one line (sequence) and wrapped part.
================
*/
export function eventCallControlId( call: EventCall, sequence: number, part: number ): string {
	return `${EVENT_CALL_ID}${call.event}:${call.option}:${sequence}:${part}`;
}

/*
================
eventCallFromId

The event and option a link's control id names, or null for any other
id or a malformed one.
================
*/
export function eventCallFromId( id: string ): EventCall | null {
	if ( !id.startsWith( EVENT_CALL_ID ) ) return null;
	const [event, option] = id.slice( EVENT_CALL_ID.length ).split( ":", 2 ).map( callByte );
	return event === undefined || option === undefined ? null : { event, option };
}

/*
================
eventCallCommand

The join command a link's control id asks for, or null when the id is
not an event call's link.
================
*/
export function eventCallCommand( id: string ): GameplayCommand | null {
	const call = eventCallFromId( id );
	return call ? { kind: "event-join", event: call.event, option: call.option } : null;
}

/*
================
eventJoinRequest

The 0x7FE2 frame of one join.
================
*/
export function eventJoinRequest( call: EventCall ): WireFrame {
	return { opcode: OP_EVENT_JOIN_REQUEST, payload: new Uint8Array( [ call.event, call.option ] ) };
}

/*
================
callByte

One decimal field of a link id as a byte, or undefined when it is not
one to three digits or exceeds a byte.
================
*/
function callByte( field: string ): number | undefined {
	if ( field.length === 0 || field.length > 3 || [ ...field ].some( c => c < "0" || c > "9" ) ) return undefined;
	const value = Number( field );
	return value <= EVENT_CALL_BYTE_MAX ? value : undefined;
}
