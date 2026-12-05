/*
===========================================================================

levelclamp_test.go - tests for levelclamp.go

The synthetic population grows exactly exponentially: at every level from
89 to 130 one weak (0.8x), one typical and one tough (1.5x) ordinary
monster, so the median at each level is the typical monster and the
fitted curve is the one the rows were made from.

===========================================================================
*/

package monster

import (
	"math"
	"strings"
	"testing"
)

const (
	clampTestCap       = 100
	clampTestTarget    = clampTestCap - 1
	clampTestFirst     = 89
	clampTestLast      = 130
	clampTestTolerance = 0.005 // rounding of the stored rows moves the fit a little
)

// clampTestCurve is each stat's typical value at the target and its growth
// per level, in clamp order.
var clampTestCurve = [clampStatCount][2]float64{
	clampHP:              {10000, 1.05},
	clampPhysicalDefense: {1000, 1.02},
	clampMagicalDefense:  {2000, 1.02},
	clampParry:           {100, 1.01},
	clampMagicalParry:    {100, 1.01},
	clampEvasion:         {170, 1.01},
	clampHit:             {170, 1.01},
	clampExp:             {9000, 1.04},
	clampAttack:          {500, 1.03},
}

// clampTestShapes are the three monsters at each level: weak, typical, tough.
var clampTestShapes = []float64{0.8, 1, 1.5}

/*
================
clampTestTypical

The typical monster's stat at level.
================
*/
func clampTestTypical(stat int, level int) float64 {
	return clampTestCurve[stat][0] * math.Pow(clampTestCurve[stat][1], float64(level-clampTestTarget))
}

/*
================
clampTestRef

One ordinary monster shape times the typical monster at level.
================
*/
func clampTestRef(id uint32, level int, shape float64) MonsterRef {
	value := func(stat int) float64 { return math.Round(clampTestTypical(stat, level) * shape) }
	return MonsterRef{
		RefObjID: id, Codename: "MOB_TEST_" + string(rune('A'+id%26)), OriginalCodename: "xxx",
		TypeID4: regularMonsterTypeID4, MonsterType: normalMonsterType, Level: uint8(level),
		CombatPinned: true, RewardActionPinned: true,
		MaxHP:           uint32(value(clampHP)),
		PhysicalDefense: value(clampPhysicalDefense), MagicalDefense: value(clampMagicalDefense),
		ParryRate: value(clampParry), MagicalParry: value(clampMagicalParry),
		EvasionRate: value(clampEvasion), HitRate: value(clampHit),
		ExpToGive: uint32(value(clampExp)), CriticalRate: 2,
	}
}

/*
================
clampTestTemplate

The population, and each monster's attack power keyed by id.
================
*/
func clampTestTemplate() (Template, map[uint32]float64) {
	refs := map[uint32]MonsterRef{}
	attack := map[uint32]float64{}
	id := uint32(1)
	for level := clampTestFirst; level <= clampTestLast; level++ {
		for _, shape := range clampTestShapes {
			refs[id] = clampTestRef(id, level, shape)
			attack[id] = math.Round(clampTestTypical(clampAttack, level) * shape)
			id++
		}
	}
	return Template{Refs: refs}, attack
}

/*
================
clampTestAttackOf
================
*/
func clampTestAttackOf(attack map[uint32]float64) AttackPowerOf {
	return func(ref MonsterRef) float64 { return attack[ref.RefObjID] }
}

/*
================
clampTestFind

The id of the population's monster at level with shape.
================
*/
func clampTestFind(t *testing.T, level int, shape float64) uint32 {
	t.Helper()
	for i, s := range clampTestShapes {
		if s == shape {
			return uint32((level-clampTestFirst)*len(clampTestShapes) + i + 1)
		}
	}
	t.Fatalf("no shape %v", shape)
	return 0
}

/*
================
clampTestNear
================
*/
func clampTestNear(t *testing.T, what string, got, want float64) {
	t.Helper()
	if math.Abs(got-want) > want*clampTestTolerance+1 {
		t.Fatalf("%s = %v, want %v", what, got, want)
	}
}

/*
================
TestMobLevelClampFromEnv

Off spellings are native and on spellings switch it on; anything else,
a level included (the cap names the level now), refuses.
================
*/
func TestMobLevelClampFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "OFF": false, "0": false, "false": false,
		"on": true, " ON ": true, "1": true, "true": true} {
		t.Setenv(EnvMobLevelClamp, value)
		if on, err := MobLevelClampFromEnv(); on != want || err != nil {
			t.Fatalf("%q: on %v err %v, want %v", value, on, err, want)
		}
	}
	for _, value := range []string{"99", "110", "yes", "lv99"} {
		t.Setenv(EnvMobLevelClamp, value)
		if _, err := MobLevelClampFromEnv(); err == nil || !strings.Contains(err.Error(), EnvMobLevelClamp) {
			t.Fatalf("%q: err %v, want a refusal naming %s", value, err, EnvMobLevelClamp)
		}
	}
}

