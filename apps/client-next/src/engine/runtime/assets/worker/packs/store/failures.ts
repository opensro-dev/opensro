/*
===========================================================================

failures.ts - the words a failed store operation is reported by

Cache failure is an optional-storage failure, never an asset admission
failure: it is counted (store/state.ts noteFailure) and reported in the
store's stats by one enumerated reason. Bug reports carry no free-form
text, so the browser's message is read here and dropped.

===========================================================================
*/

import type { AssetStoreFailureReason } from "@/engine/contracts/assets";
import { isResponseByteLimitError } from "@/engine/foundation/assets/read-bytes";

// The deadline the admission queue gives an operation; its rejection is a
// slow backend, not a store that cannot be listed.
export const CACHE_TIMEOUT_MESSAGE = "Cache operation timed out";
// The refusals the admission queue raises itself.
export const CACHE_SUSPENDED_MESSAGE = "Cache suspended";
export const CACHE_QUEUE_FULL_MESSAGE = "Cache queue full";
export const INCOMPLETE_ASSET_MESSAGE = "Incomplete persistent asset";
// Chrome's refusal of keys() on a cache past its query limit
// (kErrorQueryTooLarge, #4370).
const TOO_LARGE_MESSAGE = "Operation too large";
// The origin's refusal of a put for quota.
export const QUOTA_ERROR = "QuotaExceededError";
// DOMException names the browser raises when Cache Storage itself is not
// available to this origin (a private window, blocked storage, a broken
// backend).
const UNAVAILABLE_ERRORS = new Set( [ "SecurityError", "InvalidStateError", "UnknownError", "NotAllowedError" ] );

/*
================
failureReason

The enumerated word for a failed store operation's error
(AssetStoreFailureReason).
================
*/
export function failureReason( error: unknown ): AssetStoreFailureReason {
	const name = error instanceof Error ? error.name : "";
	const message = error instanceof Error ? error.message : "";
	if ( message === CACHE_TIMEOUT_MESSAGE ) return "timeout";
	if ( message === CACHE_SUSPENDED_MESSAGE ) return "suspended";
	if ( message === CACHE_QUEUE_FULL_MESSAGE ) return "queue-full";
	if ( name === QUOTA_ERROR ) return "quota";
	if ( message.includes( TOO_LARGE_MESSAGE ) ) return "too-large";
	if ( message === INCOMPLETE_ASSET_MESSAGE || isResponseByteLimitError( error ) ) return "corrupt";
	if ( UNAVAILABLE_ERRORS.has( name ) ) return "unavailable";
	return "other";
}

/*
================
isQuotaRefusal

Whether a put failed because the origin's quota is full.
================
*/
export function isQuotaRefusal( error: unknown ) {
	return error instanceof DOMException && error.name === QUOTA_ERROR;
}

/*
================
isTimeout

Whether an operation failed on its own deadline.
================
*/
export function isTimeout( error: unknown ) {
	return error instanceof Error && error.message === CACHE_TIMEOUT_MESSAGE;
}
