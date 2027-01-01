/*
===========================================================================

serveractor_items.go - AI caravan actors drink real potions (port-only)

An AI caravan actor uses an item the way a player does: the item sits in
its bag and goes through HandleItemUse, so cooldowns, amounts, the potion
pulses, the buff and the effect every observer sees are the native ones.
An actor out of a supply is restocked with a stack first: the agents
carry what a player would carry, the runtime decides when they drink.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

// serverActorSupplyStack is the stack an actor is restocked with.
const serverActorSupplyStack = 50

// ServerActorItemGone is ServerActorPickup's reason when the item has left the
// ground: another picker was faster, and nothing is wrong.
const ServerActorItemGone = "item-gone"

// supplySlot reads the existing stack and optionally the first empty bag
// slot. Recheck under the write lock before restocking a runtime actor.
func supplySlot(c *enterworld.Character, codename string, restock bool) (int64, bool) {
	var occupied [1 << 8]bool
	for _, row := range c.MissionInventory {
		if row.Codename == codename && row.StackCount > 0 {
			return row.Slot, false
		}
		if restock && inventory.InBag(c, row.Slot) {
			occupied[row.Slot] = true
		}
	}
	if !restock {
		return -1, false
	}
	for s := int64(inventory.EquipmentSlotEnd); inventory.InBag(c, s); s++ {
		if !occupied[s] {
			return s, true
		}
	}
	return -1, false
}

// Recovery items and cures have their own lanes outside itemCooltime.
// A refusal must not restock a bag or enter the mutation path.
func supplyWaiting(c *enterworld.Character, ref *enterworld.ItemRef, now int64) bool {
	switch admittedItemUseFamily(ref) {
	case itemUseCure:
		lane, _ := cureCooldown(ref.TypeIDs[3])
		return c.ItemCureCooldowns[lane] > now
	case itemUseRecovery:
		tid, _ := potionType(ref.TypeIDs)
		return c.ItemUseCooldowns[tid-1] > now || itemReuseDelayed(c, ref, now)
	case itemUsePetPotion:
		lane, _ := petPotionLane(ref.TypeIDs[3])
		return c.PetPotionCooldowns[lane] > now
	}
	return false
}

/*
================
ServerActorUseItem

The actor named uses one codename item from its bag (a pet item on its
transport). The result's frames are for observers; a refusal (cooldown,
full gauge, no transport) changes nothing. The use commits through the
tick's deferred door: the caravan AI runs on the simulation tick, and a
commit of its own there would be a second transaction in the tick that
the tick batch already carries (store tickbatch.go, #4587).
================
*/
func (rt *Runtime) ServerActorUseItem(division, name, codename string) OpResult {
	c := rt.findCharacter(division, name)
	refs := rt.deps.ItemReferences()
	if c == nil || !c.RuntimeOnly || refs == nil {
		return OpResult{}
	}
	ref, ok := refs.ItemRefByCodename(codename)
	if !ok || ref == nil {
		return OpResult{}
	}
	slot, flags := int64(-1), ref.TypeFlags()
	// Looking up a carried stack is read-only. A synchronous mutation here
	// can flush unrelated player saves on the simulation tick.
	group, _, timed := itemCooltime(ref)
	now := rt.Now().UnixMilli()
	wait := false
	rt.deps.Read(division, func() {
		wait = timed && itemCooldownUntil(c, ref, group) > now || supplyWaiting(c, ref, now)
		if !wait {
			slot, _ = supplySlot(c, codename, false)
		}
	})
	if wait {
		return itemUseFailure(wire.ErrCodeItemReuseDelay)
	}
	if slot < 0 {
		rt.deps.MutateDeferred(c, "caravan supplies", func() {
			var restock bool
			slot, restock = supplySlot(c, codename, true)
			if !restock {
				return
			}
			c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{
				Slot: slot, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: flags, StackCount: serverActorSupplyStack,
			})
		})
	}
	if slot < 0 {
		return OpResult{}
	}
	payload := binary.LittleEndian.AppendUint16([]byte{uint8(slot)}, flags)
	if _, pet := petPotionLane(ref.TypeIDs[3]); pet && ref.TypeIDs[0] == 3 && ref.TypeIDs[1] == 3 {
		// A pet potion names the transport it is for.
		var gid uint32
		rt.deps.Read(division, func() {
			if c.ActiveCOS != nil {
				gid = c.ActiveCOS.GID
			}
		})
		if gid == 0 {
			return OpResult{}
		}
		payload = binary.LittleEndian.AppendUint32(payload, gid)
	}
	result := rt.handleItemUse(division, c, payload, rt.deps.UpdateDeferred)
	return rt.noteItemUseResult(division, c, payload, result)
}

/*
================
ItemUsed

Whether an item use result reports the item used.
================
*/
func ItemUsed(result OpResult) bool {
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpItemUseResponse && len(frame.Payload) > 0 && frame.Payload[0] == wire.ResultSuccess {
			return true
		}
	}
	return false
}

// ServerActorLoot is one ground item an AI actor may pick up, and where.
type ServerActorLoot struct {
	Gid      uint32
	RegionID uint16
	X, Y, Z  float32
	Goods    bool
}