/*
================
TestLevelClampTakesTheTypicalGrowthOffAndAddsTheBonus

A typical level-110 monster becomes the typical level-99 monster, with
11% more on hit points, defence, EXP and attack and nothing more on
parry, evasion and hit.
================
*/
func TestLevelClampTakesTheTypicalGrowthOffAndAddsTheBonus(t *testing.T) {
	base, attack := clampTestTemplate()
	clamped, result, err := base.WithLevelClamp(clampTestCap, clampTestAttackOf(attack))
	if err != nil {
		t.Fatal(err)
	}
	if want := (clampTestLast - clampTestCap) * len(clampTestShapes); result.Clamped != want {
		t.Fatalf("clamped %d references, want %d", result.Clamped, want)
	}
	ref := clamped.Refs[clampTestFind(t, 110, 1)]
	if ref.Level != clampTestTarget {
		t.Fatalf("level %d, want %d", ref.Level, clampTestTarget)
	}
	got := clampStatValues(ref, 0)
	for stat := range clampStatCount {
		if stat == clampAttack {
			continue
		}
		want := clampTestCurve[stat][0]
		if clampStatBonus[stat] {
			want *= 1.11
		}
		clampTestNear(t, clampStatNames[stat], got[stat], want)
	}
	// The attack factor turns the monster's own range into the typical
	// level-99 range plus the bonus.
	typical110 := attack[clampTestFind(t, 110, 1)]
	clampTestNear(t, "attack", typical110*float64(ref.LevelClampAttackScale), clampTestCurve[clampAttack][0]*1.11)
	if ref.CriticalRate != 2 {
		t.Fatalf("critical rate %v, want the row's own 2", ref.CriticalRate)
	}
}

/*
================
TestLevelClampKeepsEachMonstersCharacter

The tough and weak monsters stay 1.5x and 0.8x the typical one after
the clamp, whatever level they came from.
================
*/
func TestLevelClampKeepsEachMonstersCharacter(t *testing.T) {
	base, attack := clampTestTemplate()
	clamped, _, err := base.WithLevelClamp(clampTestCap, clampTestAttackOf(attack))
	if err != nil {
		t.Fatal(err)
	}
	for _, level := range []int{101, 115, 130} {
		typical := clampTestFind(t, level, 1)
		for _, shape := range []float64{0.8, 1.5} {
			ratio := float64(clamped.Refs[clampTestFind(t, level, shape)].MaxHP) / float64(clamped.Refs[typical].MaxHP)
			clampTestNear(t, "hp ratio", ratio*1000, shape*1000)
		}
	}
}

/*
================
TestLevelClampBonusStopsAtTwentyPercent

A typical level-130 monster is 31 levels above the target: its bonus is
the 20% cap, not 31%.
================
*/
func TestLevelClampBonusStopsAtTwentyPercent(t *testing.T) {
	base, attack := clampTestTemplate()
	clamped, _, err := base.WithLevelClamp(clampTestCap, clampTestAttackOf(attack))
	if err != nil {
		t.Fatal(err)
	}
	ref := clamped.Refs[clampTestFind(t, 130, 1)]
	clampTestNear(t, "hp", float64(ref.MaxHP), clampTestCurve[clampHP][0]*1.2)
	clampTestNear(t, "hit", ref.HitRate, clampTestCurve[clampHit][0])
}

