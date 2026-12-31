/*
===========================================================================

transfer.go - a type-0x00 slot-to-slot transfer: equip gates and the
merge, split and swap legs

Split from inventory.go (which keeps the item rows, the container and the
drop and grant operations): Transfer, its leg and result types, and the
port-only retained-oversized-stack rule its split leg and the container
transfer (containertransfer.go) consult.

===========================================================================
*/
package inventory

import "opensro.online/server/internal/game/item/wire"

// TransferLeg names which leg of the client's CPSMission_MergeOrSwapItems
// an applied type-0x00 transfer took. The values match the reference
// fixture's log strings so server logs line up across the two
// implementations.
type TransferLeg string

const (
	// LegMove is the plain move into an empty destination.
	LegMove TransferLeg = "move"
	// LegSwap is the full swap with an occupied destination (also how an
	// equip and its swap-back seat).
	LegSwap TransferLeg = "swap"
	// LegMerge poured the whole source stack in; the source row is gone.
	LegMerge TransferLeg = "merge"
	// LegMergeCapped filled the destination to the cap and spilled the
	// remainder back into the source slot.
	LegMergeCapped TransferLeg = "merge-capped"
	// LegMergeSwapCounts hit a destination already AT the cap: the two
	// counts swap.
	LegMergeSwapCounts TransferLeg = "merge-swapCounts"
	// LegSplit took part of the source stack into an empty slot.
	LegSplit TransferLeg = "split"
)

// TransferResult describes an applied type-0x00 transfer.
/*
================
TransferResult
================
*/
type TransferResult struct {
	SourceSlot uint8
	DestSlot   uint8
	Leg        TransferLeg
	// SourceQuantity and DestQuantity are the ABSOLUTE post-transfer counts.
	// SourceQuantity is zero when the source row emptied.
	SourceQuantity uint16
	DestQuantity   uint16
	// SourceRemoved is true when the source ROW was deleted outright, which
	// only a full merge does. A move or swap keeps the row (at its new
	// slot); whether the source SLOT emptied follows from Leg.
	SourceRemoved bool
}

