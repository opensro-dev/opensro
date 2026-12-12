/*
===========================================================================

enraged_summons.go - an Enraged unique's summons, raised to the level cap

Port-only, custom (SRO_SERVER_MISSIONS, owner decisions F40 and F40.1).
An Enraged unique summons its base's native children (the same skill, the
same counts, timings and triggers), but each child stands at the level
cap. At boot every native child an Enraged variant can summon gets one
raised reference:

  - the child's identity, model, skills, AI and category: its row is
    copied, its native codename rides VariantOf (so BaseCodename, the
    summon tactics and the summon policy read the native child), and the
    spawn keeps the native grade (RarityOverride);
  - the level cap as its level, so the native gold heap, the loot tables
    and the kill EXP level gap follow the cap with no code of their own;
  - each combat stat and its ExpToGive times what a typical ordinary
    monster gains from the child's level to the cap: the per-level
    medians of the level clamp's ordinary set (their own rows, no
    copies), an exponential fitted within five levels of each end, read
    at both ends (raiseCurve). One exponential from level 1 to the cap
    misses the growth slowing at high levels and gave a level-18 child
    five times a level-90 monster's hit points. A child keeps its place
    among its peers: a tough one stays that much tougher. The category's
    own multipliers (champion, giant, elite, party...) apply on top,
    natively, from the spawn grade;
  - no Enraged multiplier and no build lock (F40.1).

The raise is not the level clamp: SRO_MOB_LEVEL_CLAMP brings ordinary
monsters down and never touches these rows (VariantOf excludes them), and
this file only reads the clamp's sampling and fitting helpers, so the
clamp's behaviour is unchanged. A child already at or above the cap keeps
its native row, and so does a child of the unique category: the ordinary
curve says nothing about a unique, and no Enraged parent of v1.150
summons one (the _L3 rows name their _L2 form with a count of 0). Ordinary uniques' summons are never redirected: only an
Enraged parent asks for a raised child (simulation/monstersummon.go).

===========================================================================
*/
package monster

import (
	"fmt"
	"maps"
	"math"
	"slices"
)

const (
	// enragedSummonCurveWindow is how many levels on each side of a level
	// the local curve reads: wide enough that one odd level cannot move
	// it, narrow enough to follow the growth slowing toward the cap.
	enragedSummonCurveWindow = 5
	// enragedSummonRefBase is the first raised summon reference id, a
	// thousand above the Enraged variants (enragedRefBase).
	enragedSummonRefBase uint32 = 5003000
	// enragedSummonSuffix marks a raised summon's codename.
	enragedSummonSuffix = "_ENRAGED_SUMMON"
	// enragedSummonNoCopy are the original-codename column's values that
	// name no other row (levelLadderKey reads the same column).
	enragedSummonNoCopy = "xxx"
)

/*
================
raiseCurve

The typical ordinary monster, level by level: each stat's median at
each level, over the ordinary references (the level clamp's set) that
are their own row, not a copy of another (a _CLON keeps its base's
numbers; a _STRONG tank has twenty to thirty times its base's hit
points, and a level's median of two rows would take half of it).
================
*/
type raiseCurve struct {
	samples [clampStatCount]map[uint8][]float64
}

/*
================
newRaiseCurve
================
*/
func newRaiseCurve(refs map[uint32]MonsterRef, attackOf AttackPowerOf) raiseCurve {
	var curve raiseCurve
	for stat := range curve.samples {
		curve.samples[stat] = map[uint8][]float64{}
	}
	ordinary := levelClampOrdinary(refs)
	attack := levelClampAttack(refs, ordinary, attackOf)
	for id := range ordinary {
		ref := refs[id]
		if ref.OriginalCodename != "" && ref.OriginalCodename != enragedSummonNoCopy && ref.OriginalCodename != ref.Codename {
			continue
		}
		addLevelClampSamples(&curve.samples, ref, attack[id])
	}
	return curve
}

/*
================
raiseCurve.at

The stat's typical value at level: the exponential fitted through the
per-level medians within enragedSummonCurveWindow of it, read at it.
False when fewer than two levels there have a sample: the curve says
nothing it was not shown (no extrapolation past the data).
================
*/
func (c raiseCurve) at(stat int, level uint8) (float64, bool) {
	var levels, logs []float64
	for l := int(level) - enragedSummonCurveWindow; l <= int(level)+enragedSummonCurveWindow; l++ {
		if l < 1 || l > math.MaxUint8 {
			continue
		}
		if values := c.samples[stat][uint8(l)]; len(values) > 0 {
			levels = append(levels, float64(l))
			logs = append(logs, math.Log(levelClampMedian(values)))
		}
	}
	if len(levels) < levelClampMinCurveLevels {
		return 0, false
	}
	var meanX, meanY float64
	for i := range levels {
		meanX += levels[i]
		meanY += logs[i]
	}
	meanX /= float64(len(levels))
	meanY /= float64(len(levels))
	var covariance, variance float64
	for i := range levels {
		covariance += (levels[i] - meanX) * (logs[i] - meanY)
		variance += (levels[i] - meanX) * (levels[i] - meanX)
	}
	return math.Exp(meanY + covariance/variance*(float64(level)-meanX)), true
}

