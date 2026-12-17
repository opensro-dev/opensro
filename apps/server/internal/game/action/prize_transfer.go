/*
===========================================================================

prize_transfer.go - port-only private Magic POP transfer in personal storage

The account transaction supplies both the room and the receiving character.
The checksum guards stale confirmations. It never grants permission.

===========================================================================
*/
package action

import (
	"hash/crc32"
	"strconv"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const EnvMagicPopTransfer = "SRO_MAGIC_POP_TRANSFER"

// MagicPopTransferEnabled also drives the exported shard rules.
func MagicPopTransferEnabled() bool { return transportSwitch(EnvMagicPopTransfer) }

/*
================
transferablePrize

Only a sibling can claim. A missing, malformed or cross-division lock
must never turn an old bound item into a transferable prize.
================
*/
func transferablePrize(row domain.InventoryRow, viewer string) bool {
	if !row.RewardSale || row.WarehouseOwner == viewer || viewer == "" || !MagicPopTransferEnabled() {
		return false
	}
	division, _, valid := strings.Cut(viewer, "/")
	prefix := division + "/"
	id, err := strconv.ParseInt(strings.TrimPrefix(row.WarehouseOwner, prefix), 10, 64)
	if !valid || err != nil || id <= 0 || domain.WarehouseOwnerKey(division, id) != row.WarehouseOwner {
		return false
	}
	row.WarehouseOwner = ""
	return row.StackCount == 1 && commerce.GachaSeal(row.Codename, row.TypeFlags) && commerce.RewardSaleAllowed(row)
}

/*
================
storageBody

Foreign + account + resale is an otherwise impossible combination.
Old tabs prioritize the foreign lock. The account bit is never persisted.
================
*/
func storageBody(item inventory.Item, locked, claimable bool) []byte {
	value := item.Body()
	value.ForeignOwner = locked
	if claimable {
		value.AccountSupply = true
	}
	return value.Encode()
}

/*
================
prizeClaimID - zero is reserved for ordinary withdrawal.
================
*/
func prizeClaimID(body []byte) uint32 {
	return max(uint32(1), crc32.ChecksumIEEE(body))
}

/*
================
consumePrizeSale - the received item stays locked to this character.
================
*/
func consumePrizeSale(rows []domain.InventoryRow, slot uint8) bool {
	for i := range rows {
		if rows[i].Slot != int64(slot) {
			continue
		}
		if !commerce.RewardSaleAllowed(rows[i]) {
			return false
		}
		rows[i].RewardSale = false
		return true
	}
	return false
}

/*
================
claimStoredPrize

Validate against the same snapshot used for the move. No swap or stack.
The caller consumes the right on the receiving row only after a successful
whole move. The existing room commit rolls both sides back on any error.
================
*/
func claimStoredPrize(rows []domain.InventoryRow, viewer string, q wire.ItemMoveRequest, item inventory.Item) bool {
	for _, row := range rows {
		if row.Slot != int64(q.SourceSlot) {
			continue
		}
		if !transferablePrize(row, viewer) {
			return false
		}
		body := storageBody(item, true, true)
		return len(body) != 0 && prizeClaimID(body) == q.PrizeClaim
	}
	return false
}
