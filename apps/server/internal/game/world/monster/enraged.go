/*
===========================================================================

enraged.go - the Enraged variants of the native uniques

Port-only, not native: the Server Mission Engine's Enraged Unique Hunt
(SRO_SERVER_MISSIONS, owner decisions F12, F13, F34). Every announced
native unique gains two references at boot, one locked to STR attackers
and one to INT attackers (the SRO_STR_INT_UNIQUES lock, UniqueBuild,
which works without that switch). A variant is the base's monster - its
model, animations, skills and summons - at the shard's level cap:

  - its combat numbers are a reference unique's, chosen per level cap
    (Demon Shaitan at cap 90 in the owner's example), times the
    configured multipliers (HP x3, attacks x1.5, defences x1);
  - its natural HP recovery and its native EXP, SP and gold are the
    reference's, with no multiplier (F35, F38);
  - its attack factor carries the reference's default-skill power over
    the base's, so a level-20 unique's own skills hit like the
    reference's;
  - its model is the base's, scaled (x1.2): the client wears the base row
    (EnragedOf, RefObjRow.modelRefObjId) at Template.EnragedScaling's
    ModelScale;
  - its name is "[STR] Enraged " or "[INT] Enraged " + the base's
    (owner, after the in-game test); its level is the cap, so the
    target window, the HP gauge and the loot tables read the cap.

The variants are references the server builds, never characterdata rows:
native definitions and native spawns are untouched, no nest names them,
and only the event spawns them. The scaling is read at boot because the
client's reference table is published once per boot: a change needs a
restart.

===========================================================================
*/
package monster

import (
	"fmt"
	"maps"
	"slices"
)

// enragedRefBase is the first Enraged reference id: above the STR/INT
// copies' band (strIntRefBase), below nothing shipped.
const enragedRefBase uint32 = 5002000

// enragedNamePrefix is the owner's "Enraged" prefix (F34).
const enragedNamePrefix = "Enraged "

// The codename and name-key suffix of each build's variant. The name key
// is the variant's own, so the client's five hardcoded unique notices
// never print the base's line (strint_uniques.go).
const (
	enragedSuffixSTR = "_ENRAGED_STR"
	enragedSuffixINT = "_ENRAGED_INT"
)

/*
================
EnragedScaling

The boot-time scaling of the Enraged variants (F13). References names the
reference unique's codename per level cap; the multipliers apply to the
reference's numbers, ModelScale to the base's model.
================
*/
type EnragedScaling struct {
	References     map[uint8]string
	HP             float64
	PhysicalAttack float64
	MagicalAttack  float64
	Defense        float64
	ModelScale     float64
	// Ring is the ground ring each build stands on (port-only, custom),
	// published on its reference row (RefObjRow.GroundRing).
	Ring EnragedRing
}

/*
================
EnragedRing

Port-only, custom (owner, after the in-game tests of an effect-program
aura): the coloured ground ring that tells STR from INT Enraged uniques
at a glance. Each build names a native selection ring texture (Slot,
select_01..04) and the RGB it is multiplied by; the width follows the
unique's body. Shown false: no ring. Presentation only.
================
*/
type EnragedRing struct {
	Shown   bool
	STRSlot uint8
	INTSlot uint8
	STR     [3]float64
	INT     [3]float64
}

/*
================
EnragedRing.Of

The slot and tint of build's ring.
================
*/
func (ring EnragedRing) Of(build UniqueBuild) (uint8, [3]float64) {
	if build == UniqueBuildINT {
		return ring.INTSlot, ring.INT
	}
	return ring.STRSlot, ring.STR
}

/*
================
EnragedRing.Validate

A shown ring's slots name a native selection ring, its tints are RGB
factors in [0, 1] (the client refuses any other).
================
*/
func (ring EnragedRing) Validate() error {
	if !ring.Shown {
		return nil
	}
	if ring.STRSlot >= enragedRingSlots || ring.INTSlot >= enragedRingSlots {
		return fmt.Errorf("enraged ring: slots %d/%d are not below %d", ring.STRSlot, ring.INTSlot, enragedRingSlots)
	}
	for _, tint := range [][3]float64{ring.STR, ring.INT} {
		if slices.ContainsFunc(tint[:], func(channel float64) bool { return !(channel >= 0 && channel <= 1) }) {
			return fmt.Errorf("enraged ring: tint %v is outside [0, 1]", tint)
		}
	}
	return nil
}

/*
================
EnragedScaling.Validate
================
*/
func (scaling EnragedScaling) Validate() error {
	if len(scaling.References) == 0 {
		return fmt.Errorf("enraged scaling: no reference unique for any level cap")
	}
	for name, value := range map[string]float64{
		"hp": scaling.HP, "physicalAttack": scaling.PhysicalAttack, "magicalAttack": scaling.MagicalAttack,
		"defense": scaling.Defense, "modelScale": scaling.ModelScale,
	} {
		if !(value > 0) || value > enragedMultiplierCeiling {
			return fmt.Errorf("enraged scaling: %s %v is outside (0, %d]", name, value, enragedMultiplierCeiling)
		}
	}
	return scaling.Ring.Validate()
}

// enragedMultiplierCeiling bounds every multiplier: a typo of 300 for 3
// would make an unkillable monster.
const enragedMultiplierCeiling = 100

// enragedRingSlots: the client's native selection ring textures.
const enragedRingSlots = 4

/*
================
EnragedBase

Whether ref may have Enraged variants: an announced native unique (grade
3) that is neither a build-locked copy, a scripted actor nor a structure.
================
*/
func EnragedBase(ref MonsterRef) bool {
	return RarityAnnounces(ref.MonsterType&0x0f) && ref.VariantOf == "" && ref.EnragedOf == 0 &&
		!ref.EventActor && !ref.Structure && ref.MaxHP > 0 && ref.CombatPinned
}