// Transfer applies a type-0x00 item operation with the full native routing:
// the equip gates on both directions, then the merge/split/swap legs of
// the client's CPSMission_MergeOrSwapItems.
//
// quantity is the wire quantity field. It only drives the SPLIT leg - the
// native merge ignores it and combines the full counts - and a whole-stack
// quantity into an empty slot is a plain move, not a split.
//
// stackCap is the source item's iMax (RefItemData+0x1a8, the itemdata
// MaxStack column), which this package has no reader for; callers source it
// from their reference data, gated on IsEtcStackableTypeFlags (an item
// outside the stackable-ETC class carries cap 1). The cap is forced to 1
// unless BOTH slots are in the bag band: equipment rows are a different
// native record and keep the plain swap.
//
// Equipment gates, in fixture order:
//
//   - a destination in 0..12 validates the source item's socket class
//     (EquipSocketForTypeFlags) and the clothes/hard exclusivity
//     (ClothesHardExclusivityConflict, bug C).
//   - a source in 0..12 with an OCCUPIED destination is an equip too: the
//     swap seats the occupant in the vacated socket (the full swap of
//     client CPSMission_MergeOrSwapItems writes BOTH records), so the
//     occupant faces the same socket-class and exclusivity gates against
//     the vacated slot. Without this the measured
//     back door put a chest piece in the weapon socket.
//
// DEVIATION: sourceSlot == destSlot is refused. The native client cannot
// compose it (a drag onto itself is a no-op), and the reference fixture's
// merge leg would eat the row.
/*
================
Transfer
================
*/
func (inv *Inventory) Transfer(sourceSlot, destSlot uint8, quantity uint16, stackCap uint16) (TransferResult, *Fault) {
	var out TransferResult

	if !inv.validSlot(sourceSlot) || !inv.validSlot(destSlot) || sourceSlot == destSlot {
		return out, newFault(wire.ErrCodeInvalidRequest, "slotOutOfRange")
	}
	sourceIndex := inv.indexOf(sourceSlot)
	if sourceIndex < 0 {
		return out, newFault(wire.ErrCodeInvalidRequest, "sourceSlotEmpty")
	}

	// Forward equip gates: the source item is moving INTO a socket. The
	// requirement checks bracket the exclusivity scan in the native
	// full-mask order (client CSOItem_Query_789C60: level/stats/gender ->
	// 0x080 -> country).
	if inv.equipmentSlot(destSlot) {
		socket, equipable := EquipSocketForTypeFlags(inv.items[sourceIndex].TypeFlags)
		if !equipable {
			return out, newFault(wire.ErrCodeCantEquip, "notEquipable")
		}
		if !SocketAccepts(socket, destSlot) {
			return out, newFault(wire.ErrCodeCantEquip, "wrongSocket")
		}
		if inv.Requirements != nil {
			if fault := inv.Requirements.PreExclusivity(inv.items[sourceIndex]); fault != nil {
				return out, fault
			}
		}
		if _, conflict := ClothesHardExclusivityConflict(inv.items, inv.items[sourceIndex].TypeFlags); conflict {
			return out, newFault(wire.ErrCodeExclusiveArmorMix, "clothesHardArmorExclusivity")
		}
		if inv.Requirements != nil {
			if fault := inv.Requirements.PostExclusivity(inv.items[sourceIndex]); fault != nil {
				return out, fault
			}
		}
	}

	destIndex := inv.indexOf(destSlot)

	// Swap-back equip gates: moving OUT of a socket onto an occupied slot
	// seats that occupant in the socket, so the occupant is an incoming
	// equip too. The exclusivity scan runs against the CURRENT worn rows,
	// the vacating source piece included - native walks all six sockets
	// unconditionally, with no departing-socket exclusion.
	if inv.equipmentSlot(sourceSlot) && destIndex >= 0 {
		socket, equipable := EquipSocketForTypeFlags(inv.items[destIndex].TypeFlags)
		if !equipable {
			return out, newFault(wire.ErrCodeCantEquip, "notEquipable")
		}
		if !SocketAccepts(socket, sourceSlot) {
			return out, newFault(wire.ErrCodeCantEquip, "wrongSocket")
		}
		if inv.Requirements != nil {
			if fault := inv.Requirements.PreExclusivity(inv.items[destIndex]); fault != nil {
				return out, fault
			}
		}
		if _, conflict := ClothesHardExclusivityConflict(inv.items, inv.items[destIndex].TypeFlags); conflict {
			return out, newFault(wire.ErrCodeExclusiveArmorMix, "clothesHardArmorExclusivity")
		}
		if inv.Requirements != nil {
			if fault := inv.Requirements.PostExclusivity(inv.items[destIndex]); fault != nil {
				return out, fault
			}
		}
	}

	bothInBag := inv.bagSlot(sourceSlot) && inv.bagSlot(destSlot)
	// The server's inventory slot-move dispatch moves or swaps a
	// summoner item inside the owner's bag even while its companion is
	// summoned; only cross-container transfers and equipment sockets
	// reject an active summon.
	summonerGate := summonerTransferFault
	if bothInBag && inv.bagStart > 0 {
		summonerGate = summonerItemFault
	}
	if fault := summonerGate(inv.items[sourceIndex]); fault != nil {
		return out, fault
	}
	if destIndex >= 0 {
		if fault := summonerGate(inv.items[destIndex]); fault != nil {
			return out, fault
		}
	}
	if wire.IsCosSummoner(inv.items[sourceIndex].TypeFlags) || (destIndex >= 0 && wire.IsCosSummoner(inv.items[destIndex].TypeFlags)) {
		stackCap = 1
	}
	cap := stackCap
	if !bothInBag || cap < 1 {
		cap = 1
	}
	stackable := cap > 1
	sourceCount := inv.items[sourceIndex].Quantity
	if sourceCount == 0 {
		sourceCount = 1
	}

	// SPLIT-REQUEST VALIDATION. The native quantity dialog can only emit
	// 1..stackCount-1 (the spinner caps at one below the stack), so any
	// other partial amount targeting an EMPTY bag slot is malformed; without
	// this guard it would fall through to the move leg and silently become
	// a whole-stack move. quantity == stackCount is NOT a split: that is the
	// plain two-click move of a whole stackable, and it must keep reaching
	// the swap/move leg.
	// Port-only, not native: retained elixir and stone stacks need to divide
	// after their operator cap returns to one. This does not enable merging.
	splittable := stackable || (bothInBag && retainedOversizedStack(inv.items[sourceIndex], stackCap))
	if bothInBag && splittable && destIndex < 0 && quantity != sourceCount {
		// Per-cause notice bytes (the client's
		// CGInterface_ShowSystemNotification copy): zero asks for a positive
		// number (01:29), over-stack says fewer-than-remain (01:14). Retail
		// UI clamps the divide input to [1, stack-1] before composing, so
		// both are hostile/malformed-packet guards - the split keeps the
		// semantically matching notice for each cause instead of collapsing
		// both onto 0x14.
		if quantity < 1 {
			return out, newFault(wire.ErrCodePositiveNumberOnly, "splitQuantityNotPositive")
		}
		if quantity > sourceCount-1 {
			return out, newFault(wire.ErrCodeInputFewerThanRemain, "splitQuantityOverRemain")
		}
	}

	// Port-only (#6120): the client would merge this pair, a hidden mark
	// keeps it apart; a swap would leave the client one stack short.
	if stackable && destIndex >= 0 && hiddenMarkMergeRefused(inv.items[destIndex], inv.items[sourceIndex]) {
		return out, newFault(wire.ErrCodeCannotBeMerged, "hiddenMarkMerge")
	}

	out.SourceSlot = sourceSlot
	out.DestSlot = destSlot

	switch {
	// MERGE: same active ref id, stackable class. Ignores the wire quantity
	// and combines the FULL counts, exactly like native - the qty field only
	// drives the split leg.
	case stackable && destIndex >= 0 && stackIdentityMatches(inv.items[destIndex], inv.items[sourceIndex]):
		destCount := inv.items[destIndex].Quantity
		if destCount == 0 {
			destCount = 1
		}
		transfer := TransferSlotStack(sourceCount, destCount, cap)
		switch {
		case transfer.SourceRemainder == 0:
			// The destination takes everything and the source slot empties.
			out.Leg = LegMerge
			out.SourceRemoved = true
		case destCount != cap:
			// Fill the destination, spill the remainder back to the source.
			out.Leg = LegMergeCapped
		default:
			// A destination already AT the cap swaps counts.
			out.Leg = LegMergeSwapCounts
		}
		inv.items[destIndex].Quantity = transfer.DestCount
		out.DestQuantity = transfer.DestCount
		out.SourceQuantity = transfer.SourceRemainder
		if out.SourceRemoved {
			inv.items = append(inv.items[:sourceIndex], inv.items[sourceIndex+1:]...)
		} else {
			inv.items[sourceIndex].Quantity = transfer.SourceRemainder
		}

	// PARTIAL SPLIT: only into an EMPTY slot and only for less than the
	// whole stack.
	case splittable && destIndex < 0 && quantity > 0 && quantity < sourceCount:
		splitRow := splitInventoryRow(inv.items[sourceIndex], destSlot, quantity)
		inv.items = append(inv.items, splitRow)
		inv.items[sourceIndex].Quantity = sourceCount - quantity
		out.Leg = LegSplit
		out.SourceQuantity = sourceCount - quantity
		out.DestQuantity = quantity

	// FULL SWAP - also how native performs a plain move: it swaps the item
	// with the empty destination record.
	default:
		inv.items[sourceIndex].Slot = destSlot
		if inv.items[sourceIndex].Summon != nil {
			inv.items[sourceIndex].Summon.InventorySlot = destSlot
		}
		out.DestQuantity = sourceCount
		if destIndex >= 0 {
			inv.items[destIndex].Slot = sourceSlot
			if inv.items[destIndex].Summon != nil {
				inv.items[destIndex].Summon.InventorySlot = sourceSlot
			}
			swappedCount := inv.items[destIndex].Quantity
			if swappedCount == 0 {
				swappedCount = 1
			}
			out.Leg = LegSwap
			out.SourceQuantity = swappedCount
		} else {
			out.Leg = LegMove
		}
	}

	return out, nil
}

