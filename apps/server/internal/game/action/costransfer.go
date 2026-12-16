/*
===========================================================================

costransfer.go - owns costransfer behavior and its checked data boundaries

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// Both inventories belong to the same character authority transaction. Caller
// holds the division action lock; failed validation changes neither inventory.
/*
================
applyCosTransfer
================
*/
func (rt *Runtime) applyCosTransfer(c *enterworld.Character, q wire.ItemMoveRequest) OpResult {
	var questFrames []wire.Frame
	refusalCode := wire.ErrCodeInvalidRequest
	committed := rt.deps.Update(c, "player-cos-transfer", func() bool {
		bag, cos, ok := rt.ownedCOSContainer(c, q.CosGID)
		if !ok {
			return false
		}
		player := bagOf(c)
		source, dest := player, cos
		if q.MovementType == wire.MoveTypeCosToPlayer {
			source, dest = cos, player
		}
		item, present := source.At(q.SourceSlot)
		if !present {
			return false
		}
		// The dragged row is judged by the door it crosses, and so
		// is the row a swap would displace across the opposite one.
		if code, barred := rt.cosEntryRefusal(q.MovementType, item); barred {
			refusalCode = code
			return false
		}
		stackCap := rt.maxStackFor(item.TypeFlags, item.Codename)
		if code, barred := rt.displacedRefusal(q.MovementType, item, dest, q.DestSlot, stackCap); barred {
			refusalCode = code
			return false
		}
		if fault := source.TransferWholeTo(dest, q.SourceSlot, q.DestSlot, stackCap); fault != nil {
			return false
		}
		// Check publication representability before committing the stronger COS
		// record contract. This excludes bodies the durable row cannot preserve.
		candidate := *c.CompanionByGID(q.CosGID)
		candidate.Container = &domain.COSContainer{Capacity: bag.Capacity, Rows: rowsFromInvItems(cos.Items())}
		refs := rt.deps.ItemReferences().(enterworld.CharacterRefSource)
		ref, found := refs.CharacterRefByCodename(candidate.Codename)
		if !found {
			return false
		}
		if _, err := enterworld.BuildCOSRecord(&candidate, ref, rt.deps.ItemReferences()); err != nil {
			return false
		}
		// Rebuilding the player inventory detaches its summoner records. Commit
		// the bag through that new canonical pet, not the old row's pointer.
		next := *c
		next.MissionInventory = rowsFromInvItems(player.Items())
		retained := next.CompanionByGID(q.CosGID)
		if retained == nil {
			return false
		}
		retained.Container = candidate.Container
		c.MissionInventory = next.MissionInventory
		questFrames = rt.updateQuestInventory(c)
		return true
	})
	if !committed {
		return failureResult(refusalCode)
	}
	return OpResult{Frames: append([]wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: wire.NewWriter(8).U8(1).U8(q.MovementType).U32(q.CosGID).U8(q.SourceSlot).U8(q.DestSlot).Payload()}}, questFrames...)}
}

/*
================
displacedMoveType

The direction a swap's displaced row travels: against the drag.
================
*/
func displacedMoveType(movementType uint8) uint8 {
	if movementType == wire.MoveTypePlayerToCos {
		return wire.MoveTypeCosToPlayer
	}
	return wire.MoveTypePlayerToCos
}

/*
================
displacedRefusal

The refusal for the row a swap displaces into the source container,
judged by the door it crosses before anything moves (#5677). Without
this, dragging any bag row onto a cargo slot swapped the cargo into
the personal bag - trade goods included, free to be sold after a
teleport - and a barred bag row rode into the companion's bag the
other way. No refusal when the destination slot is empty, or when
the transfer only merges the two rows: a merged row never changes
container, so no door judges it.
================
*/
func (rt *Runtime) displacedRefusal(
	movementType uint8,
	item inventory.Item,
	dest *inventory.Inventory,
	destSlot uint8,
	stackCap uint16,
) (uint8, bool) {
	displaced, occupied := dest.At(destSlot)
	if !occupied || cosRowsMerge(item, displaced, stackCap) {
		return 0, false
	}
	return rt.cosEntryRefusal(displacedMoveType(movementType), displaced)
}

/*
================
cosRowsMerge

Whether TransferWholeTo would merge the two rows instead of swapping
them (its own test, shared through WholeStackIdentityMatches): a
merged destination row keeps its container, so no door judges it.
================
*/
func cosRowsMerge(source, dest inventory.Item, stackCap uint16) bool {
	return inventory.IsEtcStackableTypeFlags(source.TypeFlags) &&
		inventory.WholeStackIdentityMatches(source, dest, stackCap)
}