/*
================
ServerActorLootNear

The ground items the actor may pick up, by the native rules: a Trader
only its own trade goods; a Thief anyone else's goods, gold and items.
A thief with a full transport can still merge compatible stacks. A drop
reserved for someone else, a forged drop or an arena power-up is not loot.
goodsOnly leaves out everything but trade goods. The caller supplies the
division's ground snapshot and its reach test.
================
*/
func (rt *Runtime) ServerActorLootNear(division, name string, goodsOnly bool, items []grounditem.Item, near func(grounditem.Point) bool) []ServerActorLoot {
	var candidates []grounditem.Item
	for _, item := range items {
		if near(item.Position) && item.ArenaPowerup == 0 && !item.ForgeBound {
			candidates = append(candidates, item)
		}
	}
	if len(candidates) == 0 {
		return nil
	}
	c := rt.findCharacter(division, name)
	snapshot := rt.characterSnapshot(division, c)
	if snapshot == nil || !snapshot.RuntimeOnly {
		return nil
	}
	gid := enterworld.ObjectIDForCharacter(snapshot)
	thief := enterworld.DressedJob(snapshot) == domain.JobThief
	var fullCargo *inventory.Inventory
	if cart := snapshot.ActiveCOS; thief && cart != nil && cart.Container != nil && len(cart.Container.Rows) >= int(cart.Container.Capacity) {
		fullCargo, _ = inventory.NewContainer(invItemsFromRowsWithin(cart.Container.Rows, int64(cart.Container.Capacity)), cart.Container.Capacity)
	}
	var out []ServerActorLoot
	for _, item := range candidates {
		if item.OwnerJID != 0 && item.OwnerJID != gid && !item.Reserved.Allows(gid) {
			continue
		}
		goods := isPickupTradeGoods(item.TypeFlags)
		if thief && (goods || snapshot.ActiveCOS != nil) {
			itemXZ := worldgeom.RegionXZ{RegionID: item.Position.RegionID, X: float64(item.Position.X), Z: float64(item.Position.Z)}
			if townRegion(itemXZ.RegionID) || (rt.ThiefCartTownAreas != nil && rt.ThiefCartTownAreas.Contains(itemXZ)) {
				continue
			}
		}
		switch {
		case goods && tradePickupRefusal(snapshot, item.TradeOwner) != 0:
			continue
		case goods && fullCargo != nil && !fullCargo.CanMergeStack(inventory.Item{
			RefObjID: item.RefObjID, TradeOwner: item.TradeOwner, TypeFlags: item.TypeFlags, Plus: item.Plus,
		}, rt.maxStackFor(item.TypeFlags, item.Codename)):
			continue
		case !goods && (goodsOnly || !thief):
			continue
		}
		out = append(out, ServerActorLoot{Gid: item.Gid, RegionID: item.Position.RegionID, X: item.Position.X, Y: item.Y, Z: item.Position.Z, Goods: goods})
	}
	return out
}

/*
================
GroundItems

The division's ground, for ServerActorLootNear, appended to dst: the
caravan lane reads it every second and keeps its list.
================
*/
func (rt *Runtime) GroundItems(dst []grounditem.Item, division string) []grounditem.Item {
	if rt.Ground == nil {
		return dst
	}
	return rt.Ground.AppendAll(dst, division)
}

/*
================
ServerActorPickup

The actor, standing at the item, picks it up through the native grant:
gold to its purse, an item to its bag (or the party's share), its own
goods back into its transport. An AI Thief summons a transport on the
first goods pickup if it has none.
================
*/
func (rt *Runtime) ServerActorPickup(division, name string, itemGid uint32) OpResult {
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacter(division, name)
	snapshot := rt.characterSnapshot(division, c)
	if snapshot == nil || !snapshot.RuntimeOnly || rt.Ground == nil {
		return OpResult{DiagnosticRefusal: "actor-unavailable"}
	}
	item, ok := rt.Ground.Get(division, itemGid)
	if !ok {
		return OpResult{DiagnosticRefusal: ServerActorItemGone}
	}
	if isPickupTradeGoods(item.TypeFlags) && enterworld.DressedJob(snapshot) == domain.JobThief && snapshot.ActiveCOS == nil {
		if !rt.summonServerActorTransportLocked(division, c) {
			return OpResult{DiagnosticRefusal: "no-transport"}
		}
		snapshot = rt.characterSnapshot(division, c)
	}
	result := rt.grantPickup(division, simulation.WorldKey(division, c.Name), c, snapshot, item, rt.tickDoors())
	return namedPickupRefusal(result)
}

/*
================
namedPickupRefusal

A refused pickup, with the answer's code as its reason. A player reads the
code from the answer; an AI actor has no client, so only the log can say it.
================
*/
func namedPickupRefusal(result OpResult) OpResult {
	if len(result.Broadcast) > 0 || result.DiagnosticRefusal != "" {
		return result
	}
	result.DiagnosticRefusal = "no-answer"
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpItemMoveResponse {
			result.DiagnosticRefusal = fmt.Sprintf("answer-code-%d", frame.Payload[len(frame.Payload)-1])
		}
	}
	return result
}

/*
================
ServerActorMovementBuff

Whether the actor has a movement speed buff running.
================
*/
func (rt *Runtime) ServerActorMovementBuff(division, name string) bool {
	for _, effect := range rt.effects.Snapshot(division, name) {
		if effect.MovementPercent > 0 {
			return true
		}
	}
	return false
}
