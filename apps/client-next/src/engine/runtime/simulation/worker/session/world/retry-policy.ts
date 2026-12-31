/*
===========================================================================

retry-policy.ts - which world-session failures retry, and how soon

A bound session retries as a resume; an entry that never bound retries the
whole admission (a fresh EnterWorld, no resume token to present), but only
on a transport-class failure. An admission refusal no retry can change is
definitive at either bound. Retries back off and stop once the server's
resume grace is spent. The world session (world.ts) owns the attempt
counters; this file owns the rule.

===========================================================================
*/
import {
	MINT_GATEWAY_CODE,
	INVENTORY_TRANSACTION_TIMEOUT,
	SHARD_STARTING_ERROR,
	TRANSPORT_CLOSED_ERROR,
	TRANSPORT_FAILED_ERROR,
	MOVEMENT_RECEIPT_TIMEOUT,
	TARGET_RELEASE_TIMEOUT,
	TRANSPORT_STALLED
} from "@/engine/contracts/network";
const RECONNECT_DELAY_MS = 250;
const MAX_RECONNECT_DELAY_MS = 4000;
// The Agent keeps a detached session resumable for its GracePeriod (30 s,
// apps/server/internal/transport/config.go). Retry for all of it: a laptop
// waking or a Wi-Fi hand-over outlasts a few fast attempts.
const RESUME_GRACE_MS = 30000;
// The failure texts the retry rule matches beside the network contract's
// errors are the world session's timeout, and a failed mint.
export const WORLD_TIMEOUT_ERROR = "World connection timed out";
const MINT_NETWORK_CODE = "MINT_NETWORK";
// The server refused the HELLO's ticket (ByeReasonUnauthorized). A ticket
// lives a minute; a hidden tab's throttled timers, or a WebTransport attempt
// that hangs before its fallback, can outlast it.
const TICKET_REFUSED = "server_bye_8";
const ADMISSION_FAILED_ERROR = "Admission request failed";
const ENTRY_RETRY_ERRORS = [
	TRANSPORT_CLOSED_ERROR,
	TRANSPORT_FAILED_ERROR,
	WORLD_TIMEOUT_ERROR,
	SHARD_STARTING_ERROR
];
// A bound session also resumes past a lost mint.
const RESUME_RETRY_ERRORS = [ ...ENTRY_RETRY_ERRORS, ADMISSION_FAILED_ERROR ];
// The mint's own errors carry no refusal code.
const AUTH_REQUIRED_ERROR = "Authentication required";
const ADMISSION_REJECTED_ERROR = "Admission rejected";
const UNCODED_MINT_ERRORS = [ AUTH_REQUIRED_ERROR, ADMISSION_REJECTED_ERROR, SHARD_STARTING_ERROR, "" ];
const MAINTENANCE_REFUSAL = "MAINTENANCE";
// Port-only, not native (the original has no self-explaining maintenance
// refusal): shown when the Agent refuses the world-entry mint with the
// MAINTENANCE code, which it only does behind SRO_MAINTENANCE_MESSAGE.
// The text is absent from both retry lists above, so the refusal is
// definitive: the player retries by hand, not the retry loop.
const MAINTENANCE_ERROR = "The server is under maintenance. Please try again later.";
// The mint refusals a retry cannot change: the ticket stays refused until
// the player acts or the window ends. INTERNAL is absent on purpose: a
// passing store failure must keep the resume retry, not end the session.
const DEFINITIVE_REFUSALS = [ MAINTENANCE_REFUSAL, "SHARD_OFFLINE", "UNKNOWN_CHARACTER", "BAD_REQUEST" ];

/*
================
RetryState

What the retry rule reads from the world session at the failure.
================
*/
export interface RetryState {
	readonly error: string;
	// The failure's code (NetworkFailure.code), "" when it named none.
	readonly closeCode: string;
	// The failure was a refusal no retry can change (DEFINITIVE_REFUSALS).
	readonly definitive: boolean;
	readonly hasWorld: boolean;
	// A resume token from the last WELCOME is held.
	readonly resumable: boolean;
	readonly entryAttempt: boolean;
	// The server's WELCOME arrived on this transport.
	readonly welcomed: boolean;
	readonly attempt: number;
	readonly now: number;
	readonly reconnectSince: number;
}