/*
================
cosEntryRefusal

The door a row crosses in one COS transfer direction, judged before
anything moves: cosBagEntryRefusal into the companion's bag,
playerBagEntryRefusal into the personal bag. The dragged row and the
row a swap displaces are both judged here, each by the direction it
travels (#5677).
================
*/
func (rt *Runtime) cosEntryRefusal(movementType uint8, item inventory.Item) (uint8, bool) {
	if movementType == wire.MoveTypePlayerToCos {
		return rt.cosBagEntryRefusal(item)
	}
	return playerBagEntryRefusal(item)
}

/*
================
cosBagEntryRefusal

The native allied-storage validator's bars on a row entering a
companion's bag (issue #5536), in the validator's order. Returns the
refusal byte and whether the row is barred.
================
*/
func (rt *Runtime) cosBagEntryRefusal(item inventory.Item) (uint8, bool) {
	// Port-only, not native (halloween.go): a sealed event helmet
	// never leaves for a companion's bag; bringing one back is fine.
	if rt.HalloweenHelmetSeal.Sealed(item.Codename) {
		return wire.ErrCodeCannotEnterCosBag, true
	}
	// A companion capsule never rides inside another companion:
	// the reference server's allied-storage validator refuses a
	// COS-summoner item at this door, whatever its row says
	// (issue #5536).
	if item.Summon != nil {
		return wire.ErrCodeCannotEnterCosBag, true
	}
	// A quest item never enters a companion's bag: the native
	// transfer refuses it on its TypeID class alone (3/3/9), with
	// no codename exemption, and answers with the client's
	// cannot-move-to-summon-item banner. The pickup share policy
	// keeps its own alchemy exemption (isPersonalQuestPickupItem);
	// this guard does not borrow it.
	if isQuestItemTypeID(item.TypeFlags, item.RefObjID) {
		return wire.ErrCodeCannotEnterCosBag, true
	}
	// The native validator also refuses every row whose reference
	// bars trading (RefObjCommon CanTrade): the pet can change
	// hands with its load, so an untradable row must not reach
	// the pet's bag by a drag the exchange door never sees
	// (issue #5536). The judgement is the exchange door's one
	// (Tradeable), read with the instance marks cleared except
	// the #4133 earned-Silk mark, so both doors read a row the
	// same way: ForgeBound stays false here on purpose - the
	// reference knows no forge bound, and the loaded pet is
	// refused at the exchange (#4491). The validator's
	// defense-tower class never matches an item row, so no
	// fourth gate appears here.
	// Port-only, custom (wave 1): a character-bound row is refused
	// outright, so no pet ever carries one to another player.
	if !rt.Tradeable(item.Codename, item.CharacterBound, item.EarnedBought, nil) {
		return wire.ErrCodeCannotEnterCosBag, true
	}
	// Nor does a good leave the bag for a companion: goods load only
	// at the specialty shop (buysIntoTransport). A row already in a
	// bag is taken out and refunded by the load-time repair
	// (traderepair.go) instead.
	if isPickupTradeGoods(item.TypeFlags) {
		return wire.ErrCodeInvalidRequest, true
	}
	return 0, false
}

/*
================
playerBagEntryRefusal

The bars on a row entering the personal bag from a companion's
cargo, in the native order. Returns the refusal byte and whether
the row is barred.
================
*/
func playerBagEntryRefusal(item inventory.Item) (uint8, bool) {
	// The native validator refuses a quest item on the way out
	// too (issue #5536): it leaves the companion's bag only with
	// the companion itself, whose dismissal returns every row.
	// The answer is the 0x43 invalid-target byte the storage
	// doors use for the same refusal family.
	if isQuestItemTypeID(item.TypeFlags, item.RefObjID) {
		return errCodeInvalidStorageTarget, true
	}
	// Trade goods never enter the personal bag (#3144): they live
	// in a companion's cargo, sell from it at the specialty shop,
	// and their authored CanDrop bit bars the ground, so a stack
	// dragged out of the cargo would be stuck in the bag for
	// good. The set is the pickup lane's (isPickupTradeGoods:
	// 3/3/8 with TID4 1 or 2); the event food under the same
	// TID3 (3.3.8.0) is an ordinary bag item and still crosses.
	if isPickupTradeGoods(item.TypeFlags) {
		return wire.ErrCodeInvalidRequest, true
	}
	return 0, false
}
