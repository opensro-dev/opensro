/*
===========================================================================

storage-transfer.ts - the slot a storage quick-transfer move fills

Port-only, custom. v1.150 has no bag <-> warehouse quick-transfer at
all: every withdraw or deposit drag names its own destination slot.
This gives Withdraw All / Deposit All (storage-take-all-run.ts) the
same destination rule cos-transfer.ts's cosQuickDestination already
gives the bag <-> companion quick transfer, for the bag <-> warehouse
direction instead.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { sameStackIdentity, stackable } from "./container-transfer";

/*
================
storageQuickDestination

The slot a quick withdraw or deposit fills: a stack of the same item in
[start, end) that still has room, else the first free slot there, else
none. A full stack never qualifies, for the same reason cosQuickDestination
excludes one: the server would only trade its count with the source.
================
*/
export function storageQuickDestination(
	item: InventoryItem,
	destItems: readonly InventoryItem[],
	start: number,
	end: number,
	caps: ReadonlyMap<number, number>
): number | null {
	const cap = caps.get( item.refObjId ) ?? 1;
	if ( stackable( item ) ) {
		const stack = destItems.find( row =>
			row.slot >= start && row.slot < end && sameStackIdentity( item, row ) && row.quantity < cap
		);
		if ( stack ) return stack.slot;
	}
	const used = new Set( destItems.map( row => row.slot ) );
	for ( let slot = start; slot < end; slot++ ) if ( !used.has( slot ) ) return slot;
	return null;
}

/*
================
storageRow
Keep item identity separate from quantity so a partial stack can resume.
================
*/
export function storageRow( item: InventoryItem ) {
	const identity = JSON.stringify( [
		item.refObjId,
		item.plus,
		item.variance,
		item.magic,
		item.sockets,
		item.binding,
		item.durability,
		item.prizeClaim,
		item.summon?.gid,
		item.summon?.refObjId,
		item.rentExpiresUnixMs,
		item.transformRefObjId,
		item.gachaPrize
	] );
	return { slot: item.slot, identity, quantity: item.quantity };
}
