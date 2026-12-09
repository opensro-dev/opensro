/*
===========================================================================

attempt-evidence.ts - what one world-entry attempt received before it failed

The last failure's evidence for the world_entry_rejected incident (#2311
item 4): the phase that failed and how much wire arrived on that attempt.
The network counters are lifetime totals that survive disconnect(), so each
attempt baselines them (begin) and the failure reports only what arrived
past its attempt's baseline: a retry the server never answered must show a
silent wire, not the bytes an earlier attempt received. Without the bytes,
the next slow-entry report cannot tell a wire that never answered from one
that was still streaming its answer when the deadline fired.

===========================================================================
*/
import type { NetworkFailure } from "@/engine/contracts/network";

/*
================
EntryFailureEvidence
================
*/
export interface EntryFailureEvidence {
	readonly stage: string;
	readonly bytesReceived: number;
	readonly framesReceived: number;
	// Why the transport ended (server_bye_N when the server's BYE named it).
	readonly closeReason?: string;
	// The transport's one fact line for the end (closeDetail): code,
	// silence, whether it ever opened, the address it dialed.
	readonly detail?: string;
	// The typed refusal the mint answered with ("MAINTENANCE"), when the
	// failure was an answered refusal at all (#2557).
	readonly refusal?: string;
	// The native error code a refused EnterWorld result carried (0x11,
	// already connected: the account's world seat is held).
	readonly nativeErrorCode?: number;
}

/*
================
createAttemptEvidence
================
*/
export function createAttemptEvidence() {
	let closeCode = "", detail = "";
	// The refusal code of the mint failure being consumed, and the native
	// error code of a refused EnterWorld result: each is carried into the
	// failure that files the evidence.
	let refusal: string | undefined, nativeErrorCode: number | undefined;
	let bytesBase = 0, framesBase = 0;
	let last: EntryFailureEvidence | undefined;
	return {
		/*
		================
		begin

		Every attempt (fresh entry, resume, retry) begins here, so the
		baseline is the attempt's alone.
		================
		*/
		begin( bytes: number, frames: number ) {
			closeCode = "";
			detail = "";
			refusal = undefined;
			nativeErrorCode = undefined;
			last = undefined;
			bytesBase = bytes;
			framesBase = frames;
		},
		noteReason( reason: NetworkFailure | undefined ) {
			closeCode = reason?.code ?? "";
			detail = reason?.detail ?? "";
		},
		noteRefusal( code: string | undefined ) {
			refusal = code;
		},
		noteNativeError( code: number ) {
			nativeErrorCode = code;
		},
		// The last failure's code, "" when it named none (the retry rule's input).
		closeCode: () => closeCode,
		/*
		================
		file

		The failing attempt's evidence, as deltas from its baseline: stage,
		bytes and frames that arrived on it, never the session's whole
		history.
		================
		*/
		file( stage: string, bytes: number, frames: number ) {
			last = {
				stage,
				bytesReceived: bytes - bytesBase,
				framesReceived: frames - framesBase,
				...(closeCode ? { closeReason: closeCode } : {}),
				...(detail ? { detail } : {}),
				...(refusal ? { refusal } : {}),
				...(nativeErrorCode !== undefined ? { nativeErrorCode } : {})
			};
			refusal = undefined;
			nativeErrorCode = undefined;
		},
		// The world bound: no failure stands.
		settle() {
			last = undefined;
		},
		evidence: () => last
	};
}