/*
================
AppendEnragedUniques

Adds the STR and INT variant of every EnragedBase reference, in reference
id order, built at levelCap from scaling's reference for that cap. A nil
scaling changes nothing. power is the default-skill attack power
(enterworld.MonsterSkillAttackPower); a base without attacking skills
keeps the plain multipliers.
================
*/
func AppendEnragedUniques(template Template, scaling *EnragedScaling, levelCap uint8, power AttackPowerOf) (Template, error) {
	if scaling == nil {
		return template, nil
	}
	if err := scaling.Validate(); err != nil {
		return Template{}, err
	}
	codename, ok := scaling.References[levelCap]
	if !ok {
		return Template{}, fmt.Errorf("enraged scaling: no reference unique for level cap %d", levelCap)
	}
	referenceID, ok := refIDByCodename(template.Refs, codename)
	if !ok {
		return Template{}, fmt.Errorf("enraged scaling: reference unique %s is not in the template", codename)
	}
	reference := template.Refs[referenceID]
	if !reference.CombatPinned || reference.MaxHP == 0 {
		return Template{}, fmt.Errorf("enraged scaling: reference unique %s has no combat numbers", codename)
	}
	bases := make([]uint32, 0)
	for id, ref := range template.Refs {
		if EnragedBase(ref) {
			bases = append(bases, id)
		}
	}
	slices.Sort(bases)
	refs := maps.Clone(template.Refs)
	next := enragedRefBase
	for _, id := range bases {
		for _, build := range []UniqueBuild{UniqueBuildSTR, UniqueBuildINT} {
			if existing, taken := refs[next]; taken {
				return Template{}, fmt.Errorf("enraged scaling: reference %d is already %s", next, existing.Codename)
			}
			refs[next] = enragedRef(template.Refs[id], reference, next, build, levelCap, *scaling, power)
			next++
		}
	}
	result := TemplateFromParts(refs, template.Nests).withTempleEntry(template)
	result.EvidenceMatches = template.EvidenceMatches
	result.SummonRefs = append([]uint32(nil), template.SummonRefs...)
	built := *scaling
	built.References = maps.Clone(scaling.References)
	result.EnragedScaling = &built
	return result, nil
}

/*
================
enragedRef

One variant: the base's identity, model, skills and behaviour; the
reference's combat numbers times the multipliers; the cap's level.
================
*/
func enragedRef(base, reference MonsterRef, id uint32, build UniqueBuild, levelCap uint8, scaling EnragedScaling, power AttackPowerOf) MonsterRef {
	ref := base
	suffix := enragedSuffixSTR
	if build == UniqueBuildINT {
		suffix = enragedSuffixINT
	}
	ref.RefObjID = id
	ref.Codename = base.Codename + suffix
	ref.NameStrID = base.NameStrID + suffix
	ref.Name = "[" + build.Label() + "] " + enragedNamePrefix + base.DisplayName()
	ref.VariantOf = base.Codename
	ref.EnragedOf = base.RefObjID
	ref.UniqueBuild = build
	ref.Level = levelCap
	ref.MaxHP = scaledHP(reference.MaxHP, scaling.HP)
	// F38: the reference's natural recovery, with no multiplier of its own.
	ref.RecoveryHP = reference.RecoveryHP
	// F35: the native EXP, SP and gold are the reference's. SP derives
	// from ExpToGive; the gold heap and the level gap read Level (the cap,
	// the reference's own level at the shipped cap 90). No Enraged
	// multiplier: the kill share divides damage by the scaled HP.
	ref.ExpToGive = reference.ExpToGive
	ref.PhysicalDefense = reference.PhysicalDefense * scaling.Defense
	ref.MagicalDefense = reference.MagicalDefense * scaling.Defense
	ref.ParryRate, ref.MagicalParry = reference.ParryRate, reference.MagicalParry
	ref.EvasionRate, ref.BlockRate = reference.EvasionRate, reference.BlockRate
	ref.HitRate, ref.CriticalRate = reference.HitRate, reference.CriticalRate
	ratio := attackRatio(base, reference, power)
	ref.LevelClampAttackScale = float32(scaling.PhysicalAttack * ratio)
	ref.MagicalAttackScale = float32(scaling.MagicalAttack * ratio)
	ref.BodyRadius = base.BodyRadius * scaling.ModelScale
	return ref
}

/*
================
MonsterRef.EnragedLabel

The name the Unique Tracker, the Kill History and the appearance notice
give an Enraged variant (F37, F39): its name, which already carries its
build ("[STR] Enraged Tiger Girl", owner, after the in-game test), so the
STR and INT variants of one unique stay apart. Every other reference
answers its display name too; the function stays the one place the
labels are read from.
================
*/
func (ref MonsterRef) EnragedLabel() string {
	return ref.DisplayName()
}

/*
================
scaledHP

A multiplied HP figure, held to the 32-bit field.
================
*/
func scaledHP(value uint32, factor float64) uint32 {
	scaled := float64(value) * factor
	if scaled >= float64(^uint32(0)) {
		return ^uint32(0)
	}
	return uint32(scaled)
}

/*
================
attackRatio

The reference's default-skill attack power over the base's: the factor
that makes the base's own skills hit like the reference's. One when
either has no attacking skill (or no power source is given), so the
plain multiplier applies.
================
*/
func attackRatio(base, reference MonsterRef, power AttackPowerOf) float64 {
	if power == nil {
		return 1
	}
	own, target := power(base), power(reference)
	if own <= 0 || target <= 0 {
		return 1
	}
	return target / own
}
