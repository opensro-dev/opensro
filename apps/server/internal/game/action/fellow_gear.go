/*
===========================================================================

fellow_gear.go - Fellow equipment stats, special gear and hunting drops

===========================================================================
*/
package action

import (
	"errors"
	"math"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	fellowSPCap           = 400_000
	fellowStoredSPPercent = 80
	fellowLootChance      = .10
)

var errFellowSPUnavailable = errors.New("equip an SP recovery amulet and hunt to store skill experience")

func (rt *Runtime) fellowCombatAllowed(owner *enterworld.Character, pet *domain.CharacterCOS) bool {
	return rt.FellowLoadout && owner != nil && pet != nil && pet.Fellow != nil && pet.BroodStage == 0 &&
		petExpansionWorld(owner) && enterworld.DressedJob(owner) == 0 && !rt.inFreeBattle(owner)
}

func (rt *Runtime) fellowGearRef(pet *domain.CharacterCOS, pos byte) *enterworld.ItemRef {
	if pet == nil || pet.Fellow == nil || pos >= domain.FellowGearSlots || rt.deps.ItemReferences() == nil {
		return nil
	}
	row := pet.Fellow.Equipment[pos]
	if row == nil || row.Durability <= 0 {
		return nil
	}
	ref, _ := rt.deps.ItemReferences().ItemRefByID(row.RefObjID)
	if !fellowGearPosition(ref, pos) || !fellowLoadoutRequirement(ref, pet) {
		return nil
	}
	return ref
}

// fellowGearStats uses the base upper value on fixed pieces and scales the
// unbracketed gear with the Fellow's level. Growth starts at the authored
// level-1 value and stays bounded on this port's capped growth curve.
func (rt *Runtime) fellowGearStats(ref *enterworld.CharacterRef, pet *domain.CharacterCOS, owner *enterworld.Character) *enterworld.CharacterRef {
	if owner == nil || !rt.fellowCombatAllowed(owner, pet) {
		return ref
	}
	copy := *ref
	for pos := byte(0); pos < domain.FellowGearSlots; pos++ {
		gear := rt.fellowGearRef(pet, pos)
		if gear == nil {
			continue
		}
		scale := fellowEquipmentScale(pos, pet.Level)
		n := gear.NativeFields.Get
		switch pos {
		case 0, 1:
			copy.Parameters.HitRate += n("varianceIntMax28c") * scale
		case 2, 3:
			copy.Parameters.PhysicalDefense += n("varianceFloatMax1cc") * scale
			copy.Parameters.MagicalDefense += n("varianceFloatMax1f8") * scale
			copy.Parameters.EvasionRate += n("varianceIntMax1d8") * scale
		case 5:
			copy.Parameters.CriticalRate += n("varianceIntMax298") * scale
			copy.Parameters.BlockRate += n("varianceIntMax1f0") * scale
		case 6, 7:
			bonus := fellowTattooBonus(gear)
			switch gear.NativeFields.Get("reqGender") {
			case 3:
				copy.Parameters.HitRate += bonus
			case 4:
				copy.Parameters.EvasionRate += bonus
			}
		}
	}
	now := rt.Now().UnixMilli()
	for _, effect := range pet.Fellow.Effects {
		if !effect.Pet || effect.Until <= now {
			continue
		}
		if program, ok := rt.fellowProgram(effect.ID); ok {
			copy.Parameters.PhysicalDefense += float64(program.PhysicalDefense)
			copy.Parameters.PhysicalDefense *= 1 + float64(program.PhysicalDefensePercent)/100
			copy.Parameters.MagicalDefense += float64(program.MagicalDefense)
			copy.Parameters.EvasionRate *= 1 + float64(program.Evasion)/100
		}
	}
	return &copy
}

func fellowEquipmentScale(pos, level byte) float64 {
	if pos == 0 || pos == 2 || pos == 4 || pos == 5 {
		return 1 + float64(max(1, level)-1)/100
	}
	return 1
}

// Tattoo rows carry durability only. A small tier-scaled role bonus is
// the port's support effect for those positions.
func fellowTattooBonus(ref *enterworld.ItemRef) float64 {
	return float64(1 + ref.ReqQuadValues[0]/30)
}

func (rt *Runtime) applyFellowAbsorption(stats *combat.Stats, owner *enterworld.Character, pet *domain.CharacterCOS) {
	if !rt.fellowCombatAllowed(owner, pet) {
		return
	}
	gear := rt.fellowGearRef(pet, 4)
	if gear == nil {
		return
	}
	scale := fellowEquipmentScale(4, pet.Level)
	for _, lane := range [...]struct {
		incoming *float32
		column   string
	}{
		{&stats.PhysicalIncoming, "varianceFloatMax1e4"},
		{&stats.MagicalIncoming, "varianceFloatMax204"},
	} {
		absorb := min(50, gear.NativeFields.Get(lane.column)*scale)
		if absorb <= 0 {
			continue
		}
		if *lane.incoming == 0 {
			*lane.incoming = 1
		}
		*lane.incoming *= float32(1 - absorb/100)
	}
}

