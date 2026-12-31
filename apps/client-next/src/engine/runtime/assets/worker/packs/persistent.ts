/*
===========================================================================

persistent.ts - the durable store of verified asset bytes

One owner for durable verified bytes, bounded publication and LRU order,
kept in Cache Storage keyed by content digest. Cache failure is an
optional-storage failure, never an asset admission failure.

This file is the store's face for packs.ts: one state record per asset
worker (store/state.ts) and the operations on it. Each concern has its
owner under store/:

- keys.ts: a digest's key and its shard (the 16 caches, and why);
- admission.ts: the bounded, deadlined queue every cache operation runs in;
- open.ts: the shards opened once and shared;
- legacy.ts: the v1 single cache, emptied by use until its time is over;
- budget.ts: the byte budget from the origin quota;
- inventory.ts and rebuild.ts: every stored key, its size and LRU order,
  and its rebuild from Cache Storage before the first write;
- publication.ts: writes, evictions and removals on one serial tail;
- read.ts: presence checks and reads;
- failures.ts: the enumerated reason a failure is reported by.

===========================================================================
*/

import { budgetFromQuota, hasSpareRoom } from "./store/budget";
import { storeKey } from "./store/keys";
import { enqueue, remove, write } from "./store/publication";
import { hasStored, readStored } from "./store/read";
import { createStoreState, type StoreState } from "./store/state";

// The names the store's tests and callers read here.
export { budgetFromQuota } from "./store/budget";
export { failureReason } from "./store/failures";
export { MAX_SHARD_ENTRIES } from "./store/keys";
export { LEGACY_KEEP_MS } from "./store/legacy";

type Bytes = Uint8Array<ArrayBuffer>;

/*
================
createPersistentAssets

budgetOf turns the origin quota into this store's byte budget
(budgetFromQuota; tests inject a small one).
================
*/
export function createPersistentAssets( budgetOf: ( quota: number | undefined ) => number = budgetFromQuota ) {
	const state = createStoreState( budgetOf );
	return {
		/*
		================
		has

		Whether verified bytes are stored, without reading them: null when
		the store cannot answer (store/read.ts).
		================
		*/
		has( origin: string, digest: string, signal?: AbortSignal ): Promise<boolean | null> {
			return hasStored( state, origin, digest, signal );
		},
		/*
		================
		read
		================
		*/
		read( origin: string, digest: string, length: number, signal?: AbortSignal ): Promise<Bytes | null> {
			return readStored( state, { origin, digest, length, signal } );
		},
		/*
		================
		remove
		================
		*/
		remove( origin: string, digest: string ) {
			return remove( state, origin, digest );
		},
		/*
		================
		write
		================
		*/
		write( origin: string, digest: string, bytes: Bytes ) {
			return write( state, origin, digest, bytes );
		},
		/*
		================
		enqueue
		================
		*/
		enqueue( origin: string, digest: string, bytes: Bytes ): Promise<void> {
			return enqueue( state, origin, digest, bytes );
		},
		/*
		================
		setStartup

		The admitted manifest's startup packs and members: the entries
		eviction keeps. Replacing the set releases whatever only an older
		release named.
		================
		*/
		setStartup( origin: string, digests: Iterable<string> ) {
			state.inventory.startup = new Set( Array.from( digests, digest => storeKey( origin, digest ) ) );
		},
		/*
		================
		addSizes

		The stored length of each digest an admitted manifest names (a
		pack's bytes, a member's decoded length): what the inventory
		rebuild needs instead of reading each entry. Additive, since the
		HD set's index is admitted after the main one.
		================
		*/
		addSizes( origin: string, digests: Iterable<readonly [string, number]> ) {
			for ( const [digest, length] of digests ) state.inventory.sizes.set( storeKey( origin, digest ), length );
		},
		/*
		================
		hasSpareRoom

		Whether so many more bytes fit without evicting anything this
		release serves (store/budget.ts).
		================
		*/
		hasSpareRoom: ( length: number ) => hasSpareRoom( state, length ),
		/*
		================
		flush

		Settles once every write and removal queued so far has.
		================
		*/
		flush: () => state.tail,
		/*
		================
		stats
		================
		*/
		stats: () => storeStats( state )
	};
}

/*
================
storeStats

The store's counters (AssetStoreStats), and the startup entries it holds.
================
*/
function storeStats( state: StoreState ) {
	const { failures, counters, inventory } = state;
	const entries = inventory.entries;
	return {
		hits: counters.hits,
		misses: counters.misses,
		writes: counters.writes,
		errors: failures.open + failures.has + failures.read + failures.write + failures.remove,
		failures: { ...failures },
		lastFailure: state.lastFailure,
		evictions: counters.evictions,
		queuedBytes: state.queuedBytes,
		skipped: counters.skipped,
		writesStopped: state.writesStopped,
		resets: counters.resets,
		legacyHits: counters.legacyHits,
		budget: state.budget,
		pinned: entries ? [ ...entries.keys() ].filter( url => inventory.startup.has( url ) ).length : 0
	};
}
