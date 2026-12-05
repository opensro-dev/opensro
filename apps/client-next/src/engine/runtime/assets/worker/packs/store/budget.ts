/*
===========================================================================

budget.ts - how many bytes the store may keep

The budget is half the origin quota, between MIN_BUDGET_BYTES and
MAX_BUDGET_BYTES: browsers grant an origin 60% of the disk (Chrome,
Safari) or the smaller of 10% and 10 GiB (Firefox best effort), so the
whole game fits on most machines and a player who explores never
re-downloads areas already visited. The quota is read again at most once
per ESTIMATE_INTERVAL_MS, before a write.

===========================================================================
*/

import { admit } from "./admission";
import type { StoreState } from "./state";

export const MIN_BUDGET_BYTES = 512 * 1024 * 1024;
const MAX_BUDGET_BYTES = 4 * 1024 * 1024 * 1024;
// Share of the origin quota this store may fill; the rest stays for the
// browser's own caches and other storage.
const QUOTA_SHARE = 0.5;
// How long a quota estimate serves before the next write reads it again.
const ESTIMATE_INTERVAL_MS = 60000;

/*
================
budgetFromQuota
================
*/
export function budgetFromQuota( quota: number | undefined ) {
	if ( !quota ) return MIN_BUDGET_BYTES;
	return Math.min( MAX_BUDGET_BYTES, Math.max( MIN_BUDGET_BYTES, Math.floor( quota * QUOTA_SHARE ) ) );
}

/*
================
refreshBudget

The budget from a fresh quota estimate, when the last is old enough. A
browser that cannot estimate keeps the budget it had.
================
*/
export async function refreshBudget( state: StoreState ) {
	if ( performance.now() - state.estimatedAt < ESTIMATE_INTERVAL_MS ) return;
	state.estimatedAt = performance.now();
	try {
		const estimate = await admit( state.admission, () => navigator.storage.estimate() );
		state.budget = state.budgetOf( estimate.quota );
	} catch {}
}
