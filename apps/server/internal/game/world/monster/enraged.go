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
	"strings"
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
reference's numbers, ModelScale to the base's model. ModelScales names
the bases (by codename) that stand at a size of their own instead; a
name the game data lacks changes nothing.
================
*/
type EnragedScaling struct {
	References     map[uint8]string
	HP             float64
	PhysicalAttack float64
	MagicalAttack  float64
	Defense        float64
	ModelScale     float64
	ModelScales    map[string]float64
	// Ring is the ground ring each build stands on (port-only, custom),
	// published on its reference row (RefObjRow.GroundRing).
	Ring EnragedRing
	// Emblem is the mark beside each build's overhead name (port-only,
	// custom), published on its reference row (RefObjRow.NameEmblem).
	Emblem EnragedEmblem
	// Aura is the permanent effect each build wears (port-only, custom),
	// published on its reference row (RefObjRow.Aura).
	Aura EnragedAura
	// DebuffArea is the area each variant casts in combat (port-only,
	// custom, enraged_debuff.go); nil casts none.
	DebuffArea *EnragedDebuffArea
}

/*
================
EnragedAura

Port-only, custom (owner): the permanent, colour-coded effect each build
wears (monster/skill_nachal_attack1_motion_wait.efp, skill 3047 stage 0):
red for STR, blue for INT. Shown false: no aura. Presentation only.
================
*/
type EnragedAura struct {
	Shown  bool
	Effect string
	STR    [3]float64
	INT    [3]float64
}

/*
================
EnragedAura.Of

The effect and tint of build's aura.
================
*/
func (aura EnragedAura) Of(build UniqueBuild) (string, [3]float64) {
	if build == UniqueBuildINT {
		return aura.Effect, aura.INT
	}
	return aura.Effect, aura.STR
}

/*
================
EnragedAura.Validate

A shown aura names a client effect resource and RGB factors in [0, 1].
================
*/
func (aura EnragedAura) Validate() error {
	if !aura.Shown {
		return nil
	}
	if strings.TrimSpace(aura.Effect) == "" {
		return fmt.Errorf("enraged aura: effect is empty")
	}
	for _, tint := range [][3]float64{aura.STR, aura.INT} {
		if slices.ContainsFunc(tint[:], func(channel float64) bool { return !(channel >= 0 && channel <= 1) }) {
			return fmt.Errorf("enraged aura: tint %v is outside [0, 1]", tint)
		}
	}
	return nil
}

/*
================
EnragedScaling.ModelScaleOf

The size factor of base's variants: its own, or the common one.
================
*/
func (scaling EnragedScaling) ModelScaleOf(base string) float64 {
	if own, named := scaling.ModelScales[base]; named {
		return own
	}
	return scaling.ModelScale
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
EnragedEmblem

Port-only, custom (owner, after the visual board of native candidates):
the native icon drawn left of an Enraged unique's overhead name, at the
Party Monster mark's slot, in place of its "[STR]"/"[INT]" prefix, and
in its target window's grade row with the build's label in its colour.
Each build names a client texture path (Media/...ddj) and the RGB of
its label. Shown false: no emblem, the overhead name keeps its prefix.
Presentation only.
================
*/
type EnragedEmblem struct {
	Shown      bool
	STRTexture string
	INTTexture string
	STR        [3]float64
	INT        [3]float64
}

/*
================
EnragedEmblem.Of

The texture and label colour of build's emblem.
================
*/
func (emblem EnragedEmblem) Of(build UniqueBuild) (string, [3]float64) {
	if build == UniqueBuildINT {
		return emblem.INTTexture, emblem.INT
	}
	return emblem.STRTexture, emblem.STR
}

/*
================
EnragedEmblem.Validate

A shown emblem's textures are client archive paths the client accepts
(EmblemTextureValid) and its label colours RGB factors in [0, 1].
================
*/
func (emblem EnragedEmblem) Validate() error {
	if !emblem.Shown {
		return nil
	}
	for _, texture := range []string{emblem.STRTexture, emblem.INTTexture} {
		if !EmblemTextureValid(texture) {
			return fmt.Errorf("enraged emblem: texture %q is not a Media/...ddj path", texture)
		}
	}
	for _, colour := range [][3]float64{emblem.STR, emblem.INT} {
		if slices.ContainsFunc(colour[:], func(channel float64) bool { return !(channel >= 0 && channel <= 1) }) {
			return fmt.Errorf("enraged emblem: label colour %v is outside [0, 1]", colour)
		}
	}
	return nil
}

// emblemTextureMaxLength bounds an emblem path (the client's own bound).
const emblemTextureMaxLength = 128

/*
================
EmblemTextureValid

Whether texture is a client archive image path the client's catalog
reader accepts (entity-name-emblem.ts): "Media/", then lower-case
letters, digits, '_', '-' and '/' segments, ending ".ddj"; no empty or
dot segment.
================
*/
func EmblemTextureValid(texture string) bool {
	rest, ok := strings.CutPrefix(texture, "Media/")
	if !ok || len(texture) > emblemTextureMaxLength {
		return false
	}
	rest, ok = strings.CutSuffix(rest, ".ddj")
	if !ok || rest == "" {
		return false
	}
	for _, segment := range strings.Split(rest, "/") {
		if segment == "" || strings.ContainsFunc(segment, func(r rune) bool {
			return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '_' || r == '-')
		}) {
			return false
		}
	}
	return true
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
	for base, value := range scaling.ModelScales {
		if base == "" || !(value > 0) || value > enragedMultiplierCeiling {
			return fmt.Errorf("enraged scaling: modelScales %q %v is unnamed or outside (0, %d]", base, value, enragedMultiplierCeiling)
		}
	}
	if err := scaling.Ring.Validate(); err != nil {
		return err
	}
	if err := scaling.Aura.Validate(); err != nil {
		return err
	}
	if scaling.DebuffArea != nil {
		if err := scaling.DebuffArea.Validate(); err != nil {
			return err
		}
	}
	return scaling.Emblem.Validate()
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
	built.ModelScales = maps.Clone(scaling.ModelScales)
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
	ref.Name = "[" + build.Label() + "] " + EnragedOverheadName(base)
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
	ref.BodyRadius = base.BodyRadius * scaling.ModelScaleOf(base.Codename)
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
EnragedOverheadName

The name an Enraged variant of base wears beside its emblem: its full
name without the build prefix ("Enraged Tiger Girl"). The full name
stays the reference's (notices, Unique Tracker, Kill History, the
Server Mission panel); only the overhead board and the target window
show this one, and only while the emblem draws.
================
*/
func EnragedOverheadName(base MonsterRef) string {
	return enragedNamePrefix + base.DisplayName()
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
