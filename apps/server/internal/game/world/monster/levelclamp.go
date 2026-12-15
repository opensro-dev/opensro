/*
===========================================================================

levelclamp.go - ordinary monsters above the level cap brought below it
(port-only, not native)

SRO_MOB_LEVEL_CLAMP is a switch (unset or "off" is native). While it is on,
every ordinary monster above the shard's level cap (SRO_LEVEL_CAP: 90, 100
or 110) is rewritten, once, when the population template is built: it
takes the target level, one below the cap (the owner's rule: above 100
becomes 99), and each stat loses exactly the
growth a typical ordinary monster gains between the target and its own
level, so a monster tougher than its peers stays that much tougher. A
small bonus for each level it stood above the target keeps a deeper
monster a little stronger than a native one at the target.

The level drives everything else the monster gives: the gold heap, the
equipment and seal tables, the kill EXP level gap and the damage level
advantage all read MonsterRef.Level, so they follow without code of their
own. Champion, giant and party promotions scale from the rewritten row as
they scale from a native one.

"Typical" is a curve, not a reference monster: the median of each stat at
each level over the ordinary monsters the shard loads, fitted as one
exponential (a straight line through the medians' logarithms) from a few
levels below the target upward. The medians keep one odd row (a seal
stone, a tomb tank) from moving its level; the fit keeps one odd level
from moving the curve; and the target level needs no monster of its own.

===========================================================================
*/

package monster

import (
	"fmt"
	"math"
	"os"
	"sort"
	"strings"
)

// EnvMobLevelClamp turns the clamp on ("on", "1", "true"); unset, "off",
// "0" or "false" is native. The level comes from the level cap.
const EnvMobLevelClamp = "SRO_MOB_LEVEL_CLAMP"

const (
	// levelClampMinCap is the lowest cap the clamp accepts: the target is
	// one below it and must be a level.
	levelClampMinCap = 2
	// levelClampCurveWindow is how many levels below the target the curve's
	// samples reach, so the fit is anchored on both sides of the target.
	levelClampCurveWindow = 10
	// levelClampBonusPerLevel and levelClampBonusCap: +1% for each level the
	// monster stood above the target, at most +20% (the owner's choice).
	levelClampBonusPerLevel = 0.01
	levelClampBonusCap      = 0.20
	// levelClampMinCurveLevels is the fewest distinct levels a line can be
	// fitted through.
	levelClampMinCurveLevels = 2
	// levelLadderMinLevels: a group of rows naming one base in their
	// original-codename column, across at least this many levels, is a
	// level ladder (COS_GUARD_*_001.._110, the siege summons), resolved by
	// level (MonsterState.LevelReference). A clone family (a base and its
	// _CLON, _CLON2, _CLON3) spans at most four.
	levelLadderMinLevels = 10
	// regularMonsterTypeID4 is the ordinary monster's TypeID4 (column 12):
	// thieves are 2, hunters 3, quest monsters (MOB_QT_*) 4.
	regularMonsterTypeID4 = 1
	// normalMonsterType is characterdata column 15's ordinary row; uniques
	// are 3 and the tomb's sub-bosses 8.
	normalMonsterType = 0
)

// levelClampSkippedPrefixes are families whose rows are looked up by
// level, or that the owner left out: the Muhan waves pick their kind by
// level (simulation/muhan_chain.go), and the event monsters (MOV_EV_*,
// MOB_EV_*) are level-stamped copies scaled to whoever summons them.
var levelClampSkippedPrefixes = []string{"MOB_MUHAN_", "MOV_EV_", "MOB_EV_"}

// The stats the clamp rewrites, in one fixed order.
const (
	clampHP = iota
	clampPhysicalDefense
	clampMagicalDefense
	clampParry
	clampMagicalParry
	clampEvasion
	clampHit
	clampExp
	clampAttack
	clampStatCount
)

// clampStatNames name each stat in the boot log and in errors.
var clampStatNames = [clampStatCount]string{"hp", "pdef", "mdef", "parry", "mparry", "evasion", "hit", "exp", "attack"}

// clampStatBonus marks the stats that take the per-level bonus (the
// owner's choice: hit points, both defences, the EXP and SP they give,
// and attack). Parry, evasion and hit only lose their growth.
var clampStatBonus = [clampStatCount]bool{true, true, true, false, false, false, false, true, true}

/*
================
AttackPowerOf

A reference's attack power for the curve: the mean of its default
skills' attack ranges, or zero when it has none. Package monster holds
no skill table, so the caller that does supplies it; nil leaves every
reference's attack as authored.
================
*/
type AttackPowerOf func(ref MonsterRef) float64