/*
================
raiseCurve.factor

What the typical monster gains from level from to level to, never below
one: a raised child is never weaker than its native row.
================
*/
func (c raiseCurve) factor(stat int, from, to uint8) (float64, bool) {
	low, okLow := c.at(stat, from)
	high, okHigh := c.at(stat, to)
	if !okLow || !okHigh {
		return 0, false
	}
	return math.Max(high/low, 1), true
}

/*
================
raisedSummonRef

One raised child: the native row at the cap, each stat times the typical
monster's gain from the child's level to the cap. Every stat but attack
must have a curve at both levels; attack is optional (no attack source
leaves it native), as in the level clamp.
================
*/
func raisedSummonRef(native MonsterRef, id uint32, levelCap uint8, curve raiseCurve) (MonsterRef, error) {
	var factor [clampStatCount]float64
	for stat := range factor {
		value, ok := curve.factor(stat, native.Level, levelCap)
		if !ok && stat != clampAttack {
			return MonsterRef{}, fmt.Errorf("no typical %s at level %d or %d", clampStatNames[stat], native.Level, levelCap)
		}
		factor[stat] = value
	}
	ref := native
	ref.RefObjID = id
	ref.Codename = native.Codename + enragedSummonSuffix
	ref.VariantOf = native.Codename
	ref.Level = levelCap
	ref.MaxHP = uint32(min(clampScaled(float64(native.MaxHP), factor[clampHP]), math.MaxUint32))
	ref.PhysicalDefense = clampScaled(native.PhysicalDefense, factor[clampPhysicalDefense])
	ref.MagicalDefense = clampScaled(native.MagicalDefense, factor[clampMagicalDefense])
	ref.ParryRate = clampScaled(native.ParryRate, factor[clampParry])
	ref.MagicalParry = clampScaled(native.MagicalParry, factor[clampMagicalParry])
	ref.EvasionRate = clampScaled(native.EvasionRate, factor[clampEvasion])
	ref.HitRate = clampScaled(native.HitRate, factor[clampHit])
	ref.ExpToGive = uint32(min(clampScaled(float64(native.ExpToGive), factor[clampExp]), math.MaxUint32))
	if factor[clampAttack] > 0 {
		// Zero MagicalAttackScale lets this factor scale both lanes.
		ref.LevelClampAttackScale = float32(factor[clampAttack])
	}
	return ref, nil
}

/*
================
enragedSummonRaised

Whether a native child takes a raised row: below the cap, a living
ordinary or graded monster, not a unique and not an Enraged variant.
================
*/
func enragedSummonRaised(native MonsterRef, levelCap uint8) bool {
	return native.EnragedOf == 0 && native.Level < levelCap && native.MaxHP > 0 && !RarityAnnounces(native.MonsterType&0x0f)
}

/*
================
AppendEnragedSummons

Adds one raised reference for every child in children (the native
summons the Enraged variants can call, transitively) that
enragedSummonRaised admits, in reference id order, and records
native -> raised in EnragedSummons. One curve, read on the
template's own ordinary population, raises them all.
================
*/
func AppendEnragedSummons(template Template, children []uint32, levelCap uint8, attackOf AttackPowerOf) (Template, error) {
	ids := slices.Clone(children)
	slices.Sort(ids)
	ids = slices.Compact(ids)
	refs := maps.Clone(template.Refs)
	raised := map[uint32]uint32{}
	next := enragedSummonRefBase
	curve := newRaiseCurve(template.Refs, attackOf)
	for _, id := range ids {
		native, ok := template.Refs[id]
		if !ok {
			return Template{}, fmt.Errorf("enraged summons: child %d is not in the template", id)
		}
		if !enragedSummonRaised(native, levelCap) {
			continue
		}
		if existing, taken := refs[next]; taken {
			return Template{}, fmt.Errorf("enraged summons: reference %d is already %s", next, existing.Codename)
		}
		ref, err := raisedSummonRef(native, next, levelCap, curve)
		if err != nil {
			return Template{}, fmt.Errorf("enraged summons: %s: %w", native.Codename, err)
		}
		refs[next] = ref
		raised[id] = next
		next++
	}
	result := TemplateFromParts(refs, template.Nests).withTempleEntry(template)
	result.EvidenceMatches = template.EvidenceMatches
	result.SummonRefs = append([]uint32(nil), template.SummonRefs...)
	result.EnragedSummons = raised
	return result, nil
}

/*
================
Template.EnragedSummon

The raised reference an Enraged parent summons in place of the native
child, or false (no raise: the child keeps its native row).
================
*/
func (t Template) EnragedSummon(child uint32) (uint32, bool) {
	id, ok := t.EnragedSummons[child]
	return id, ok
}

/*
================
Template.EnragedSummonModel

The native child a raised reference wears the model of, or false.
================
*/
func (t Template) EnragedSummonModel(raised uint32) (uint32, bool) {
	for native, id := range t.EnragedSummons {
		if id == raised {
			return native, true
		}
	}
	return 0, false
}
