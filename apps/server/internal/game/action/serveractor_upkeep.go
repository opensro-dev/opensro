/*
===========================================================================

serveractor_upkeep.go - AI caravan actors keep fit to fight (port-only)

What a player looks after between fights: an abnormal status a universal
pill cures, a weapon imbue kept running, gear repaired in town. The
runtime asks; the actor then uses the native item, skill or repair path.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// universalPillCures is the mask of the statuses a universal pill
// (ITEM_ETC_CURE_ALL_*) cures: freeze, frostbite, burn, shock, poison, zombie.
var universalPillCures = abnormal.Freeze.Bit() | abnormal.Frostbite.Bit() | abnormal.Burn.Bit() |
	abnormal.ElectricShock.Bit() | abnormal.Poison.Bit() | abnormal.Zombie.Bit()

/*
================
ServerActorNeedsCure

Whether the actor carries a status a universal pill cures.
================
*/
func (rt *Runtime) ServerActorNeedsCure(division, name string) bool {
	block := rt.playerAbnormal(division, name)
	return block != nil && block.Mask&universalPillCures != 0
}

/*
================
ServerActorImbued

Whether the actor has a weapon imbue running.
================
*/
func (rt *Runtime) ServerActorImbued(division, name string, nowMs int64) bool {
	imbue, _ := rt.activeWeaponImbue(division, name, nowMs)
	return imbue.Pinned
}

/*
================
ServerActorObservation

Bundled live character, transport, cargo, and cast state sampled under a
single division read hold.
================
*/
type ServerActorObservation struct {
	HP, MP          int64
	COSHP, COSMaxHP int64
	TransportLost   bool
	HasCargo        bool
	Casting         bool
}

/*
================
ObserveServerActor

Samples a RuntimeOnly actor's vitals, transport vitals, cargo presence, and
open-cast lock without repeated character lookups or full stat rebuilds.
================
*/
func (rt *Runtime) ObserveServerActor(division string, c *enterworld.Character, baseMaxHP, baseMaxMP int64) ServerActorObservation {
	if c == nil || !c.RuntimeOnly {
		return ServerActorObservation{}
	}
	var out ServerActorObservation
	hasAbnormal := baseMaxHP <= 0 || rt.playerAbnormal(division, c.Name) != nil
	rt.deps.Read(division, func() {
		if !hasAbnormal {
			out.HP = min(enterworld.CurrentHP(c), baseMaxHP)
			out.MP = min(enterworld.CurrentMP(c), baseMaxMP)
		}
		if c.RuntimeTransportGID != 0 && c.ActiveCOS == nil {
			out.TransportLost = true
		} else if c.ActiveCOS != nil {
			out.COSHP = int64(c.ActiveCOS.CurrentHP)
			mHP, _ := rt.serverActorCOSMaxVitals(c.ActiveCOS)
			out.COSMaxHP = int64(mHP)
			out.HasCargo = c.ActiveCOS.Container != nil && len(c.ActiveCOS.Container.Rows) > 0
		}
	})
	if hasAbnormal {
		out.HP, _, out.MP, _ = rt.GameplayVitals(division, c)
	}
	out.Casting = rt.hasOpenSkillCast(division, c.Name) || rt.PlayerAttackLocked(division, c.Name)
	return out
}

/*
================
ServerActorFastVitals

Reads live HP and MP without rebuilding full equipment/buff stats when the
actor has no active abnormal status affecting max vitals.
================
*/
func (rt *Runtime) ServerActorFastVitals(division string, c *enterworld.Character, baseMaxHP, baseMaxMP int64) (hp, mp int64) {
	if c == nil || !c.RuntimeOnly {
		return 0, 0
	}
	if baseMaxHP > 0 && rt.playerAbnormal(division, c.Name) == nil {
		rt.deps.Read(division, func() {
			hp = min(enterworld.CurrentHP(c), baseMaxHP)
			mp = min(enterworld.CurrentMP(c), baseMaxMP)
		})
		return hp, mp
	}
	hp, _, mp, _ = rt.GameplayVitals(division, c)
	return hp, mp
}

/*
================
ServerActorRepair

Restores the actor's worn equipment to full durability, as a town
blacksmith would, by the native repairable rules (no accessory or job
suit); agents carry no gold for it, so none is charged. The result's
Broadcast holds what observers see (a broken item made whole).
================
*/
func (rt *Runtime) ServerActorRepair(division, name string) OpResult {
	c := rt.findCharacter(division, name)
	refs := rt.deps.ItemReferences()
	if c == nil || !c.RuntimeOnly || refs == nil {
		return OpResult{}
	}
	needsRepair := false
	rt.deps.Read(division, func() {
		for i := range c.MissionInventory {
			row := &c.MissionInventory[i]
			if row.Slot < 0 || row.Slot >= int64(inventory.EquipmentSlotEnd) {
				continue
			}
			ref, ok := refs.ItemRefByCodename(row.Codename)
			if !ok || ref == nil || !rt.itemRepairable(ref, *row) {
				continue
			}
			if row.Durability < int64(rt.equipmentMaxDurability(row)) {
				needsRepair = true
				return
			}
		}
	})
	if !needsRepair {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	var repaired wearFrames
	rt.deps.Update(c, "caravan repair", func() bool {
		for _, row := range append([]enterworld.InventoryRow(nil), c.MissionInventory...) {
			if row.Slot < 0 || row.Slot >= int64(inventory.EquipmentSlotEnd) {
				continue
			}
			ref, ok := refs.ItemRefByCodename(row.Codename)
			if !ok || ref == nil || !rt.itemRepairable(ref, row) {
				continue
			}
			if maximum := int64(rt.equipmentMaxDurability(&row)); row.Durability < maximum {
				taken := rt.offsetItemDurability(division, c, uint8(row.Slot), int32(maximum-row.Durability))
				repaired.actor = append(repaired.actor, taken.actor...)
				repaired.public = append(repaired.public, taken.public...)
			}
		}
		return len(repaired.actor) > 0
	})
	return OpResult{Frames: repaired.public, Broadcast: repaired.public}
}

// ServerActorAttack uses the skill's native targeting mode. Keep the instant
// imbue separate so its success never hides a refused attack.
func (rt *Runtime) ServerActorAttack(division string, c *enterworld.Character, skill, target, imbue uint32, now int64) (OpResult, OpResult) {
	row, ok := rt.deps.SkillData().SkillByID(skill)
	var buff OpResult
	if imbue != 0 && !rt.ServerActorImbued(division, c.Name, now) {
		imbueRow, _ := rt.deps.SkillData().SkillByID(imbue)
		if _, mp := rt.ServerActorFastVitals(division, c, enterworld.DerivedMaxHP(c), enterworld.DerivedMaxMP(c)); mp >= int64(imbueRow.Consumption.MP)+int64(row.Consumption.MP) {
			buff = rt.HandleTargetInteract(division, c, (wire.SkillAction{ActionId: imbue}).Encode())
		}
	}
	cast := wire.SkillAction{ActionId: skill}
	if !ok || row.TargetRequired {
		cast.HasTarget, cast.TargetGid = true, target
	}
	return buff, rt.HandleTargetInteract(division, c, cast.Encode())
}
