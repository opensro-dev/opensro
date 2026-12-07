/*
===========================================================================

open.ts - the store's shards, opened once and shared by every caller

The shards and the legacy cache open together, as one admitted operation.
A failed or late open is retried by the next caller, never kept for the
session. While admission is suspended the store answers as closed.

===========================================================================
*/

import { admit, MAX_CACHE_WAITERS } from "./admission";
import { openLegacy } from "./legacy";
import { shardName, type Shards, STORE_SHARDS } from "./keys";
import { noteFailure, type StoreState } from "./state";

/*
================
openStore

The open shards, or null when the store cannot answer.
================
*/
export function openStore( state: StoreState, signal?: AbortSignal ): Promise<Shards | null> {
	if ( state.admission.stalled > 0 ) return Promise.resolve( null );
	state.opened ??= openShards( state );
	// Waiting on the shared promise is not another native storage operation.
	// Retain the waiter count until settlement, even if its caller cancels.
	signal?.throwIfAborted();
	if ( state.openingWaiters >= MAX_CACHE_WAITERS ) return Promise.resolve( null );
	state.openingWaiters++;
	return waitForOpening( state, state.opened, signal );
}

/*
================
openShards

The shared open; its failure is counted and forgotten.
================
*/
function openShards( state: StoreState ): Promise<Shards | null> {
	return admit( state.admission, () => openCaches( state ) ).catch( error => {
		noteFailure( state, "open", error );
		state.opened = null;
		return null;
	} );
}

/*
================
openCaches

Every shard, and the legacy cache when it is still kept. Without its
legacy cache the store still works, but the failure is counted: a
browser that cannot open it re-downloads everything, and diagnostics
must say why.
================
*/
async function openCaches( state: StoreState ): Promise<Shards | null> {
	if ( typeof caches === "undefined" ) return null;
	const [shards, older] = await Promise.all( [
		Promise.all( Array.from( { length: STORE_SHARDS }, ( _, n ) => caches.open( shardName( n ) ) ) ),
		openLegacy().catch( error => {
			noteFailure( state, "open", error );
			return null;
		} )
	] );
	state.legacy = older;
	return shards;
}

/*
================
waitForOpening

One caller's wait on the shared open, which its signal may end early.
================
*/
function waitForOpening( state: StoreState, opening: Promise<Shards | null>, signal?: AbortSignal ) {
	return new Promise<Shards | null>( ( resolve, reject ) => {
		const cancel = () => reject( signal!.reason );
		signal?.addEventListener( "abort", cancel, { once: true } );
		void opening.then( resolve, reject ).finally( () => {
			state.openingWaiters--;
			signal?.removeEventListener( "abort", cancel );
		} );
	} );
}