/*
================
LevelClampResult

What a clamp did, for the boot log: the cap, the target, how many
references it rewrote, and the fitted growth per level of each stat (the
fraction a typical monster gains from one level to the next).
================
*/
type LevelClampResult struct {
	Cap     uint8
	Target  uint8
	Clamped int
	Growth  [clampStatCount]float64
}

/*
================
LevelClampResult.Summary

One line for the boot log: how many types moved, and each stat's
fitted growth as a percentage per level.
================
*/
func (r LevelClampResult) Summary() string {
	var line strings.Builder
	fmt.Fprintf(&line, "%d ordinary monster types above the level cap %d now stand at level %d; typical growth per level:", r.Clamped, r.Cap, r.Target)
	for stat, growth := range r.Growth {
		fmt.Fprintf(&line, " %s %.2f%%", clampStatNames[stat], (math.Exp(growth)-1)*100)
	}
	return line.String()
}

/*
================
MobLevelClampFromEnv

Whether the clamp is on. Any other value refuses startup, like
SRO_LEVEL_CAP: a typo (or a level, which the cap now names) must not
silently run the native shard.
================
*/
func MobLevelClampFromEnv() (bool, error) {
	value := strings.ToLower(strings.TrimSpace(os.Getenv(EnvMobLevelClamp)))
	switch value {
	case "", "off", "0", "false":
		return false, nil
	case "on", "1", "true":
		return true, nil
	}
	return false, fmt.Errorf("%s must be on or off (the level follows SRO_LEVEL_CAP), got %q", EnvMobLevelClamp, value)
}

/*
================
Template.WithLevelClamp

A template whose ordinary monsters above levelCap stand one level below
it, their stats taken down the fitted curve and the bonus added; the
monsters at the cap keep their rows. The receiver's reference map is
left as it was. It runs after every family is appended, so the curve
sees the whole population the shard spawns.
================
*/
func (t Template) WithLevelClamp(levelCap uint8, attackOf AttackPowerOf) (Template, LevelClampResult, error) {
	result := LevelClampResult{Cap: levelCap}
	if levelCap < levelClampMinCap {
		return t, result, fmt.Errorf("%s: level cap %d is below %d", EnvMobLevelClamp, levelCap, levelClampMinCap)
	}
	target := levelCap - 1
	result.Target = target
	ordinary := levelClampOrdinary(t.Refs)
	attack := levelClampAttack(t.Refs, ordinary, attackOf)
	candidates := 0
	for id := range ordinary {
		if t.Refs[id].Level > levelCap {
			candidates++
		}
	}
	if candidates == 0 {
		return t, result, nil
	}
	growth, attackFitted, err := levelClampGrowth(t.Refs, ordinary, attack, target)
	if err != nil {
		return t, result, err
	}
	if !attackFitted {
		// No attack curve: every attack stays as authored.
		attack = map[uint32]float64{}
	}
	result.Growth = growth
	refs := make(map[uint32]MonsterRef, len(t.Refs))
	for id, ref := range t.Refs {
		if ordinary[id] && ref.Level > levelCap {
			ref = clampReference(ref, attack[id], target, growth)
			result.Clamped++
		}
		refs[id] = ref
	}
	t.Refs = refs
	return t, result, nil
}

/*
================
levelClampOrdinary

The references the clamp may touch and the curve samples: ordinary
(TypeID4 1), normal-grade (type 0) monsters with their whole combat and
reward tail, that are not a structure, a GM dummy, an event actor, a
family looked up by level, or a row of a level ladder. A ladder is
resolved by level (the siege tablet, MonsterState.LevelReference), so
its rows keep their levels; a clone naming its base stays ordinary.
================
*/
func levelClampOrdinary(refs map[uint32]MonsterRef) map[uint32]bool {
	ladders := levelLadders(refs)
	ordinary := make(map[uint32]bool, len(refs))
	for id, ref := range refs {
		if levelClampEligible(ref) && !ladders[levelLadderKey(ref)] {
			ordinary[id] = true
		}
	}
	return ordinary
}

/*
================
levelLadderKey

The group a row belongs to: the base its original-codename column names,
or its own codename when that column names no row (a base, or the native
rows whose column holds a Korean name).
================
*/
func levelLadderKey(ref MonsterRef) string {
	if ref.OriginalCodename == "" || ref.OriginalCodename == "xxx" {
		return ref.Codename
	}
	return ref.OriginalCodename
}

