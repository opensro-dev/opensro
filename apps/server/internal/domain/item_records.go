/*
===========================================================================

item_records.go - the port's persistent item identity counter

Port-only, custom (SRO_SERVER_MISSIONS, owner decision F10). The port
gives an equipment item a persistent identity (InventoryRow.RecordID)
the first time it is successfully reinforced while the Server Mission
Engine runs. Identities come from one shard-wide counter that only moves
forward and is written in the same transaction as the item that takes
the identity, so no identity is ever handed out twice.

Allocated identities live above ItemRecordBase. Nothing else in the port
assigns RecordID (a split zeroes it, inventory.splitInventoryRow), so
the range is the allocator's alone.

===========================================================================
*/
package domain

// ItemRecordBase is the first identity the allocator hands out (2^56):
// far above any native item serial a row could ever have carried, so an
// allocated identity cannot meet an imported one.
const ItemRecordBase uint64 = 1 << 56

/*
================
ItemRecordCounter

Next is the identity the next allocation takes; zero before the first.
================
*/
type ItemRecordCounter struct {
	Next uint64 `json:"next,string"`
}
