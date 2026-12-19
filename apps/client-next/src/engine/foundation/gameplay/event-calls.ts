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
const EVENT_VIEW_MARKER = 0xec;
const EVENT_VIEW_BYTES = 8;
const EVENT_VIEW_ID_OFFSET = 4;
const EVENT_CALL_BYTE_MAX = 0xff;
const APPLICATION_MAX = 0xffffffff;
const ACTION_BYTES = 2;
const CANCEL_BYTES = 6;
// C->S, port-only: join the event a call names, {u8 event, u8 option}.
export const OP_EVENT_JOIN_REQUEST = 0x7fe2;

/*
================
eventCallControlId

The link's control id for one line (sequence) and wrapped part.
================
*/
export function eventCallControlId( call: EventCall, sequence: number, part: number ): string {
	const action = call.registration === undefined ? "" : "cancel:" + call.registration + ":";
	return `${EVENT_CALL_ID}${action}${call.event}:${call.option}:${sequence}:${part}`;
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
	const fields = id.slice( EVENT_CALL_ID.length ).split( ":" );
	const cancel = fields[0] === "cancel";
	if ( fields.length !== (cancel ? 6 : 4) ) return null;
	const [event, option] = fields.slice( cancel ? 2 : 0, cancel ? 4 : 2 ).map( callByte );
	if ( event === undefined || option === undefined ) return null;
	if ( !cancel ) return { event, option };
	const field = fields[1]!;
	if ( !/^[1-9][0-9]{0,9}$/.test( field ) || Number( field ) > APPLICATION_MAX ) return null;
	return { event, option, registration: Number( field ) };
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
	return call ? { kind: "event-join", ...call } : null;
}

/*
================
eventJoinRequest

The 0x7FE2 frame of one join.
================
*/
export function eventJoinRequest( call: EventCall ): WireFrame {
	if ( call.observation ) {
		const payload = new Uint8Array( EVENT_VIEW_BYTES );
		payload.set( [ call.event, call.option, EVENT_VIEW_MARKER, call.observation.stage ] );
		new DataView( payload.buffer ).setUint32( EVENT_VIEW_ID_OFFSET, call.observation.invitation, true );
		return { opcode: OP_EVENT_JOIN_REQUEST, payload };
	}
	const payload = new Uint8Array( call.registration === undefined ? ACTION_BYTES : CANCEL_BYTES );
	payload.set( [ call.event, call.option ] );
	if ( call.registration !== undefined ) {
		new DataView( payload.buffer ).setUint32( ACTION_BYTES, call.registration, true );
	}
	return { opcode: OP_EVENT_JOIN_REQUEST, payload };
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