/*
================
levelLadders

The group keys that span levelLadderMinLevels or more distinct levels.
================
*/
func levelLadders(refs map[uint32]MonsterRef) map[string]bool {
	levels := map[string]map[uint8]bool{}
	for _, ref := range refs {
		key := levelLadderKey(ref)
		if levels[key] == nil {
			levels[key] = map[uint8]bool{}
		}
		levels[key][ref.Level] = true
	}
	ladders := map[string]bool{}
	for key, seen := range levels {
		if len(seen) >= levelLadderMinLevels {
			ladders[key] = true
		}
	}
	return ladders
}

/*
================
levelClampEligible
================
*/
func levelClampEligible(ref MonsterRef) bool {
	if ref.TypeID4 != regularMonsterTypeID4 || ref.MonsterType != normalMonsterType || ref.Level == 0 {
		return false
	}
	if !ref.CombatPinned || !ref.RewardActionPinned || ref.MaxHP == 0 {
		return false
	}
	if ref.Structure || ref.TrainingDummy || ref.EventActor || ref.OneDamageHits || ref.VariantOf != "" {
		return false
	}
	for _, prefix := range levelClampSkippedPrefixes {
		if strings.HasPrefix(ref.Codename, prefix) {
			return false
		}
	}
	return true
}

/*
================
levelClampAttack

Each ordinary reference's attack power, or none at all without a source.
================
*/
func levelClampAttack(refs map[uint32]MonsterRef, ordinary map[uint32]bool, attackOf AttackPowerOf) map[uint32]float64 {
	attack := make(map[uint32]float64, len(ordinary))
	if attackOf == nil {
		return attack
	}
	for id := range ordinary {
		attack[id] = attackOf(refs[id])
	}
	return attack
}

/*
================
clampStatValues

The reference's stats in clamp order, attack from the caller's table.
================
*/
func clampStatValues(ref MonsterRef, attack float64) [clampStatCount]float64 {
	return [clampStatCount]float64{
		clampHP:              float64(ref.MaxHP),
		clampPhysicalDefense: ref.PhysicalDefense,
		clampMagicalDefense:  ref.MagicalDefense,
		clampParry:           ref.ParryRate,
		clampMagicalParry:    ref.MagicalParry,
		clampEvasion:         ref.EvasionRate,
		clampHit:             ref.HitRate,
		clampExp:             float64(ref.ExpToGive),
		clampAttack:          attack,
	}
}

/*
================
levelClampGrowth

Each stat's fitted growth per level, and whether attack was fitted. The
samples are the ordinary references from levelClampCurveWindow below
the target upward; a stat that is zero (no attack skill, no EXP) is no
sample. A stat whose curve falls with level loses nothing (growth zero).
Attack is optional: without a source or enough attack skills it is not
fitted and every attack stays as authored. Any other stat with too few
levels refuses, since the clamp could not say what its level is worth.
================
*/
func levelClampGrowth(refs map[uint32]MonsterRef, ordinary map[uint32]bool, attack map[uint32]float64, target uint8) ([clampStatCount]float64, bool, error) {
	var growth [clampStatCount]float64
	var samples [clampStatCount]map[uint8][]float64
	for stat := range samples {
		samples[stat] = map[uint8][]float64{}
	}
	floor := int(target) - levelClampCurveWindow
	for id := range ordinary {
		if int(refs[id].Level) >= floor {
			addLevelClampSamples(&samples, refs[id], attack[id])
		}
	}
	attackFitted := false
	for stat := range growth {
		slope, ok := levelClampSlope(samples[stat])
		if stat == clampAttack {
			attackFitted = ok
		} else if !ok {
			return growth, false, fmt.Errorf("%s (target %d): the %s curve has fewer than %d levels of ordinary monsters from level %d up",
				EnvMobLevelClamp, target, clampStatNames[stat], levelClampMinCurveLevels, max(floor, 1))
		}
		growth[stat] = math.Max(slope, 0)
	}
	return growth, attackFitted, nil
}

/*
================
addLevelClampSamples

One reference's nonzero stats, filed under its level.
================
*/
func addLevelClampSamples(samples *[clampStatCount]map[uint8][]float64, ref MonsterRef, attack float64) {
	for stat, value := range clampStatValues(ref, attack) {
		if value > 0 {
			samples[stat][ref.Level] = append(samples[stat][ref.Level], value)
		}
	}
}

