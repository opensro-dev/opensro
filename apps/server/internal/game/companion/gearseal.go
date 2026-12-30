/*
===========================================================================
gearseal.go - pet seal identities and their white/blue stat multipliers

The tens digit within each slot's reserved reference range owns the seal.
Saved ordinary items keep their IDs and rolls; seals use separate references.
===========================================================================
*/
package companion

import (
	"strings"
	"sync"
)

// SealTierSun is SealTier's answer for a Seal of Sun pet piece. Equipment
// counts its seals from zero instead (enterworld.SealSun is 2).
const SealTierSun = 3

// sealedDegrees holds what sealedDegree worked out, by the sealed item id.
var sealedDegrees sync.Map

/*
================
SealTier
================
*/
func SealTier(id uint32) int {
	tier := int(id%100) / 10
	if id < 30100 || id > 30399 || tier > SealTierSun {
		return 0
	}
	return tier
}

/*
================
sealedDegree

The degree as a sealed piece of it shows it. Each sealed piece is worked
out once and then shared, read only, like an unsealed degree: every pet
asks for its worn gear each tick.
================
*/
func sealedDegree(d GearDegree, slot, tier int) GearDegree {
	if tier == 0 {
		return d
	}
	id := d.Items[slot].ID + uint32(tier*10)
	if known, ok := sealedDegrees.Load(id); ok {
		return known.(GearDegree)
	}
	sealed := sealDegree(d, slot, tier)
	sealedDegrees.Store(id, sealed)
	return sealed
}

/*
================
sealDegree

Clone only the selected piece so a lookup cannot mutate the shared design.
================
*/
func sealDegree(d GearDegree, slot, tier int) GearDegree {
	d.Items = append([]GearItem(nil), d.Items...)
	item := &d.Items[slot]
	item.ID += uint32(tier * 10)
	item.Codename += []string{"", "_STAR", "_MOON", "_SUN"}[tier]
	scale := 1 + float64(tier)*0.5
	d.ProcDamage = uint32(float64(d.ProcDamage) * scale)
	for kind := range d.ProcRanges {
		for end := range d.ProcRanges[kind] {
			d.ProcRanges[kind][end] = uint32(float64(d.ProcRanges[kind][end]) * scale)
		}
	}
	g := &item.BaseStats
	g.MaxHPPercent *= scale
	g.PhysicalAttack *= scale
	g.MagicalAttack *= scale
	g.PhysicalDefense *= scale
	g.MagicalDefense *= scale
	g.HitRatio *= scale
	g.ParryRatio *= scale
	return d
}

/*
================
sealCodename
================
*/
func sealCodename(codename string) (string, int) {
	for tier, suffix := range []string{"_STAR", "_MOON", "_SUN"} {
		if strings.HasSuffix(codename, suffix) {
			return strings.TrimSuffix(codename, suffix), tier + 1
		}
	}
	return codename, 0
}

/*
================
ScaleSealOptions

Scale saved magnitudes once at drop creation, never again on equip/relog.
Integer blue values round down; the global cooldown/chance caps still apply.
================
*/
func ScaleSealOptions(options []uint64, tier int) {
	if tier < 1 || tier > 3 {
		return
	}
	for i, option := range options {
		if affix, value, ok := DecodeAffix(option); ok {
			options[i] = EncodeAffix(affix.Code, uint32(uint64(value)*uint64(2+tier)/2))
		}
	}
}