/*
================
lostAnswer

The timeouts that mean an answer was lost across the transport (doc.go
keeps no frame written to a dying socket), not a game error: each resumes
the session, whose bootstrap retires the request without replaying it.
================
*/
export function lostAnswer( cause: unknown ): boolean {
	return cause === MOVEMENT_RECEIPT_TIMEOUT || cause === INVENTORY_TRANSACTION_TIMEOUT ||
		cause === TARGET_RELEASE_TIMEOUT || cause === TRANSPORT_STALLED;
}

/*
================
mintRefusal

A failed mint as the session's failure text and refusal code. Port-only,
not native: a MAINTENANCE refusal explains itself (MAINTENANCE_ERROR);
auth and proxy failures keep their own text. Other refusals use the
generic admission failure. The code goes to the retry rule, which ends on
DEFINITIVE_REFUSALS at either bound; anything else, answerless or INTERNAL,
keeps its retry.
================
*/
export function mintRefusal( cause: unknown ): { error: string; code: string | undefined; } {
	if ( cause instanceof Error && cause.message === MINT_GATEWAY_CODE ) {
		return { error: TRANSPORT_FAILED_ERROR, code: MINT_GATEWAY_CODE };
	}
	if ( cause instanceof TypeError ) return { error: TRANSPORT_FAILED_ERROR, code: MINT_NETWORK_CODE };
	const message = cause instanceof Error ? cause.message : "";
	return {
		error: mintErrorText( message ),
		code: UNCODED_MINT_ERRORS.includes( message ) ? undefined : message
	};
}

/*
================
mintErrorText
================
*/
function mintErrorText( message: string ): string {
	if ( message === AUTH_REQUIRED_ERROR || message === SHARD_STARTING_ERROR ) return message;
	if ( message === MAINTENANCE_REFUSAL ) return MAINTENANCE_ERROR;
	return ADMISSION_FAILED_ERROR;
}

/*
================
isDefinitiveRefusal
================
*/
export function isDefinitiveRefusal( code: string | undefined ): boolean {
	return DEFINITIVE_REFUSALS.includes( code ?? "" );
}

/*
================
shouldRetry

A definitive refusal ends at either bound: the Agent refused the ticket, so
a retry cannot succeed, and in a maintenance window it would loop against
the gate. A dropped socket, a lost mint or INTERNAL keeps the retry, inside
the resume grace from the first retry. Native gameplay commands are never
replayed: a resume re-enters through its bootstrap, and an unbound attempt
has issued none. A receipt deadline can expire while the host CPU is
stalled; the resume replaces stale prediction with server state.
================
*/
export function shouldRetry( state: RetryState ): boolean {
	if ( state.definitive ) return false;
	if ( !resumeRetries( state ) && !entryRetries( state ) && !ticketRetries( state ) ) return false;
	return state.attempt === 0 || state.now - state.reconnectSince < RESUME_GRACE_MS;
}

/*
================
resumeRetries
================
*/
function resumeRetries( state: RetryState ): boolean {
	if ( !state.hasWorld || !state.resumable ) return false;
	return lostAnswer( state.closeCode ) || RESUME_RETRY_ERRORS.includes( state.error );
}

/*
================
entryRetries
================
*/
function entryRetries( state: RetryState ): boolean {
	return state.entryAttempt && !state.hasWorld && ENTRY_RETRY_ERRORS.includes( state.error );
}

/*
================
ticketRetries

A ticket refused before the WELCOME had expired on the way: every attempt
mints a new one, and the mint itself refuses an account that may not enter
(Authentication required, no retry). After the WELCOME the same goodbye
means the account was put out, and ends the session.
================
*/
function ticketRetries( state: RetryState ): boolean {
	if ( state.welcomed || state.closeCode !== TICKET_REFUSED ) return false;
	return state.hasWorld ? state.resumable : state.entryAttempt;
}

/*
================
retryDelay

Exponential backoff from RECONNECT_DELAY_MS, capped at MAX_RECONNECT_DELAY_MS.
================
*/
export function retryDelay( attempt: number ): number {
	return Math.min( RECONNECT_DELAY_MS * 2 ** attempt, MAX_RECONNECT_DELAY_MS );
}
