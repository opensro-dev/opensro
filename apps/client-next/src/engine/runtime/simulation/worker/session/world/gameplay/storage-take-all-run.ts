/*
===========================================================================

storage-take-all-run.ts - one warehouse Withdraw All or Deposit All run,
one move at a time

Port-only, custom (the server's SRO_STORAGE_TAKE_ALL, off unless the
shard turns it on). The Withdraw All / Deposit All buttons beside an
open warehouse's own sort button start a run in one direction; every
gameplay step that finds the inventory idle asks this run for the next
source item and sends it through the warehouse's ordinary move request,
the destination chosen by storage-transfer.ts, so exactly one move is
ever in flight. A new run replaces the old one.

A run ends, without touching the warehouse again, when:
- the source side (the warehouse, or the bag between the equipment and
  the bag end) is empty;
- all remaining slots have been refused or have no destination;
- the warehouse is gone or locked: closed, a trade, a shop or another
  window pinning the inventory;
- the player gives another inventory command (gameplay cancels the run,
  same as it cancels a sort);
- the move budget runs out.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";

// One move empties one source slot; twice the source side's starting
// count plus slack is never reached by a run that makes progress.
const MOVE_BUDGET_SLACK = 2;
const REJECTED_MOVE = "Inventory rejected: ";

export type StorageTakeAllDirection = "withdraw" | "deposit";

/*
================
StorageTakeAllFrame

What one step reads: the source side's items, whether a request is in
flight, the inventory's last refusal and whether a window locks it.
================
*/
export interface StorageTakeAllFrame {
	readonly items: readonly Pick<InventoryItem, "slot">[];
	readonly pending: boolean;
	readonly error: string | null;
	readonly locked: boolean;
}

/*
================
StorageTakeAllMove
================
*/
export interface StorageTakeAllMove {
	readonly source: number;
}

/*
================
StorageTakeAllStep
================
*/
export interface StorageTakeAllStep {
	readonly move: StorageTakeAllMove | null;
	readonly ended: boolean;
}

const IDLE: StorageTakeAllStep = { move: null, ended: false } as const;
const ENDED: StorageTakeAllStep = { move: null, ended: true } as const;

/*
================
createStorageTakeAllRun
================
*/
export function createStorageTakeAllRun() {
	let direction: StorageTakeAllDirection | null = null;
	const skipped = new Set<number>();
	let source: number | undefined;
	let moves = 0, budget = 0;

	/*
	================
	skipSource

	Leave this item in place for the rest of the run.
	================
	*/
	function skipSource() {
		if ( source !== undefined ) skipped.add( source );
		source = undefined;
	}

	/*
	================
	stop
	================
	*/
	function stop() {
		direction = null;
		source = undefined;
		skipped.clear();
		moves = 0;
		budget = 0;
	}

	return {
		skipSource,
		/*
		================
		start

		Move every item out of the warehouse (withdraw) or into it
		(deposit). occupied is the source side's item count now, which
		bounds the move budget.
		================
		*/
		start( target: StorageTakeAllDirection, occupied: number ) {
			stop();
			direction = target;
			budget = MOVE_BUDGET_SLACK * Math.max( 0, occupied ) + MOVE_BUDGET_SLACK;
		},
		/*
		================
		cancel
		================
		*/
		cancel() {
			const was = direction !== null;
			stop();
			return was;
		},
		/*
		================
		active
		================
		*/
		active() {
			return direction !== null;
		},
		/*
		================
		direction

		The direction a run is moving, or null when none is active.
		================
		*/
		direction() {
			return direction;
		},
		/*
		================
		step

		The source slot to move now, or null. A run that ends in this
		step returns ended, so the caller republishes its state. The
		caller picks the move's destination (storage-transfer.ts) and
		sends it through the warehouse's ordinary move request, cancelling
		the run if that composition throws.
		================
		*/
		step( frame: StorageTakeAllFrame ): StorageTakeAllStep {
			if ( direction === null || frame.pending ) return IDLE;
			// The inventory clears its error on every request it sends, so an
			// error after our own move is that move's refusal.
			if ( source !== undefined && frame.error?.startsWith( REJECTED_MOVE ) ) skipSource();
			if ( source !== undefined && frame.error !== null ) {
				stop();
				return ENDED;
			}
			const next = frame.items.find( item => !skipped.has( item.slot ) );
			if ( frame.locked || !next || moves >= budget ) {
				stop();
				return ENDED;
			}
			source = next.slot;
			moves++;
			return { move: { source }, ended: false };
		}
	};
}

export type StorageTakeAllRun = ReturnType<typeof createStorageTakeAllRun>;
