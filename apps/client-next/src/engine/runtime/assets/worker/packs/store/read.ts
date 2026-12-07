/*
===========================================================================

read.ts - verified bytes read back from the store

A read answers from the key's shard, or from the legacy cache, whose
bytes are then queued for their shard. A failed read is a miss, never an
asset failure: the caller downloads the bytes instead. A backend read
rejection is not evidence that the stored entry is corrupt; only
observed metadata or completed bytes justify its removal.

===========================================================================
*/

import { isResponseByteLimitError, readBytes } from "@/engine/foundation/assets/read-bytes";
import { admit, release, trackCleanup } from "./admission";
import { INCOMPLETE_ASSET_MESSAGE } from "./failures";
import { forget, touch } from "./inventory";
import { cacheFor, type Shards, storeKey } from "./keys";
import { openStore } from "./open";
import { enqueue, remove } from "./publication";
import { noteFailure, type StoreState } from "./state";

type Bytes = Uint8Array<ArrayBuffer>;

/*
================
StoredRead

One read's question: a digest of an origin, its stored length, and the
caller's cancellation.
================
*/
type StoredRead = { origin: string; digest: string; length: number; signal?: AbortSignal; };

/*
================
Claim

The matched response whose body this read still owns: released when the
read ends, unless its body read was admitted and took it over.
================
*/
type Claim = { response: Response | undefined; };

/*
================
hasStored

Whether verified bytes are stored, without reading them: null when the
store cannot answer (suspended, saturated, failed). Absent and unknown
differ: the background installer must not fetch what it cannot store.
================
*/
export async function hasStored(
	state: StoreState,
	origin: string,
	digest: string,
	signal?: AbortSignal
): Promise<boolean | null> {
	try {
		signal?.throwIfAborted();
		const shards = await openStore( state, signal );
		if ( !shards ) return null;
		const url = storeKey( origin, digest );
		// Presence needs no body: dispose hands it to cleanup at settlement,
		// before the slot frees (store/admission.ts), whether or not this
		// caller waits.
		const dispose = ( response: Response | undefined ) => release( state.admission, response );
		const response = await admit( state.admission, () => cacheFor( shards, url ).match( url ), {
			signal,
			dispose
		} );
		if ( !response ) return false;
		touch( state.inventory, url );
		return true;
	} catch ( error ) {
		if ( !signal?.aborted ) noteFailure( state, "has", error );
		signal?.throwIfAborted();
		return null;
	}
}

/*
================
readStored

A digest's verified bytes, or null.
================
*/
export async function readStored( state: StoreState, want: StoredRead ): Promise<Bytes | null> {
	const claim: Claim = { response: undefined };
	try {
		return await readEntry( state, want, claim );
	} catch ( error ) {
		if ( !want.signal?.aborted ) noteFailure( state, "read", error );
		want.signal?.throwIfAborted();
		return null;
	} finally {
		release( state.admission, claim.response );
	}
}

/*
================
readEntry
================
*/
async function readEntry( state: StoreState, want: StoredRead, claim: Claim ): Promise<Bytes | null> {
	want.signal?.throwIfAborted();
	const url = storeKey( want.origin, want.digest );
	if ( state.removals.has( url ) ) return null;
	const shards = await openStore( state, want.signal );
	if ( !shards ) return null;
	const { response, older } = await matchEntry( state, shards, url, want.signal );
	claim.response = response;
	if ( !response ) {
		forget( state.inventory, url );
		state.inventory.touched.delete( url );
		state.counters.misses++;
		return null;
	}
	if ( Number( response.headers.get( "content-length" ) ) !== want.length || !response.body ) {
		void remove( state, want.origin, want.digest );
		state.counters.misses++;
		return null;
	}
	const bytes = await admit( state.admission, deadline => storedBody( state, want, claim, deadline ), {
		signal: want.signal
	} );
	want.signal?.throwIfAborted();
	if ( bytes.length !== want.length ) {
		void remove( state, want.origin, want.digest );
		throw Error( INCOMPLETE_ASSET_MESSAGE );
	}
	state.counters.hits++;
	touch( state.inventory, url );
	if ( older ) {
		state.counters.legacyHits++;
		void enqueue( state, want.origin, want.digest, bytes );
	}
	return bytes;
}

/*
================
matchEntry

The key's response from its shard, or, when the shards hold no copy, from
the legacy cache (named in older, for its bytes to move).
================
*/
async function matchEntry( state: StoreState, shards: Shards, url: string, signal?: AbortSignal ) {
	const abandoned = ( response: Response | undefined ) => release( state.admission, response );
	let response = await admit( state.admission, () => cacheFor( shards, url ).match( url ), { signal, abandoned } );
	const older = response ? null : state.legacy;
	if ( older ) response = await admit( state.admission, () => older.match( url ), { signal, abandoned } );
	return { response, older };
}

/*
================
storedBody

The matched body read whole, once admitted: body ownership transfers
only then. An expired read is carried into cancellation with no
admission gap.
================
*/
function storedBody( state: StoreState, want: StoredRead, claim: Claim, deadline: AbortSignal ) {
	const body = claim.response!.body!;
	claim.response = undefined;
	return readBytes( body, want.length, {
		signal: deadline,
		onCancel: completion => trackCleanup( state.admission, completion, deadline.aborted )
	} ).catch( error => {
		refuseCut( state, want, deadline, error );
		throw error;
	} );
}

/*
================
refuseCut

A body that broke its stored length on a read nobody cancelled: the
entry is removed.
================
*/
function refuseCut( state: StoreState, want: StoredRead, deadline: AbortSignal, error: unknown ) {
	if ( !isResponseByteLimitError( error ) || want.signal?.aborted || deadline.aborted ) return;
	void remove( state, want.origin, want.digest );
}
