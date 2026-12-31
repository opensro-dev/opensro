/*
===========================================================================

petprofiles.go - startup-only pet reference balance (port-only, not native)

One catalog projection keeps summon, growth, healing and combat maxima in
agreement. Called once before gameplay admission, only with expansion on.
Unique species keep their native per-level health (#2567). Other growth
pets use the level-matched Wolf balance while retaining their actor identity.

===========================================================================
*/
package enterworld

import (
	"fmt"

	"opensro.online/server/internal/game/companion"
)

/*
================
ApplyAttackPetExpansion

The startup gate: rewrites the pet references only when
SRO_ATTACK_PET_EXPANSION is on, so the default catalog stays native.
Reports whether it applied.
================
*/
func (t *TextdataItems) ApplyAttackPetExpansion() bool {
	if !companion.AttackPetExpansionEnabled() {
		return false
	}
	t.ApplyAttackPetProfiles()
	return true
}

/*
================
ApplyAttackPetProfiles
================
*/
func (t *TextdataItems) ApplyAttackPetProfiles() {
	t.once.Do(t.load)
	if t.nativeAttackPetRefs != nil {
		return
	}
	t.ownRows()
	t.nativeAttackPetRefs = make(map[string]*CharacterRef)
	for code, ref := range t.charactersByCodename {
		if ref.TidWord>>11 != 3 {
			continue
		}
		t.nativeAttackPetRefs[code] = ref
		projected := *ref
		ref = &projected
		t.charactersByCodename[code] = ref
		p := companion.Profile(ref.Codename)
		if p.Name == "Wolf" {
			code := fmt.Sprintf("%s_%03d", p.CodenamePrefix, ref.Level)
			if wolf := t.charactersByCodename[code]; wolf != nil && wolf != ref {
				// Copy the scaled Wolf stats in the second pass.
				continue
			}
		}
		ref.Parameters.PhysicalDefense *= p.DefensePercent / 100
		ref.Parameters.MagicalDefense *= p.MagicDefensePercent / 100
	}
	for _, ref := range t.charactersByCodename {
		if ref.TidWord>>11 != 3 || companion.PetKind(ref.Codename) != "Wolf" {
			continue
		}
		code := fmt.Sprintf("COS_P_WOLF_%03d", ref.Level)
		if wolf := t.charactersByCodename[code]; wolf != nil && wolf != ref {
			applyWolfGrowthStats(ref, wolf)
		}
	}
	for i := range t.summonableCharacters {
		if ref, ok := t.charactersByCodename[t.summonableCharacters[i].Codename]; ok {
			t.summonableCharacters[i] = *ref
		}
	}
}

/*
================
applyWolfGrowthStats

Use Wolf combat and growth values without replacing the pet's model,
collision geometry, ride capability, or its own level chain.
================
*/
func applyWolfGrowthStats(ref, wolf *CharacterRef) {
	ref.MaxHP, ref.MaxMP = wolf.MaxHP, wolf.MaxMP
	ref.WalkSpeed, ref.RunSpeed = wolf.WalkSpeed, wolf.RunSpeed
	ref.SatietyMinutes = wolf.SatietyMinutes
	p, w := &ref.Parameters, &wolf.Parameters
	p.MaxHP, p.WalkSpeed, p.RunSpeed = wolf.MaxHP, w.WalkSpeed, w.RunSpeed
	p.RecoveryHP, p.CombatPinned = w.RecoveryHP, w.CombatPinned
	p.PhysicalDefense, p.MagicalDefense = w.PhysicalDefense, w.MagicalDefense
	p.ParryRate, p.MagicalParry, p.EvasionRate = w.ParryRate, w.MagicalParry, w.EvasionRate
	p.BlockRate, p.HitRate, p.CriticalRate = w.BlockRate, w.HitRate, w.CriticalRate
	p.ElementResist = w.ElementResist
	p.DefaultSkillIDs = w.DefaultSkillIDs
}

/*
==================
NativeAttackPetReference

The original character row underneath startup-only pet balance.
==================
*/
func (t *TextdataItems) NativeAttackPetReference(codename string) (*CharacterRef, bool) {
	ref, found := t.nativeAttackPetRefs[codename]
	return ref, found
}
