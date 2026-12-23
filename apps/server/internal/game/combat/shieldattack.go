/*
===========================================================================

shieldattack.go - spda: a buff that trades the shield's defense for attack

Flying Heaven Art (SKILL_CH_SWORD_SHIELDPD_*) authors spda {defense %,
attack %}. The server's buff installer reads the shield's own physical defense
when the buff installs and turns both percents of it into flat writes, so
the trade is fixed for the instance's lifetime.

===========================================================================
*/

package combat

import (
	"math"
	"strconv"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/durability"
	"opensro.online/server/internal/game/paramkeeper"
)

// shieldSocket is equipment socket 7, which the installer asks the actor for
// (vtable +0x578). Arrows share it; they carry no defense.
const shieldSocket = 7

/*
================
ShieldPhysicalDefense

The equipped shield's item +0x198: its own physical defense rolled from
variance slot 4 and the per-plus term (the server's equipment base-stat
calculation), before magic options, which scale only HR and ER. Reports false
when socket 7 holds no intact shield. The installer itself does not test
durability; the broken test only repeats the cast's reqi (which refuses a
shield marked depleted at item +0x190), so it never differs from native.
================
*/
func ShieldPhysicalDefense(character *domain.Character, items enterworld.ItemRefSource) (float64, bool) {
	if character == nil || items == nil {
		return 0, false
	}
	for i := range character.MissionInventory {
		row := &character.MissionInventory[i]
		if row.Slot != shieldSocket {
			continue
		}
		ref, ok := items.ItemRefByCodename(row.Codename)
		if !ok || ref == nil || ref.Combat == nil || !isBodyProtectorFamily(ref.TypeFlags()) ||
			durability.Worn(ref.TypeFlags(), row.Durability == 0) {
			return 0, false
		}
		varianceBits, err := strconv.ParseUint(row.VarianceBits, 10, 64)
		if err != nil {
			return 0, false
		}
		stats, _, err := deriveItemStats(ref, varianceBits, uint8(min(max(row.Plus, 0), math.MaxUint8)))
		if err != nil {
			return 0, false
		}
		return stats.PhysicalDefense, true
	}
	return 0, false
}

/*
================
ShieldAttackWrites

The installer: a = trunc(defense% x PD / 100), b = trunc(attack% x PD / 100)
(the x87 product through _ftol). A positive a lowers physical defense
(parameter 5) by a; a positive b raises physical attack minimum and maximum
(0xD, 0xE) by b. All three go through the keeper writer on channel 0, the flat one.
================
*/
func ShieldAttackWrites(spda enterworld.SkillShieldAttack, shieldDefense float64) []paramkeeper.Write {
	if !spda.Present {
		return nil
	}
	lowered := int64(math.Trunc(float64(spda.DefensePercent) * float64(float32(shieldDefense)) / 100))
	raised := int64(math.Trunc(float64(spda.AttackPercent) * float64(float32(shieldDefense)) / 100))
	var writes []paramkeeper.Write
	if lowered > 0 {
		writes = append(writes, paramkeeper.Write{Parameter: attributePhysicalDefense, Channel: paramkeeper.Flat, Value: -float32(lowered)})
	}
	if raised > 0 {
		writes = append(writes,
			paramkeeper.Write{Parameter: attributePhysicalMin, Channel: paramkeeper.Flat, Value: float32(raised)},
			paramkeeper.Write{Parameter: attributePhysicalMax, Channel: paramkeeper.Flat, Value: float32(raised)})
	}
	return writes
}