/*
================
levelClampSlope

The least-squares slope of ln(median) against level: the curve's growth
per level, as a natural-log rate. Levels are visited in order so the sum
is the same on every run.
================
*/
func levelClampSlope(byLevel map[uint8][]float64) (float64, bool) {
	if len(byLevel) < levelClampMinCurveLevels {
		return 0, false
	}
	levels := make([]int, 0, len(byLevel))
	for level := range byLevel {
		levels = append(levels, int(level))
	}
	sort.Ints(levels)
	var meanX, meanY float64
	ys := make([]float64, len(levels))
	for i, level := range levels {
		ys[i] = math.Log(levelClampMedian(byLevel[uint8(level)]))
		meanX += float64(level)
		meanY += ys[i]
	}
	meanX /= float64(len(levels))
	meanY /= float64(len(levels))
	var covariance, variance float64
	for i, level := range levels {
		dx := float64(level) - meanX
		covariance += dx * (ys[i] - meanY)
		variance += dx * dx
	}
	return covariance / variance, true
}

/*
================
levelClampMedian
================
*/
func levelClampMedian(values []float64) float64 {
	sorted := append([]float64(nil), values...)
	sort.Float64s(sorted)
	middle := len(sorted) / 2
	if len(sorted)%2 == 1 {
		return sorted[middle]
	}
	return (sorted[middle-1] + sorted[middle]) / 2
}

/*
================
LevelClampFactor

What one stat of a monster levelsAbove the target is multiplied by: the
typical monster's growth over those levels taken off, and the bonus on
the stats that carry it. growth is the natural-log rate per level.
================
*/
func LevelClampFactor(growth float64, levelsAbove int, bonus bool) float64 {
	factor := math.Exp(-growth * float64(levelsAbove))
	if bonus {
		factor *= 1 + math.Min(levelClampBonusPerLevel*float64(levelsAbove), levelClampBonusCap)
	}
	return factor
}

/*
================
clampReference

One reference at the target level. Whole-number columns are rounded; a
monster keeps at least one hit point and one point of any stat it had.
================
*/
func clampReference(ref MonsterRef, attack float64, target uint8, growth [clampStatCount]float64) MonsterRef {
	above := int(ref.Level) - int(target)
	var factor [clampStatCount]float64
	for stat := range factor {
		factor[stat] = LevelClampFactor(growth[stat], above, clampStatBonus[stat])
	}
	return scaleLevelStats(ref, target, factor, attack > 0)
}

/*
================
RaiseArenaLevel

Port-only survival instances. Scale combat ratings with the level ratio,
attack and health with its square. Keep the original XP and loot identity.
================
*/
func RaiseArenaLevel(ref MonsterRef, target uint8) MonsterRef {
	if ref.Level == 0 || target <= ref.Level {
		return ref
	}
	ratio := float64(target) / float64(ref.Level)
	var factor [clampStatCount]float64
	for i := range factor {
		factor[i] = ratio
	}
	factor[clampHP] = ratio * ratio
	factor[clampAttack] = ratio * ratio
	if ref.LevelClampAttackScale > 0 {
		factor[clampAttack] *= float64(ref.LevelClampAttackScale)
	}
	factor[clampExp] = 1
	return scaleLevelStats(ref, target, factor, true)
}

/*
================
scaleLevelStats
================
*/
func scaleLevelStats(ref MonsterRef, target uint8, factor [clampStatCount]float64, scaleAttack bool) MonsterRef {
	ref.Level = target
	ref.MaxHP = uint32(min(clampScaled(float64(ref.MaxHP), factor[clampHP]), math.MaxUint32))
	ref.PhysicalDefense = clampScaled(ref.PhysicalDefense, factor[clampPhysicalDefense])
	ref.MagicalDefense = clampScaled(ref.MagicalDefense, factor[clampMagicalDefense])
	ref.ParryRate = clampScaled(ref.ParryRate, factor[clampParry])
	ref.MagicalParry = clampScaled(ref.MagicalParry, factor[clampMagicalParry])
	ref.EvasionRate = clampScaled(ref.EvasionRate, factor[clampEvasion])
	ref.HitRate = clampScaled(ref.HitRate, factor[clampHit])
	ref.ExpToGive = uint32(min(clampScaled(float64(ref.ExpToGive), factor[clampExp]), math.MaxUint32))
	if scaleAttack {
		ref.LevelClampAttackScale = float32(factor[clampAttack])
	}
	return ref
}

/*
================
clampScaled

value times factor, rounded, and never below one when value was not zero.
================
*/
func clampScaled(value, factor float64) float64 {
	if value <= 0 {
		return value
	}
	return math.Max(math.Round(value*factor), 1)
}
