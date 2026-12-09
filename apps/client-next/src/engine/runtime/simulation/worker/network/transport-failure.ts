/*
===========================================================================

transport-failure.ts - why a transport ended, in the words a report keeps

The failure reasons the network owner (network.ts) ends a session with:
the server's goodbye, a link that closed or failed, a packet the consumer
could not apply, and an engine's out-of-memory refusal. closeDetail is the
one fact line a lost link reports: what the browser knew when it went away
(GH #1428, #2148).

===========================================================================
*/
import type { NetworkFailure, WireFrame } from "@/engine/contracts/network";
// A server close reason is free text; the report keeps a short, plain copy.
const CLOSE_REASON_LENGTH = 64;
const NON_PRINTABLE = /[^\x20-\x7e]/g;
const MS_PER_SECOND = 1000;
const SECONDS_DECIMALS = 1;
// A reported stack keeps at most this many characters.
const STACK_LIMIT = 8192;
// The two shapes an engine refuses an allocation in (isOutOfMemoryFailure).
const OUT_OF_MEMORY_PATTERN = /^(RangeError: )?(out of memory|array buffer allocation failed)/i;
const GENERIC_FAILURE_MESSAGE = "A game error interrupted your session.";
const CONNECTION_FAILED_MESSAGE = "Connection lost. Please reconnect.";
const CONNECTION_UNKNOWN_MESSAGE = "Connection lost. The cause is unknown.";
const SESSION_ENDED_MESSAGE = "Your session ended.";
const SERVER_ENDED_MESSAGE = "The server ended your connection.";
const UNSUPPORTED_FEATURE = "unsupported_feature";
// The server's goodbye reasons (envelope.go ByeReason), by code. An
// expected one ends the session without an incident and tells the player
// why; the rest are unknown losses.
const GOODBYES: readonly { name: string; expected: boolean; message?: string; }[] = [
	{ name: "normal", expected: true, message: SESSION_ENDED_MESSAGE },
	{ name: "protocol error", expected: false },
	{ name: "hello timeout", expected: false },
	{ name: "idle timeout", expected: false },
	{ name: "slow consumer", expected: false },
	{ name: "shutdown", expected: true, message: "The server is restarting." },
	{ name: "replaced", expected: true, message: "This session was replaced by another login." },
	{ name: "server busy", expected: false },
	{ name: "unauthorized", expected: true, message: "Your session authorization ended." },
	// Port-only, not native: the server's SRO_VPN_BLOCK lists refused the
	// connection's address (a VPN switched on after login).
	{ name: "address refused", expected: true, message: "Connections from VPN or proxy addresses are not allowed." }
];

/*
================
CloseFacts

What the browser knows when a socket goes away (GH #1428).
================
*/
export interface CloseFacts {
	readonly transport: string;
	readonly code: number;
	readonly reason: string;
	readonly wasClean: boolean;
	readonly errored: boolean;
	readonly sinceLastFrameMs: number | null;
	readonly openForMs: number | null;
	readonly online: boolean;
	// Where the link dialed, origin and path only (never a query, which may
	// carry a ticket): a socket that never opened names the address that
	// refused it (2026-12-08: a preview's shard route pointed at a port with
	// nothing behind it, and the bench read only "Transport connection failed").
	readonly endpoint?: string;
}

/*
================
seconds
================
*/
function seconds( ms: number ): string {
	return (ms / MS_PER_SECOND).toFixed( SECONDS_DECIMALS ) + " s";
}

/*
================
closeDetail

One line for the incident report: the link's close code and reason,
whether the close was clean, whether an error event preceded it, how long
since the last inbound frame and how long the link was open, and the
browser's online flag. 1006 with a long silence reads as a network drop;
a clean server code with a reason reads as a server close. A WebTransport
session that errored arrives as code -1, its "error event" the rejection
itself (GH #2148).
================
*/
export function closeDetail( facts: CloseFacts ): string {
	const reason = facts.reason.replace( NON_PRINTABLE, "?" ).slice( 0, CLOSE_REASON_LENGTH );
	return [
		facts.transport + " " + facts.code + (reason ? ' "' + reason + '"' : ""),
		facts.wasClean ? "clean" : "not clean",
		...(facts.errored ? [ "after an error event" ] : []),
		facts.sinceLastFrameMs === null ?
			"no frame received" :
			"last frame " + seconds( facts.sinceLastFrameMs ) + " ago",
		facts.openForMs === null ? "never opened" : "open " + seconds( facts.openForMs ),
		facts.online ? "online" : "offline",
		...(facts.endpoint ? [ "to " + facts.endpoint ] : [])
	].join( ", " );
}