/*
================
TestLevelClampLeavesEverythingElse

Monsters at or below the cap (the cap's own level included), uniques, sub-bosses, quest and job
monsters, Muhan and event kinds, the rows of a level ladder, structures
and dummies keep their rows, while a clone naming its base is clamped;
the receiver keeps its own map.
================
*/
func TestLevelClampLeavesEverythingElse(t *testing.T) {
	base, attack := clampTestTemplate()
	high := clampTestRef(9000, 120, 1)
	kept := map[uint32]MonsterRef{}
	add := func(id uint32, edit func(*MonsterRef)) {
		ref := high
		ref.RefObjID = id
		ref.Codename = high.Codename + "_" + string(rune('A'+id%26))
		edit(&ref)
		kept[id] = ref
	}
	add(9001, func(r *MonsterRef) { r.MonsterType = 3 })
	add(9002, func(r *MonsterRef) { r.MonsterType = 8 })
	add(9003, func(r *MonsterRef) { r.TypeID4 = 4 })
	add(9004, func(r *MonsterRef) { r.TypeID4 = 2 })
	add(9005, func(r *MonsterRef) { r.Codename = "MOB_MUHAN_SOLDIER_120" })
	add(9006, func(r *MonsterRef) { r.Codename = "MOV_EV_BEAR_B_120" })
	add(9008, func(r *MonsterRef) { r.Structure = true })
	add(9009, func(r *MonsterRef) { r.TrainingDummy = true })
	add(9010, func(r *MonsterRef) { r.VariantOf = "MOB_TEST_A" })
	// A guard ladder: one base named by rows at ten levels, 101..110.
	for step := range levelLadderMinLevels {
		add(uint32(9100+step), func(r *MonsterRef) {
			r.Level = uint8(101 + step)
			r.OriginalCodename = "COS_GUARD_TEST_001"
		})
	}
	for id, ref := range kept {
		base.Refs[id] = ref
	}
	// A clone naming its base is an ordinary monster, not a ladder row.
	clone := clampTestRef(9200, 120, 1)
	clone.Codename, clone.OriginalCodename = "MOB_TEST_CLON", base.Refs[1].Codename
	base.Refs[clone.RefObjID] = clone
	clamped, _, err := base.WithLevelClamp(clampTestCap, clampTestAttackOf(attack))
	if err != nil {
		t.Fatal(err)
	}
	for id, ref := range kept {
		if clamped.Refs[id] != ref {
			t.Fatalf("ref %d (%s) changed: %+v", id, ref.Codename, clamped.Refs[id])
		}
	}
	for _, level := range []int{clampTestFirst, clampTestTarget, clampTestCap} {
		id := clampTestFind(t, level, 1)
		if clamped.Refs[id] != base.Refs[id] {
			t.Fatalf("level-%d monster changed", level)
		}
	}
	if clamped.Refs[clone.RefObjID].Level != clampTestTarget {
		t.Fatalf("the clone stands at level %d, want %d", clamped.Refs[clone.RefObjID].Level, clampTestTarget)
	}
	if id := clampTestFind(t, 120, 1); base.Refs[id].Level != 120 {
		t.Fatal("the receiver's references were clamped")
	}
}

/*
================
TestLevelClampWithoutAttackSourceKeepsTheAttack

The catalogue clamps with no skill table, and a skill table may hold no
attack skill for these monsters: either way every attack factor stays
zero (native) while the rest of the row is clamped, and the boot goes on.
================
*/
func TestLevelClampWithoutAttackSourceKeepsTheAttack(t *testing.T) {
	base, _ := clampTestTemplate()
	noAttack := func(MonsterRef) float64 { return 0 }
	for name, source := range map[string]AttackPowerOf{"no source": nil, "no attack skills": noAttack} {
		clamped, _, err := base.WithLevelClamp(clampTestCap, source)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		ref := clamped.Refs[clampTestFind(t, 120, 1)]
		if ref.Level != clampTestTarget || ref.LevelClampAttackScale != 0 {
			t.Fatalf("%s: level %d attack scale %v, want %d and 0", name, ref.Level, ref.LevelClampAttackScale, clampTestTarget)
		}
	}
}

/*
================
TestLevelClampWithNothingAboveIsANoOp

A cap above every ordinary monster changes nothing and needs no curve,
even where none could be fitted.
================
*/
func TestLevelClampWithNothingAboveIsANoOp(t *testing.T) {
	base := Template{Refs: map[uint32]MonsterRef{1: clampTestRef(1, 50, 1)}}
	clamped, result, err := base.WithLevelClamp(clampTestCap, nil)
	if err != nil || result.Clamped != 0 || clamped.Refs[1] != base.Refs[1] {
		t.Fatalf("clamped %d err %v ref %+v, want an unchanged template", result.Clamped, err, clamped.Refs[1])
	}
}

/*
================
TestLevelClampRefusesACurveWithOneLevel

Monsters above the cap but only one level in the curve's window: the
clamp cannot say what a level is worth and refuses.
================
*/
func TestLevelClampRefusesACurveWithOneLevel(t *testing.T) {
	base := Template{Refs: map[uint32]MonsterRef{1: clampTestRef(1, 120, 1), 2: clampTestRef(2, 120, 1.5)}}
	if _, _, err := base.WithLevelClamp(clampTestCap, nil); err == nil || !strings.Contains(err.Error(), "fewer than") {
		t.Fatalf("err %v, want the curve refusal", err)
	}
}

/*
================
TestLevelClampFactor

No growth leaves only the bonus; growth is taken off per level.
================
*/
func TestLevelClampFactor(t *testing.T) {
	if got := LevelClampFactor(0, 10, true); math.Abs(got-1.1) > 1e-12 {
		t.Fatalf("no growth, 10 levels: %v, want 1.1", got)
	}
	if got := LevelClampFactor(math.Log(1.05), 1, false); math.Abs(got-1/1.05) > 1e-12 {
		t.Fatalf("5%% growth, one level, no bonus: %v, want %v", got, 1/1.05)
	}
}

/*
================
TestLevelClampRefusesACapWithNoLevelBelow

A cap of 1 leaves no level to stand at.
================
*/
func TestLevelClampRefusesACapWithNoLevelBelow(t *testing.T) {
	base, _ := clampTestTemplate()
	if _, _, err := base.WithLevelClamp(1, nil); err == nil {
		t.Fatal("cap 1 was accepted")
	}
}
