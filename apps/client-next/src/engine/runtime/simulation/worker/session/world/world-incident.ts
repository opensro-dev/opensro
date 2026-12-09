/*
===========================================================================

world-incident.ts - the world session's failure reasons and incident reports

The socket closes on the client side, so the server only sees a disconnect:
the client reports what failed and on which frame (client_incident.go).
This file builds those reports and the failure reasons the world session
(world.ts) raises; the session owns when to raise and report them.

Degraded reports are the owners' skipped cosmetic steps, non-fatal, with the
same evidence as a fatal one (the frame and the #800 journal). Each code is
reported once per diagnostic session, and at most DEGRADED_CODES_PER_SESSION
codes: one bad item cannot flood the Agent.

===========================================================================
*/
import { lostAnswer } from "./retry-policy";
import {
	type ClientIncident,
	DEGRADED_CODES_PER_SESSION,
	type Degradation,
	INCIDENT_DUMP_BYTES,
	INCIDENT_MESSAGE_LENGTH,
	MOVEMENT_RECEIPT_TIMEOUT,
	type NetworkFailure,
	TARGET_RELEASE_TIMEOUT,
	TRANSPORT_STALLED,
	type WireFrame
} from "@/engine/contracts/network";
// A reported stack keeps at most this many characters.
const STACK_LIMIT = 8192;
const HEX_RADIX = 16;
const HEX_BYTE_DIGITS = 2;
// Joins a diagnostic session and a degraded code into one ledger key.
const DEGRADATION_KEY_SEPARATOR = "|";
export const GENERIC_FAILURE_MESSAGE = "A game error interrupted your session.";
const LOST_ITEM_MESSAGE = "Item synchronization timed out. Please reconnect.";
// The lost-answer causes that name their own lane; every other lost answer
// reads as an item synchronization timeout.
const LOST_ANSWER_MESSAGES = new Map<unknown, string>( [
	[ MOVEMENT_RECEIPT_TIMEOUT, "Movement synchronization timed out. Please reconnect." ],
	[ TARGET_RELEASE_TIMEOUT, "Target synchronization timed out. Please reconnect." ]
] );
// The failure codes that decide an incident's kind before the frame does.
const KIND_BY_CODE = new Map<string, ClientIncident["kind"]>( [
	[ "unsupported_feature", "unsupported" ],
	[ "reference_loading_failed", "asset" ],
	[ "out_of_memory", "runtime" ]
] );
export const STALL_FAILURE: NetworkFailure = {
	category: "unknown",
	code: TRANSPORT_STALLED,
	message: "The connection stalled. Reconnecting..."
};
// The server's resume grace ended before this client came back (a
// background tab can wake too late): an expected end the player is told
// about, not a game error.
export const RESUME_EXPIRED_FAILURE: NetworkFailure = {
	category: "expected",
	code: "resume_expired",
	message: "Your session ended while the connection was gone. Please log in again."
};
// A refused entry is the server's designed answer, not a packet the client
// failed to apply.
export const ENTRY_REFUSED_FAILURE: NetworkFailure = {
	category: "expected",
	code: "enter_world_refused",
	message: "The server refused the world entry."
};
export const REFERENCE_FAILURE: NetworkFailure = {
	category: "unknown",
	code: "reference_loading_failed",
	message: "Game data could not be loaded. Please try again."
};

/*
================
IncidentScene

Where the session stood when it reported: shared by fatal and degraded
reports.
================
*/
export interface IncidentScene {
	readonly session: string | undefined;
	readonly phase: string;
	readonly character: string;
	readonly region: number | undefined;
	readonly journal: readonly number[];
}

/*
================
FailureReport
================
*/
export interface FailureReport {
	readonly id: string;
	readonly error: string;
	readonly frame: WireFrame | undefined;
	readonly reason: NetworkFailure | undefined;
	// The session the failure happened on, so this report joins the
	// transport's own session lines (#2558).
	readonly transportSession: string | undefined;
	readonly scene: IncidentScene;
}

/*
================
newIncidentId
================
*/
export function newIncidentId(): string {
	return crypto.randomUUID().replaceAll( "-", "" );
}

/*
================
inboundAge

How long ago the last frame arrived, for the lost-answer incidents: the
network owner's event-clock stamp (receivedAt), so this age and the close
detail's silence are the same number in two units (#1474).
================
*/
export function inboundAge( receivedAt: number ): string {
	if ( !Number.isFinite( receivedAt ) ) return "no frame received yet";
	return `last inbound ${Math.max( 0, Math.round( performance.now() - receivedAt ) )} ms ago`;
}