/*
================
stackOf
================
*/
function stackOf( error: unknown ): string | undefined {
	return error instanceof Error ? error.stack?.slice( 0, STACK_LIMIT ) : undefined;
}

/*
================
isOutOfMemoryFailure

Engines refuse an allocation in two shapes: a RangeError naming memory
("Array buffer allocation failed"), or a bare thrown string. The incident
in #2299 read "out of memory" with no error-class prefix, so it was the
string, and the test reads the stringified value to catch both. The
refusal is not the applying packet's fault: the heap was already at its
limit when an ordinary packet applied, so it classifies apart from
packet_application_failed and tells the player the one remedy.
================
*/
export function isOutOfMemoryFailure( error: unknown ): boolean {
	return OUT_OF_MEMORY_PATTERN.test( String( error ) );
}

/*
================
outOfMemoryFailure

The failure an out-of-memory refusal reports, or null when the error is
not one. Every catch that can meet the refusal - packet application, the
receive path, a world step - asks here, so the code that routes the
incident to "runtime" and the reload remedy (the only fix a player has)
live once. The refusal says nothing about the work in flight, so no
catch may let it wear that work's classification.
================
*/
export function outOfMemoryFailure( error: unknown ): NetworkFailure | null {
	if ( !isOutOfMemoryFailure( error ) ) return null;
	return {
		category: "software",
		code: "out_of_memory",
		message: "The game ran out of memory. Please reload the page to keep playing.",
		stack: stackOf( error )
	};
}

/*
================
serverGoodbye

The server's BYE as the session's end: the failure text and its reason.
================
*/
export function serverGoodbye( reason: number ): { error: string; failure: NetworkFailure; } {
	const known = GOODBYES[reason];
	return {
		error: `Server ended transport session: ${known?.name ?? "unknown"} (${reason})`,
		failure: {
			category: known?.expected ? "expected" : "unknown",
			code: `server_bye_${reason}`,
			message: known?.message ?? SERVER_ENDED_MESSAGE
		}
	};
}

/*
================
closedFailure

A link that closed after the WELCOME. A goodbye (the socket's clean 1000,
the WebTransport close code 0) ends the session as expected, no incident,
and the player is told the session ended rather than that the cause is
unknown. Every other close keeps the one code; the detail line names its
cause (GH #2148).
================
*/
export function closedFailure( goodbye: boolean, detail: string ): NetworkFailure {
	return {
		category: goodbye ? "expected" : "unknown",
		code: "connection_closed",
		message: goodbye ? SESSION_ENDED_MESSAGE : CONNECTION_UNKNOWN_MESSAGE,
		detail
	};
}

/*
================
connectionFailed

A link that failed: an errored socket, or a WebTransport path that died
with no socket left to take its connect over.
================
*/
export function connectionFailed( detail?: string ): NetworkFailure {
	const failure: NetworkFailure = {
		category: "connection",
		code: "connection_failed",
		message: CONNECTION_FAILED_MESSAGE
	};
	return detail === undefined ? failure : { ...failure, detail };
}

/*
================
protocolFailure

The default reason of a failure that named none: a frame being applied
failed it, or the transport protocol did.
================
*/
export function protocolFailure( frame: WireFrame | undefined ): NetworkFailure {
	return {
		category: "software",
		code: frame ? "packet_application_failed" : "transport_protocol_failed",
		message: GENERIC_FAILURE_MESSAGE
	};
}

/*
================
packetFailure

A consumer's throw while applying a frame. A feature the client does not
support says so; memory names itself.
================
*/
export function packetFailure( error: unknown ): NetworkFailure {
	const oom = outOfMemoryFailure( error );
	if ( oom ) return oom;
	const unsupported = error instanceof Error && error.cause === UNSUPPORTED_FEATURE;
	return {
		category: "software",
		code: unsupported ? UNSUPPORTED_FEATURE : "packet_application_failed",
		message: unsupported ? "An unsupported game operation interrupted your session." : GENERIC_FAILURE_MESSAGE,
		stack: stackOf( error )
	};
}
