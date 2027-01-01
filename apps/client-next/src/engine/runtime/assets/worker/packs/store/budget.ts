/*
===========================================================================

budget.ts - how many bytes the store may keep

The budget is a share of the origin quota, between MIN_BUDGET_BYTES and
MAX_BUDGET_BYTES: browsers grant an origin 60% of the disk (Chrome,
Safari) or the smaller of 10% and 10 GiB (Firefox best effort), so the
whole game fits on most machines and a player who explores never
re-downloads areas already visited. The quota is read again at most once
per ESTIMATE_INTERVAL_MS, before a write.

A browser that hides its quota gets the largest budget. Its real limit is
learnt from the first put it refuses: what the store holds once room is
made is the most it may hold for the rest of the session (publication.ts
learnCeiling).

The whole game must fit as the store keeps it, unpacked: the install list
of 31 December 2026 is 48,612 files, 2.8 GiB in the packs and 6.2 GiB
here. Under the former 4 GiB the download could not end: past that it
evicted one part of the game for the next, and fetched it again at the
next visit.

===========================================================================
*/

import { quotaHidden } from "@/engine/foundation/assets/persistent-storage";
import { admit } from "./admission";
import { leastRecent } from "./inventory";
import type { StoreState } from "./state";

export const MIN_BUDGET_BYTES = 512 * 1024 * 1024;
const MAX_BUDGET_BYTES = 8 * 1024 * 1024 * 1024;
// Share of the origin quota this store may fill; the rest stays for the
// origin's other storage. Of Firefox's 10 GiB it leaves the game its room.
const QUOTA_SHARE = 0.75;
// How long a quota estimate serves before the next write reads it again.
const ESTIMATE_INTERVAL_MS = 60000;

/*
================
budgetFromQuota
================
*/
export function budgetFromQuota( quota: number | undefined ) {
	if ( !quota ) return MIN_BUDGET_BYTES;
	if ( quotaHidden( quota ) ) return MAX_BUDGET_BYTES;
	return Math.min( MAX_BUDGET_BYTES, Math.max( MIN_BUDGET_BYTES, Math.floor( quota * QUOTA_SHARE ) ) );
}

/*
================
refreshBudget

The budget from a fresh quota estimate, when the last is old enough. A
failed estimate keeps the budget it had. Before any has succeeded that is
only the least budget: the next write asks again, and until one answers
nothing stored is evicted for it (publication.ts makeRoom). It used to stand
for a minute, and one write of it threw a downloaded game away down to
512 MiB. A browser without estimates has the least budget for good.
================
*/
export async function refreshBudget( state: StoreState ) {
	if ( performance.now() - state.estimatedAt < ESTIMATE_INTERVAL_MS ) return;
	state.estimatedAt = performance.now();
	try {
		const estimate = await admit( state.admission, async () => navigator.storage?.estimate?.() );
		state.quotaHidden = quotaHidden( estimate?.quota );
		state.budget = Math.min( state.budgetOf( estimate?.quota ), state.ceiling );
		state.budgetRead = true;
	} catch {
		if ( !state.budgetRead ) state.estimatedAt = -Infinity;
	}
}

/*
================
hasSpareRoom

Whether length more bytes fit without evicting anything this release
serves: within the budget, or in the place of an entry no admitted
manifest names (an older release's, first in the LRU order). A store not
yet listed, or whose budget is not read yet, has room as far as anyone
knows; its next write finds out.
================
*/
export function hasSpareRoom( state: StoreState, length: number ) {
	const inventory = state.inventory;
	if ( !inventory.entries || !state.budgetRead || inventory.total + length <= state.budget ) return true;
	const next = leastRecent( inventory );
	return next !== undefined && !inventory.sizes.has( next[0] );
}