func (rt *Runtime) fellowGearSpecial(pet *domain.CharacterCOS, pos byte, skill string) bool {
	if ref := rt.fellowGearRef(pet, pos); ref != nil {
		for _, code := range ref.ParamDescriptions {
			if code == skill {
				return true
			}
		}
	}
	return false
}

// EscrowFellowSkillExperience diverts a bounded share of the existing hunting award.
// An amulet cannot mint SP; overflow stays in the player's award.
func (rt *Runtime) EscrowFellowSkillExperience(c *enterworld.Character, amount int64) int64 {
	if amount <= 0 || !rt.FellowLoadout {
		return amount
	}
	for _, pet := range c.Companions() {
		if pet.Summoned && pet.CurrentHP > 0 && rt.fellowCombatAllowed(c, pet) &&
			rt.fellowGearSpecial(pet, 4, "P2SKILL_SPECIAL_SP_SAVE_A") {
			stored := min(max(0, fellowSPCap-int64(pet.Fellow.StoredSP)), amount/100*fellowStoredSPPercent+amount%100*fellowStoredSPPercent/100)
			next := *pet.Fellow
			next.StoredSP += uint32(stored)
			pet.Fellow = &next
			return amount - stored
		}
	}
	return amount
}

func (rt *Runtime) withdrawFellowSP(c *enterworld.Character, pet *domain.CharacterCOS, loadout *domain.FellowLoadout) ([]wire.Frame, error) {
	if loadout.StoredSP == 0 || rt.GrantFixedSkillExperience == nil || !rt.fellowCombatAllowed(c, pet) ||
		!rt.fellowGearSpecial(pet, 4, "P2SKILL_SPECIAL_SP_GET_A") {
		return nil, errFellowSPUnavailable
	}
	frames, ok := rt.GrantFixedSkillExperience(c, int64(loadout.StoredSP))
	if !ok {
		return nil, errFellowSPUnavailable
	}
	loadout.StoredSP = 0
	pet.Fellow = loadout
	return append(frames, rt.fellowLoadoutFrame(pet)), nil
}

func (rt *Runtime) prepareFellowLoot(killer *enterworld.Character, level byte, at simulation.Spawn, now time.Time) (grounditem.Item, bool) {
	catalogue, ok := rt.deps.ItemReferences().(interface{ FellowItemReferences() []*enterworld.ItemRef })
	if !rt.FellowLoadout || !ok || (dropRoller{rt}).Float() >= fellowLootChance {
		return grounditem.Item{}, false
	}
	rows := catalogue.FellowItemReferences()
	var candidates []*enterworld.ItemRef
	for _, ref := range rows {
		required := ref.ReqQuadValues[0]
		if required < 1 || required > int64(level) || required < int64(level)-10 {
			continue
		}
		candidates = append(candidates, ref)
	}
	if len(candidates) == 0 {
		return grounditem.Item{}, false
	}
	i := int(math.Floor((dropRoller{rt}).Float() * float64(len(candidates))))
	if i >= len(candidates) {
		return grounditem.Item{}, false
	}
	ref := candidates[i]
	item := inventory.Item{RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), Quantity: 1}
	if ref.TypeIDs[1] == 1 {
		item.Durability = fellowItemDurability(ref)
	}
	return PlanItemDrop(item, 1, at, killer.Name, now), true
}

// fellowGearAttack adds the worn attack range to the creature skill's own
// authored range. Creature attacks roll from the skill row.
func (rt *Runtime) fellowGearAttack(owner *enterworld.Character, pet *domain.CharacterCOS, row enterworld.SkillRow) enterworld.SkillRow {
	if !row.Attack.Present || !rt.fellowCombatAllowed(owner, pet) {
		return row
	}
	column := "varianceIntMax24c"
	if row.Attack.Flags&8 != 0 {
		column = "varianceIntMax260"
	}
	var add float64
	for _, pos := range [...]byte{0, 1, 6, 7} {
		if gear := rt.fellowGearRef(pet, pos); gear != nil {
			if pos < 2 {
				add += gear.NativeFields.Get(column) * fellowEquipmentScale(pos, pet.Level)
			}
			if pos >= 6 && row.Attack.Flags&8 != 0 && gear.NativeFields.Get("reqGender") == 5 {
				add += fellowTattooBonus(gear)
			}
		}
	}
	row.Attack.Min += int64(add)
	row.Attack.Max += int64(add)
	if owner.NativeBodyStatus == 1 && rt.fellowGearSpecial(pet, 5, "P2SKILL_SPECIAL_HWAN_ACTIVE_A") {
		row.Attack.Percent *= 2
	}
	return row
}