/*
================
failureIncident
================
*/
export function failureIncident( report: FailureReport ): ClientIncident {
	const { error, frame, reason, scene } = report;
	return {
		id: report.id,
		stack: reason?.stack,
		category: reason?.category,
		session: scene.session,
		transportSession: report.transportSession,
		code: reason?.code ?? (frame ? "packet_application_failed" : "connection_closed"),
		kind: incidentKind( reason, frame ),
		// The detail rides only in the report: the retry rule matches the bare error.
		message: (reason?.detail ? error + " (" + reason.detail + ")" : error).slice( 0, INCIDENT_MESSAGE_LENGTH ),
		...frameEvidence( frame ),
		phase: scene.phase,
		character: scene.character,
		region: scene.region,
		journal: scene.journal
	};
}

/*
================
degradedIncident
================
*/
export function degradedIncident( degradation: Degradation, scene: IncidentScene ): ClientIncident {
	return {
		id: newIncidentId(),
		category: "degraded",
		session: scene.session,
		code: degradation.code,
		kind: "degraded",
		message: degradation.message.slice( 0, INCIDENT_MESSAGE_LENGTH ),
		...frameEvidence( degradation.frame ),
		phase: scene.phase,
		character: scene.character,
		region: scene.region,
		journal: scene.journal
	};
}

/*
================
incidentKind
================
*/
function incidentKind( reason: NetworkFailure | undefined, frame: WireFrame | undefined ): ClientIncident["kind"] {
	const byCode = KIND_BY_CODE.get( reason?.code ?? "" );
	if ( byCode ) return byCode;
	if ( frame ) return "packet";
	return reason?.category === "software" ? "runtime" : "transport";
}

/*
================
frameEvidence

The failing frame's opcode, size and first INCIDENT_DUMP_BYTES as hex.
================
*/
function frameEvidence( frame: WireFrame | undefined ) {
	if ( !frame ) return {};
	const dump = frame.payload.subarray( 0, INCIDENT_DUMP_BYTES );
	return {
		opcode: frame.opcode,
		payload: Array.from( dump, byte => byte.toString( HEX_RADIX ).padStart( HEX_BYTE_DIGITS, "0" ) ).join( "" ),
		payloadSize: frame.payload.byteLength
	};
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
stepFailure

A live step's throw as the failure text and reason. A lost answer is not a
game error: every such lane resumes through the bootstrap, which rebuilds
the state the request left pending. An engine out-of-memory refusal is not
a game error either: the step only met the heap's limit, and reload is the
remedy (oom: network.ts outOfMemoryFailure of the same throw). A lost answer
keeps precedence: its throw never reads as a refusal.
================
*/
export function stepFailure(
	error: unknown,
	inbound: string,
	oom: NetworkFailure | null
): { message: string; reason: NetworkFailure; } {
	const cause = error instanceof Error ? error.cause : undefined;
	const stack = stackOf( error );
	if ( lostAnswer( cause ) ) {
		const message = LOST_ANSWER_MESSAGES.get( cause ) ?? LOST_ITEM_MESSAGE;
		return {
			message: `${String( error )}; ${inbound}`,
			reason: { category: "unknown", code: cause as string, message, stack }
		};
	}
	return {
		message: String( error ),
		reason: {
			category: "software",
			code: oom ? oom.code : "simulation_failed",
			message: oom ? oom.message : GENERIC_FAILURE_MESSAGE,
			stack
		}
	};
}

/*
================
idleStepFailure

The same refusal rule for the step that runs off the live world: memory
names itself, anything else is a simulation failure.
================
*/
export function idleStepFailure( error: unknown, oom: NetworkFailure | null ): NetworkFailure {
	return oom ?? {
		category: "software",
		code: "simulation_failed",
		message: GENERIC_FAILURE_MESSAGE,
		stack: stackOf( error )
	};
}

/*
================
bootstrapFailure
================
*/
export function bootstrapFailure( error: unknown ): NetworkFailure {
	return {
		category: "software",
		code: "bootstrap_invalid",
		message: "Game data could not be applied. Please try again.",
		stack: stackOf( error )
	};
}

/*
================
createDegradationLedger

The degraded codes reported, keyed "<diagnostic session>|<code>".
================
*/
export function createDegradationLedger() {
	const reported = new Set<string>();
	return {
		/*
		================
		admit

		True the first time a code is seen in a session, while the session
		has reported fewer than DEGRADED_CODES_PER_SESSION codes.
		================
		*/
		admit( session: string, code: string ): boolean {
			const key = session + DEGRADATION_KEY_SEPARATOR + code;
			if ( reported.has( key ) ) return false;
			if ( codesReported( reported, session ) >= DEGRADED_CODES_PER_SESSION ) return false;
			reported.add( key );
			return true;
		}
	};
}

/*
================
codesReported
================
*/
function codesReported( reported: ReadonlySet<string>, session: string ): number {
	const prefix = session + DEGRADATION_KEY_SEPARATOR;
	let codes = 0;
	for ( const key of reported ) {
		if ( key.startsWith( prefix ) ) codes++;
	}
	return codes;
}
