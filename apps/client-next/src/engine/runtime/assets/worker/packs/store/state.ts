/*
===========================================================================

state.ts - the persistent store's one state record

Every store module (admission, open, rebuild, publication, read) works on
this plain record; persistent.ts creates one per asset worker and is the
only owner other modules reach it through. noteFailure is the one place a
failed store operation is counted.

===========================================================================
*/

import type { AssetStoreFailure, AssetStoreOperation } from "@/engine/contracts/assets";
import { type Admission, createAdmission } from "./admission";
import { MIN_BUDGET_BYTES } from "./budget";
import { failureReason } from "./failures";
import { createInventory, type Inventory } from "./inventory";
import type { Shards } from "./keys";

/*
================
StoreCounters

What the store's stats report since the worker started.
================
*/
export type StoreCounters = {
	hits: number;
	misses: number;
	writes: number;
	evictions: number;
	skipped: number;
	// Shards dropped because they could not be listed (store/rebuild.ts).
	resets: number;
	// Reads the legacy cache answered.
	legacyHits: number;
};

/*
================
StoreState
================
*/
export type StoreState = {
	// The origin quota turned into this store's byte budget (budgetFromQuota;
	// tests inject a small one), the budget and when the quota was read.
	budgetOf: ( quota: number | undefined ) => number;
	budget: number;
	estimatedAt: number;
	// Whether budget comes from the browser yet; until then it is the least
	// budget, and nothing is evicted to fit it (store/budget.ts).
	budgetRead: boolean;
	admission: Admission;
	inventory: Inventory;
	// The shards while open (store/open.ts).
	opened: Promise<Shards | null> | null;
	// The legacy cache while it has entries to move (store/legacy.ts).
	legacy: Cache | null;
	// The serial chain every write and removal runs on (store/publication.ts).
	tail: Promise<void>;
	// Queued writes by key, each settling when its write has (enqueue), and
	// the bytes they hold.
	pending: Map<string, Promise<void>>;
	queuedBytes: number;
	removals: Map<string, Promise<void>>;
	// Whether the browser hides its quota, and the most the store may hold
	// there since a put was refused (store/publication.ts learnCeiling).
	quotaHidden: boolean;
	ceiling: number;
	// Set once the origin's quota cannot hold a pack (store/publication.ts).
	writesStopped: boolean;
	counters: StoreCounters;
	// Failed operations by kind and the latest one (noteFailure).
	failures: Record<AssetStoreOperation, number>;
	lastFailure: AssetStoreFailure | null;
};

/*
================
createStoreState
================
*/
export function createStoreState( budgetOf: ( quota: number | undefined ) => number ): StoreState {
	return {
		budgetOf,
		budget: MIN_BUDGET_BYTES,
		estimatedAt: -Infinity,
		budgetRead: false,
		quotaHidden: false,
		ceiling: Infinity,
		admission: createAdmission(),
		inventory: createInventory(),
		opened: null,
		legacy: null,
		tail: Promise.resolve(),
		pending: new Map(),
		queuedBytes: 0,
		removals: new Map(),
		writesStopped: false,
		counters: { hits: 0, misses: 0, writes: 0, evictions: 0, skipped: 0, resets: 0, legacyHits: 0 },
		failures: { open: 0, has: 0, read: 0, write: 0, remove: 0 },
		lastFailure: null
	};
}

/*
================
noteFailure

The one place a failed store operation is counted. Callers skip it for
their own cancellation, which is not a store failure.
================
*/
export function noteFailure( state: StoreState, operation: AssetStoreOperation, error: unknown ) {
	state.failures[operation]++;
	state.lastFailure = { operation, reason: failureReason( error ), atMs: performance.now() };
}
