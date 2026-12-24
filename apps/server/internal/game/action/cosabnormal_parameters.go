/*
===========================================================================

cosabnormal_parameters.go - summoned characters use their own native keeper

Reference data supplies the COS base; its independent abnormal block supplies
status writes. Neither the rider's equipment nor depleted current vitals are
valid substitutes for authored defenses, resistance or maximum gauges.

===========================================================================
*/

package action

import (
	log "github.com/sirupsen/logrus"
	"math"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
cosCharacterRef

The immutable catalog can be queried from an authority transaction. Bind both
codename and numeric identity so stale or mismatched rows cannot supply stats.
================
*/
func (rt *Runtime) cosCharacterRef(character *enterworld.Character) (*enterworld.CharacterRef, bool) {
	if character == nil || character.ActiveCOS == nil {
		return nil, false
	}
	return rt.cosReference(character.ActiveCOS, character)
}

/*
================
cosReferenceVerdict

The catalog verdict alone: the shared row and whether the pet's stored
identity still names it. The satiety tick (cossatiety.go) judges on
validity, the row's band and its minutes per point; the MaxHP-adjusted
copies cosReference builds for the stats readers move none of those, so
this read takes the row without paying for a copy per tick (#2033).
================
*/
func (rt *Runtime) cosReferenceVerdict(pet *enterworld.CharacterCOS) (*enterworld.CharacterRef, bool) {
	if pet == nil {
		return nil, false
	}
	source, ok := rt.deps.ItemReferences().(enterworld.CharacterRefSource)
	if !ok {
		return nil, false
	}
	ref, exists := source.CharacterRefByCodename(pet.Codename)
	return ref, exists && ref != nil && ref.RefObjID == pet.RefObjID
}

/*
================
cosReference

Resolve the selected canonical companion without assuming it is the rider.
================
*/
func (rt *Runtime) cosReference(pet *enterworld.CharacterCOS, owner *enterworld.Character) (*enterworld.CharacterRef, bool) {
	ref, _, valid := rt.cosReferenceWithGear(pet, owner)
	return ref, valid
}

/*
================
cosReferenceWithGear

Keep the admitted gear percentage separate from other max HP modifiers.
================
*/
func (rt *Runtime) cosReferenceWithGear(pet *enterworld.CharacterCOS, owner *enterworld.Character) (*enterworld.CharacterRef, float64, bool) {
	ref, valid := rt.cosReferenceVerdict(pet)
	if !valid {
		return ref, 0, false
	}
	combatPet := ref.TidWord>>11 == attackPetBand
	expanded := combatPet && rt.petExpansionOwnerAllowed(owner)
	if combatPet && rt.AttackPetExpansion && !expanded {
		if source, ok := rt.deps.ItemReferences().(interface {
			NativeAttackPetReference(string) (*enterworld.CharacterRef, bool)
		}); ok {
			if native, found := source.NativeAttackPetReference(pet.Codename); found && native.RefObjID == pet.RefObjID {
				ref = native
			}
		}
	}
	var bonus float64
	if expanded && pet.BroodStage == 0 {
		copy := *ref
		bonus = min(300.0, max(0.0, companion.ModifiersFor(pet).GearStats.MaxHPPercent))
		// A seal can produce fractional percentages. Round once after all gear is summed.
		copy.MaxHP = uint32(math.Round(float64(ref.MaxHP) * (1 + bonus/100)))
		copy.Parameters.MaxHP = copy.MaxHP
		ref = &copy
	}
	if pet.BroodStage > 0 {
		copy := *ref
		copy.MaxHP = pet.BroodMaxHP
		ref = &copy
	}
	if expanded && pet.ResolveStacks > 0 {
		copy := *ref
		copy.MaxHP = uint32(float64(ref.MaxHP) * (1 + companion.SpiritHPPercent(pet)/100))
		ref = &copy
	}
	return rt.fellowGearStats(ref, pet, owner), bonus, true
}

/*
================
cosParameter

The RefObjChar keeper and abnormal algebra are shared with monsters. Recovery
reductions and disease begin at zero; movement/action speed have explicit bases.
================
*/
func cosParameter(ref *enterworld.CharacterRef, pet *enterworld.CharacterCOS, block *abnormal.Block, id uint16) float32 {
	var base float32
	if ref != nil {
		switch {
		case id == abnormalMaxHPParam:
			base = float32(ref.MaxHP)
		case id == abnormalMaxMPParam:
			base = float32(ref.MaxMP)
		case id >= 5 && id <= 12:
			p := ref.Parameters
			base = float32([...]float64{p.PhysicalDefense, p.MagicalDefense, p.ParryRate, p.MagicalParry,
				p.EvasionRate, p.BlockRate, p.HitRate, p.CriticalRate}[id-5])
		case id == movementWalkParameter:
			base = ref.WalkSpeed
		case id == movementRunParameter:
			base = ref.RunSpeed
		case id >= abnormalElementResistBase && id < abnormalElementResistBase+6:
			base = float32(ref.Parameters.ElementResist[id-abnormalElementResistBase])
		}
	}
	if id == 0x8c {
		base = 100
	}
	satiety := uint16(companion.MaximumSatiety)
	if pet != nil && ref != nil && ref.TidWord>>11 == 3 {
		satiety = pet.Satiety
	}
	value, err := companion.Parameter(id, base, satiety, block)
	if pet != nil && ref != nil && ref.TidWord>>11 == 5 {
		value, err = companion.MercenaryParameter(id, base, pet.MercenaryAttributes, block)
	}
	if pet != nil && pet.FollowRunSet && id == movementRunParameter {
		value, err = companion.FollowRunParameter(base, pet.FollowRunFactor, true, block)
	}
	if err != nil {
		log.WithError(err).WithField("param", id).Error("COS abnormal parameter projection failed")
		return 0
	}
	if id == actionSpeedParameter {
		return max(monster.MinActionDurationPercent, value)
	}
	return value
}

/*
================
cosMovementSpeeds

The walk and run speeds a pet is installed with and published at: the
native parameters, with the port-only pacing policy applied to the run.
================
*/
func (rt *Runtime) cosMovementSpeeds(ref *enterworld.CharacterRef, pet *enterworld.CharacterCOS, block *abnormal.Block) (float32, float32) {
	walk, run := cosParameter(ref, pet, block, movementWalkParameter), cosParameter(ref, pet, block, movementRunParameter)
	return walk, rt.cosPacedRun(ref, run)
}

/*
================
cosPacedRun

A native run speed as the pet moves with it (Policies.RunSpeed).
================
*/
func (rt *Runtime) cosPacedRun(ref *enterworld.CharacterRef, run float32) float32 {
	if ref == nil {
		return run
	}
	return rt.PetPolicies.RunSpeed(ref.TidWord>>11, run)
}

/*
================
cosEffectiveLevel

Port inference: use the vehicle row for mounts restored without a level.
Leveling pets keep their earned level and their projected combat parameters.
================
*/
func cosEffectiveLevel(ref *enterworld.CharacterRef, pet *enterworld.CharacterCOS) uint8 {
	if pet.Level == 0 && (ref.TidWord>>11 == cosBandRiding || ref.TidWord>>11 == cosBandTransport) {
		return ref.Level
	}
	return pet.Level
}

/*
================
cosCombatStats

Use the common non-player combat projection, including all defense/evasion
and incoming-damage status modifiers. Catalog validation precedes admission.
The pet's active words (coswords.go) land last, over whichever
projection the companion band built: the hostile words subtract, as the
monster's stat owner subtracts them from its own projection, and the
friendly words raise and absorb (applyCosBuffWords).
================
*/
func cosCombatStats(ref *enterworld.CharacterRef, pet *enterworld.CharacterCOS, block *abnormal.Block, words []monster.SelfEffect) (combat.Stats, error) {
	base := ref.Parameters
	base.RefObjID, base.Codename, base.Level = ref.RefObjID, ref.Codename, cosEffectiveLevel(ref, pet)
	if band := ref.TidWord >> 11; band == cosBandRiding || band == cosBandTransport {
		base.MaxHP = ref.MaxHP
	}
	stats, err := combat.MonsterInstanceStats(monster.Instance{Ref: base, Abnormal: block})
	if err == nil && ref.TidWord>>11 == 5 {
		stats.EvasionRate = float64(cosParameter(ref, pet, block, 9))
		stats.HitRate = float64(cosParameter(ref, pet, block, 11))
		stats.PhysicalBasicRate = float64(cosParameter(ref, pet, block, 0x80))
		stats.PhysicalSkillRate = float64(cosParameter(ref, pet, block, 0x81))
		stats.MagicalBasicRate = float64(cosParameter(ref, pet, block, 0x82))
		stats.MagicalSkillRate = float64(cosParameter(ref, pet, block, 0x83))
	}
	if err != nil || ref.TidWord>>11 != 3 {
		if err == nil {
			applyCosDebuffWords(&stats, words)
			applyCosBuffWords(&stats, words)
		}
		return stats, err
	}
	for _, entry := range []struct {
		id    uint16
		value *float64
		base  float64
	}{
		{5, &stats.PhysicalDefense, base.PhysicalDefense},
		{6, &stats.MagicalDefense, base.MagicalDefense},
		{9, &stats.EvasionRate, base.EvasionRate},
		{11, &stats.HitRate, base.HitRate},
	} {
		value, err := companion.Parameter(entry.id, float32(entry.base), pet.Satiety, block)
		if err != nil {
			return combat.Stats{}, err
		}
		*entry.value = float64(value)
	}
	applyCosDebuffWords(&stats, words)
	applyCosBuffWords(&stats, words)
	return stats, nil
}
