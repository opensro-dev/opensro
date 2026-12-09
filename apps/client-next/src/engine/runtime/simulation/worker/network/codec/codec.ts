/*
===========================================================================

codec.ts - the world transport envelope: frame bytes, HELLO, WELCOME, ACK

Encodes and decodes the transport frames the network owner (network.ts)
sends and receives. The server's envelope.go is the wire authority.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
// Value imports here stay relative: perf tools and script tests load
// this file in Node, which does not resolve the "@/" alias (so no viewOf).
import { WELCOME_RESUMED, WELCOME_RESUMED_OFFSET, WELCOME_TOKEN_OFFSET } from "../../../../../contracts/network.ts";
import { ENTER_WORLD_OPCODE, TRANSPORT_HELLO_OPCODE } from "../../../../../contracts/opcodes.ts";
// Wire authority: apps/server/internal/transport/envelope.go (protocol v2).
const SERVER_LIMIT = 16 << 20, CLIENT_LIMIT = 64 << 10;
// The session-internal range (envelope.go maxReservedOpcode): HELLO,
// WELCOME, PING, PONG, BYE. Frames above it count on the stream position.
export const MAX_RESERVED_OPCODE = 5;
export const OP_STREAM_ACK = 0x000b;
export const OP_TRANSPORT_REPORT = 0x000c;
// Why a connect is not on the fastest transport (#1449), the transport
// report's reason byte (envelope.go): none, the client cannot attempt
// QUIC here, the attempt timed out, it was refused, it closed early.
export const FALLBACK_NONE = 0;
export const FALLBACK_UNSUPPORTED = 1;
export const FALLBACK_TIMEOUT = 2;
export const FALLBACK_REFUSED = 3;
export const FALLBACK_CLOSED_EARLY = 4;
// A frame: [opcode u16 LE][payload].
const OPCODE_BYTES = 2;
const MAX_OPCODE = 0xffff;
// The version byte HELLO carries and WELCOME answers with.
const TRANSPORT_PROTOCOL_VERSION = 2;
// HELLO: [ver u8][resumeLen u8][resume][ticketLen u16 LE][ticket]
// [lastApplied u32 LE, only with a resume token].
const HELLO_RESUME_OFFSET = 2;
const HELLO_FIXED_BYTES = 4;
const RESUME_TOKEN_BYTES = 16;
const MAX_TICKET_BYTES = 512;
const STREAM_POSITION_BYTES = 4;
// The transport report: [version u8][reason u8].
const TRANSPORT_REPORT_VERSION = 1;
// WELCOME: [ver u8][resumed u8][sessionID u64 LE][tokenLen u8][token].
const WELCOME_BYTES = 27;
const WELCOME_SESSION_OFFSET = 2;
const WELCOME_TOKEN_LENGTH_OFFSET = 10;
// EnterWorld: u16 LE length-prefixed fields: division, character, token,
// and the optional held session-constants digest (#4421).
const FIELD_PREFIX_BYTES = 2;
const MAX_FIELD_BYTES = 0xffff;
const ENTER_WORLD_TOKEN_FIELD = 2;
const ENTER_WORLD_DIGEST_FIELD = 3;
// The server refuses a longer digest, so the same cap is spent here first.
const MAX_DIGEST_BYTES = 128;

/*
================
createCodec
================
*/
export function createCodec() {
	const text = new TextEncoder();
	return {
		/*
		================
		encode
		================
		*/
		encode( frame: WireFrame ): Uint8Array<ArrayBuffer> {
			if (
				!Number.isInteger( frame.opcode ) || frame.opcode < 0 || frame.opcode > MAX_OPCODE ||
				frame.payload.byteLength + OPCODE_BYTES > CLIENT_LIMIT
			) {
				throw new Error( "Invalid outbound frame" );
			}
			const bytes = new Uint8Array( frame.payload.byteLength + OPCODE_BYTES );
			new DataView( bytes.buffer ).setUint16( 0, frame.opcode, true );
			bytes.set( frame.payload, OPCODE_BYTES );
			return bytes;
		},
		/*
		================
		decode
		================
		*/
		decode( bytes: Uint8Array ): WireFrame {
			if ( bytes.byteLength < OPCODE_BYTES || bytes.byteLength > SERVER_LIMIT ) {
				throw new Error( "Invalid inbound frame length" );
			}
			return {
				opcode: new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength ).getUint16( 0, true ),
				payload: bytes.subarray( OPCODE_BYTES )
			};
		},
		/*
		================
		hello

		A resume carries the stream position this client last applied
		(u32 tail, #1466): the server re-sends what came after it.
		================
		*/
		hello( admission: string, resume: Uint8Array = new Uint8Array(), lastApplied = 0 ): WireFrame {
			const ticket = text.encode( admission );
			if (
				ticket.length < 1 || ticket.length > MAX_TICKET_BYTES ||
				(resume.length !== 0 && resume.length !== RESUME_TOKEN_BYTES)
			) {
				throw new Error( "Invalid transport admission" );
			}
			const tail = resume.length ? STREAM_POSITION_BYTES : 0;
			const payload = new Uint8Array( HELLO_FIXED_BYTES + resume.length + ticket.length + tail );
			const view = new DataView( payload.buffer );
			payload[0] = TRANSPORT_PROTOCOL_VERSION;
			payload[1] = resume.length;
			payload.set( resume, HELLO_RESUME_OFFSET );
			view.setUint16( HELLO_RESUME_OFFSET + resume.length, ticket.length, true );
			payload.set( ticket, HELLO_FIXED_BYTES + resume.length );
			if ( tail ) view.setUint32( payload.length - STREAM_POSITION_BYTES, lastApplied >>> 0, true );
			return { opcode: TRANSPORT_HELLO_OPCODE, payload };
		},
		/*
		================
		streamAck
		================
		*/
		streamAck( position: number ): WireFrame {
			const payload = new Uint8Array( STREAM_POSITION_BYTES );
			new DataView( payload.buffer ).setUint32( 0, position >>> 0, true );
			return { opcode: OP_STREAM_ACK, payload };
		},
		/*
		================
		transportReport

		The transport report (#1449), sent once after WELCOME on each attach:
		the FALLBACK_ reason this connect is not on the fastest transport
		(envelope.go owns the numbers).
		================
		*/
		transportReport( reason: number ): WireFrame {
			if ( !Number.isInteger( reason ) || reason < FALLBACK_NONE || reason > FALLBACK_CLOSED_EARLY ) {
				throw new Error( "Invalid transport fallback reason" );
			}
			return { opcode: OP_TRANSPORT_REPORT, payload: new Uint8Array( [ TRANSPORT_REPORT_VERSION, reason ] ) };
		},
		/*
		================
		welcome
		================
		*/
		welcome( payload: Uint8Array ) {
			if (
				payload.length !== WELCOME_BYTES || payload[0] !== TRANSPORT_PROTOCOL_VERSION ||
				payload[WELCOME_RESUMED_OFFSET]! > WELCOME_RESUMED ||
				payload[WELCOME_TOKEN_LENGTH_OFFSET] !== RESUME_TOKEN_BYTES
			) {
				throw new Error( "Invalid transport welcome" );
			}
			const view = new DataView( payload.buffer, payload.byteOffset, payload.byteLength );
			return {
				resumed: payload[WELCOME_RESUMED_OFFSET] === WELCOME_RESUMED,
				sessionId: view.getBigUint64( WELCOME_SESSION_OFFSET, true ),
				resume: payload.slice( WELCOME_TOKEN_OFFSET )
			};
		},
		/*
		================
		enterWorld

		A held session-constants digest (#4421) rides as one optional tail
		field after the token.
		================
		*/
		enterWorld( division: string, character: string, admission: string, sessionConstants = "" ): WireFrame {
			const parts = [ text.encode( division ), text.encode( character ), text.encode( admission ) ];
			if ( sessionConstants ) parts.push( text.encode( sessionConstants ) );
			const token = parts[ENTER_WORLD_TOKEN_FIELD]!, digest = parts[ENTER_WORLD_DIGEST_FIELD];
			if (
				parts.some( p => p.length > MAX_FIELD_BYTES ) || token.length < 1 || token.length > MAX_TICKET_BYTES ||
				(digest !== undefined && digest.length > MAX_DIGEST_BYTES)
			) {
				throw new Error( "Invalid world admission" );
			}
			const size = parts.reduce( ( sum, p ) => sum + FIELD_PREFIX_BYTES + p.length, 0 );
			if ( size + OPCODE_BYTES > CLIENT_LIMIT ) {
				throw new Error( "World admission exceeds frame limit" );
			}
			const payload = new Uint8Array( size ), view = new DataView( payload.buffer );
			let offset = 0;
			for ( const part of parts ) {
				view.setUint16( offset, part.length, true );
				payload.set( part, offset + FIELD_PREFIX_BYTES );
				offset += part.length + FIELD_PREFIX_BYTES;
			}
			return { opcode: ENTER_WORLD_OPCODE, payload };
		}
	};
}