/*
================
retainedOversizedStack

Port-only, not native: SRO_STACK_SIZES, SRO_CHRISTMAS_REWARD_STACKS
(enterworld/rewardstacks.go) and SRO_UNICORN_LIKE_RUDOLPH
(enterworld/unicornmount.go) and SRO_BETA_STYLE_SHOP (commerce/mallstyle.go)
can leave consumable and stone rows above
their current cap after a restart with the switch off (#6251). Only their
families qualify; cargo and unrelated per-item metadata must not acquire
a new merge policy. Inventory has no cap-history marker, so eligibility
follows the type families those switches raise. Elixirs, stones,
fireworks and the ride summon can return to cap 1; only value-carrying stones may retain a
nonzero assimilation byte.
================
*/
func retainedOversizedStack(item Item, stackCap uint16) bool {
	if stackCap == 0 || item.Quantity <= stackCap || item.VarianceBits != 0 ||
		len(item.MagicOptions) != 0 || item.Data != 0 || item.Summon != nil || item.TradeOwner != "" {
		return false
	}
	const itemTypeMask uint16 = 0xfffe
	flags := item.TypeFlags & itemTypeMask
	if item.Plus != 0 && !wire.EtcCarriesPlusByte(item.TypeFlags) {
		return false
	}
	switch flags {
	case wire.PackTypeFlags(3, 3, 10, 1), wire.PackTypeFlags(3, 3, 11, 1),
		wire.PackTypeFlags(3, 3, 11, 2), wire.PackTypeFlags(3, 3, 11, 7),
		wire.PackTypeFlags(3, 3, 3, 2), wire.PackTypeFlags(3, 3, 6, 1):
		return true
	}
	if stackCap == 1 {
		return false
	}
	switch flags {
	case wire.PackTypeFlags(3, 3, 9, 0):
		return item.RefObjID == wire.JewelBoxRefID
	case wire.PackTypeFlags(3, 3, 1, 1), wire.PackTypeFlags(3, 3, 1, 2), wire.PackTypeFlags(3, 3, 1, 3),
		wire.PackTypeFlags(3, 3, 1, 4), wire.PackTypeFlags(3, 3, 1, 9), wire.PackTypeFlags(3, 3, 2, 1),
		wire.PackTypeFlags(3, 3, 2, 6), wire.PackTypeFlags(3, 3, 2, 7), wire.PackTypeFlags(3, 3, 10, 2),
		// The winter rewards: scrolls and the summon boxes.
		wire.PackTypeFlags(3, 3, 13, 1),
		wire.PackTypeFlags(3, 3, 15, 1), wire.PackTypeFlags(3, 3, 15, 2):
		return true
	default:
		return false
	}
}
