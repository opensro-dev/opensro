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
ever in flight. The active button stops the run.

A run ends, without touching the warehouse again, when:
- the source side (the warehouse, or the bag between the equipment and
  the bag end) is empty;
- all remaining slots have been refused or have no destination;
- the warehouse is gone or locked: closed, a trade, a shop or another
  window pinning the inventory;
- the player gives another inventory command (gameplay cancels the run,
  same as it cancels a sort);
- a response leaves a source unchanged and no other slots remain.

===========================================================================
*/

import type { InventoryItem, StoragePlan, StorageTakeAllDirection } from "@/engine/contracts/gameplay";
import { storageRow } from "@/engine/foundation/gameplay/storage-transfer";

const REJECTED_MOVE = "Inventory rejected: ";
const IDLE = { move: null, ended: false, skipped: 0 };
type Row = StoragePlan["rows"][number];

export interface StorageTakeAllFrame {
	readonly items: readonly InventoryItem[];
	readonly pending: boolean;
	readonly error: string | null;
	readonly locked: boolean;
}

/*
================
createStorageTakeAllRun
Each step consumes one confirmed row or strictly reduces its remaining quantity.
================
*/
export function createStorageTakeAllRun() {
	let direction: StorageTakeAllDirection | null = null;
	let plan: StoragePlan | null = null;
	let cursor = 0, skipped = 0;
	let sent: Row | undefined;

	/*
 ================
 stop
 ================
 */
	function stop() {
		direction = null;
		plan = null;
		sent = undefined;
		cursor = skipped = 0;
	}

	/*
 ================
 advance
 Never revisit a skipped or completed slot, even if a pickup refills it.
 ================
 */
	function advance( refused: boolean ) {
		if ( refused ) skipped++;
		cursor++;
		sent = undefined;
	}

	/*
 ================
 nextRow
 Only a previous partial move may have reduced a confirmed stack.
 ================
 */
	function nextRow( items: readonly InventoryItem[] ): Row | undefined {
		const expected = plan?.rows[cursor];
		if ( !expected ) return;
		const item = items.find( row => row.slot === expected.slot );
		if ( !item ) return;
		const row = storageRow( item );
		if ( row.identity !== expected.identity ) return;
		if ( sent ? row.quantity >= sent.quantity : row.quantity !== expected.quantity ) return;
		return row;
	}

	/*
 ================
 step
 Wait for the ordinary move response before touching any other slot.
 ================
 */
	function step( frame: StorageTakeAllFrame ) {
		if ( !plan ) return IDLE;
		if ( frame.locked || sent && !frame.pending && frame.error && !frame.error.startsWith( REJECTED_MOVE ) ) {
			stop();
			return { ...IDLE, ended: true };
		}
		if ( frame.pending ) return IDLE;
		if ( sent && frame.error ) advance( true );
		while ( cursor < plan.rows.length ) {
			const row = nextRow( frame.items );
			if ( row ) {
				sent = row;
				return { move: { source: row.slot }, ended: false, skipped: 0 };
			}
			advance( !sent || frame.items.some( item => item.slot === sent?.slot ) );
		}
		const result = { move: null, ended: true, skipped };
		stop();
		return result;
	}

	return {
		step,
		// --- Skip one full or refused destination. ---
		skipSource() {
			if ( sent ) advance( true );
		},
		// --- Begin with a fixed set of eligible rows. ---
		start( target: StorageTakeAllDirection, selection: StoragePlan ) {
			stop();
			direction = target;
			plan = selection;
		},
		// --- Cancel on a warehouse switch. ---
		matches( npc: number, guild: boolean ) {
			return plan?.npc === npc && plan.guild === guild;
		},
		// --- Cancel without issuing another move. ---
		cancel() {
			const was = direction !== null;
			stop();
			return was;
		},
		// --- Report whether either direction is moving. ---
		active() {
			return direction !== null;
		},
		// --- Report the active button. ---
		direction() {
			return direction;
		}
	};
}

export type StorageTakeAllRun = ReturnType<typeof createStorageTakeAllRun>;
