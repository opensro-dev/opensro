/*
===========================================================================

strint_uniques_loot_test.go - the unique reward switches reach the copies

Pins that a build-locked copy inherits every SRO_UNIQUE_* reward rule: the
cap-level equipment table and the seal guarantee read the reference's grade,
level and country, and the guaranteed Sun chance resolves the copy's
codename through its base, so a copy pays exactly what its base pays.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
sealCounts
================
*/
func sealCounts(drops []grounditem.Item) map[string]int {
	counts := map[string]int{}
	for _, drop := range drops {
		for _, suffix := range []string{"_09_A_RARE", "_09_B_RARE", "_09_C_RARE"} {
			if len(drop.Codename) >= len(suffix) && drop.Codename[len(drop.Codename)-len(suffix):] == suffix {
				counts[suffix]++
			}
		}
	}
	return counts
}

/*
================
TestUniqueSealRewardsApplyToACopy

The same kill, once as the shipped unique and once as its STR copy, under
SRO_UNIQUE_MAX_LEVEL_LOOT and SRO_UNIQUE_SEAL_DROPS: both leave the
guaranteed degree-9 Seal of Star, Moon and Sun (every draw at roll 0). The
copy's Sun chance resolves through its base codename, so the two kills pay
the same guarantee.
================
*/
func TestUniqueSealRewardsApplyToACopy(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 85)
	installLootReferences(t, rt)
	rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
	rt.DropCap = 1
	rt.DropRoll = constantDropRoll(0)

	plan := func(instance monster.Instance) map[string]int {
		drops, _ := rt.planMonsterKillLoot(c, instance, monster.Pose{
			RegionID: instance.Spawn.RegionID, X: instance.Spawn.X, Y: instance.Spawn.Y, Z: instance.Spawn.Z,
		}, rt.Now().UnixMilli())
		return sealCounts(drops)
	}

	base := target
	base.Ref.Codename, base.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	base.Nest.HasRarityOverride, base.Nest.RarityOverride = true, 3

	copy := target
	copy.Ref.Codename, copy.Ref.MonsterType = "MOB_CH_TIGERWOMAN_STR", 3
	copy.Ref.VariantOf, copy.Ref.UniqueBuild = "MOB_CH_TIGERWOMAN", monster.UniqueBuildSTR
	copy.Nest.HasRarityOverride, copy.Nest.RarityOverride = true, 3

	baseCounts, copyCounts := plan(base), plan(copy)
	if copyCounts["_09_A_RARE"] != 1 || copyCounts["_09_B_RARE"] != 1 || copyCounts["_09_C_RARE"] != 1 {
		t.Fatalf("copy seals = %v, want one Star, one Moon and one Sun", copyCounts)
	}
	for suffix, want := range baseCounts {
		if copyCounts[suffix] != want {
			t.Fatalf("copy %s seals = %d, base = %d", suffix, copyCounts[suffix], want)
		}
	}
}

/*
================
TestUniqueSunChanceReachesACopy

The guaranteed Sun chance is keyed by the shipped species, so an STR and an
INT copy resolve to their base's chance, an unrelated unique and a tomb _L3
row to none. A copy whose base is absent from the table has no Sun.
================
*/
func TestUniqueSunChanceReachesACopy(t *testing.T) {
	for _, tc := range []struct {
		codename string
		want     uint32
	}{
		{"MOB_CH_TIGERWOMAN", 100},
		{"MOB_CH_TIGERWOMAN_STR", 100},
		{"MOB_CH_TIGERWOMAN_INT", 100},
		{"MOB_RM_TAHOMET_INT", 1500},
		{"MOB_RM_ROC", 0},
		{"MOB_TQ_BLACKSNAKE_L3", 0},
	} {
		got, ok := uniqueSunChance(tc.codename)
		if got != tc.want {
			t.Fatalf("%s Sun chance %d/%v, want %d", tc.codename, got, ok, tc.want)
		}
	}
}

/*
================
TestAHighLevelCopyDrawsItsBasesSun

SRO_UNIQUE_HIGH_LEVEL_SUN covers a boss the table leaves out, and so its
STR and INT copy: the same 5% on, nothing off. A copy of a boss the table
names keeps that boss's own chance.
================
*/
func TestAHighLevelCopyDrawsItsBasesSun(t *testing.T) {
	on := progression.UniqueRules{SealDrops: true, HighLevelSun: true}
	off := progression.UniqueRules{SealDrops: true}
	for _, tc := range []struct {
		name  string
		base  string
		rules progression.UniqueRules
		roll  uint32
		want  bool
	}{
		{"last winning roll", "MOB_TQ_NORTHGUARDIAN", on, uniqueHighLevelSunChance - 1, true},
		{"first losing roll", "MOB_TQ_NORTHGUARDIAN", on, uniqueHighLevelSunChance, false},
		{"last winning roll", "MOB_SD_SETH", on, uniqueHighLevelSunChance - 1, true},
		{"first losing roll", "MOB_SD_SETH", on, uniqueHighLevelSunChance, false},
		{"switch off", "MOB_SD_SETH", off, 0, false},
		{"the table's last winning roll", "MOB_TQ_WHITESNAKE", on, 4999, true},
		{"the table's first losing roll", "MOB_TQ_WHITESNAKE", on, 5000, false},
	} {
		for _, suffix := range []string{"", "_STR", "_INT"} {
			rt := Runtime{UniqueRules: tc.rules, DropRoll: dropRollSequence(tc.roll, 0)}
			if sun, ok := rt.rollUniqueSun(tc.base+suffix, 98); !ok || sun != tc.want {
				t.Errorf("%s%s, %s: sun = %v/%v, want %v", tc.base, suffix, tc.name, sun, ok, tc.want)
			}
		}
	}
}

/*
================
TestUniqueSunTableIsACopy

UniqueSunChances hands the catalogue a copy: a caller cannot change what
the server rolls.
================
*/
func TestUniqueSunTableIsACopy(t *testing.T) {
	chances := UniqueSunChances()
	chances["MOB_CH_TIGERWOMAN"] = 10000
	if got, _ := uniqueSunChance("MOB_CH_TIGERWOMAN"); got != 100 {
		t.Fatalf("published table edit reached the rule: chance %d, want 100", got)
	}
}
