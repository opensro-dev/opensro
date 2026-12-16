/*
===========================================================================

monsterunique_level_test.go - unique equipment rolls at the cap's degree

Port-only, not native (owner 2026-11-30, replacing the top-band rule of
2026-10-25/26): SRO_UNIQUE_MAX_LEVEL_LOOT rolls every unique's equipment
tables at the level cap's degree (90 native, 100 at cap 100, 110 with the
cap-110 catalog), whatever the unique's own level, and its ordinary pieces
take the top strength tier. The guaranteed Star leaves every kill, the Moon
a kill in five, and the Sun at the unique's own chance. Off is the native
unique-level table and the native rare rolls.

===========================================================================
*/
package action

import (
	"errors"
	"maps"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestUniqueDropTableLevel

The rule's arithmetic: with the switch on every unique rolls at the level
cap's degree, even when its own level is much lower or higher; the action
tests run without the cap-110 catalog, so caps 100 and 110 fall back to the
native 90. An ordinary monster and every unique with the switch off keep
their own level.
================
*/
func TestUniqueDropTableLevel(t *testing.T) {
	low := monster.Instance{Ref: monster.MonsterRef{Level: 20, MonsterType: 3}}
	mid := monster.Instance{Ref: monster.MonsterRef{Level: 85, MonsterType: 3}}
	high := monster.Instance{Ref: monster.MonsterRef{Level: 94, MonsterType: 3}}
	ordinary := monster.Instance{Ref: monster.MonsterRef{Level: 85, MonsterType: 0}}
	on := progression.UniqueRules{MaxLevelLoot: true}
	for _, tc := range []struct {
		name     string
		rules    progression.UniqueRules
		mob      monster.Instance
		levelCap int64
		want     uint8
	}{
		{"low unique at the native cap", on, low, 0, 90},
		{"mid unique at the native cap", on, mid, 0, 90},
		{"unique above the cap rolls at the cap", on, high, 0, 90},
		{"cap 100 without the cap-110 catalog", on, low, progression.Degree10LevelCap, 90},
		{"cap 110 without the cap-110 catalog", on, low, progression.ExpansionLevelCap, 90},
		{"ordinary monster keeps its own level", on, ordinary, 0, 85},
		{"switch off keeps the unique's own level", progression.UniqueRules{}, high, 0, 94},
	} {
		rt := Runtime{UniqueRules: tc.rules, LevelCap: tc.levelCap}
		if got := rt.uniqueDropTableLevel(tc.mob); got != tc.want {
			t.Fatalf("%s = %d, want %d", tc.name, got, tc.want)
		}
	}
}

/*
================
TestUniqueDropTableLevelClampsWhileAboveDegree9DropsAreOff

SRO_ABOVE_DEGREE9_DROPS_OFF keeps its own rule at every cap: with the clamp
off the unique rolls at the cap level the catalogue publishes (the stub's
input, as a real 90/100/110 row would answer), and with it on the level falls
to the native 90, the highest degree that may drop. The stub records the cap
it was asked about, so a wrong LevelCap fails even when the clamp value looks
right. Removing the clamp leaves the cap level in place and fails here.
================
*/
func TestUniqueDropTableLevelClampsWhileAboveDegree9DropsAreOff(t *testing.T) {
	t.Setenv(progression.EnvAboveDegree9DropsOff, "on")
	clampOn := progression.AboveDegree9DropsFromEnv()
	low := monster.Instance{Ref: monster.MonsterRef{Level: 20, MonsterType: 3}}
	for _, tc := range []struct {
		name     string
		levelCap int64
		want     uint8
	}{
		{"cap 90", progression.LevelCap, 90},
		{"cap 100", progression.Degree10LevelCap, 100},
		{"cap 110", progression.ExpansionLevelCap, 110},
	} {
		// The stub stands in for the installed catalogue: its input is the
		// cap, its 90 answer is the native row, and it records every call.
		var seen []uint8
		rt := Runtime{
			UniqueRules: progression.UniqueRules{MaxLevelLoot: true},
			LevelCap:    tc.levelCap,
			UniqueCapDropLevel: func(levelCap uint8) uint8 {
				seen = append(seen, levelCap)
				if levelCap <= 90 {
					return 90
				}
				return levelCap
			},
		}
		rt.AboveDegree9Drops = progression.AboveDegree9Drops{}
		if got := rt.uniqueDropTableLevel(low); got != tc.want {
			t.Fatalf("%s clamp off = %d, want the cap level %d", tc.name, got, tc.want)
		}
		if len(seen) != 1 || seen[0] != uint8(tc.levelCap) {
			t.Fatalf("%s clamp off: stub saw %v, want exactly [%d]", tc.name, seen, tc.levelCap)
		}

		seen = nil
		rt.AboveDegree9Drops = clampOn
		if got := rt.uniqueDropTableLevel(low); got != 90 {
			t.Fatalf("%s clamp on = %d, want the native 90", tc.name, got)
		}
		if len(seen) != 1 || seen[0] != uint8(tc.levelCap) {
			t.Fatalf("%s clamp on: stub saw %v, want exactly [%d]", tc.name, seen, tc.levelCap)
		}
	}
}

/*
================
TestUniquePrepassRollsCapLevelEquipment

A level-20 unique's prepass leaves degree-9 equipment with the switch on
and its native degree-3 equipment with it off. The item is still the
special constructor's: +1..5, magic options, non-repairable.
================
*/
func TestUniquePrepassRollsCapLevelEquipment(t *testing.T) {
	for _, tc := range []struct {
		name  string
		rules progression.UniqueRules
		want  string
	}{
		{"cap level", progression.UniqueRules{MaxLevelLoot: true}, "_09_"},
		{"native", progression.UniqueRules{}, "_03_"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
			installLootReferences(t, rt)
			target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
			target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
			rt.UniqueRules = tc.rules
			rt.DropRoll = constantDropRoll(0)
			drops := rt.prepareUniqueDrops(uniqueDropContext{mob: target, owner: c.Name, now: rt.Now()})
			equipment := 0
			for _, drop := range drops {
				if drop.TypeFlags&0x7c != 0x2c {
					continue
				}
				equipment++
				if !strings.Contains(drop.Codename, tc.want) {
					t.Fatalf("prepass equipment %s, want a %s item", drop.Codename, tc.want)
				}
				if drop.Plus < 1 || drop.Plus > 5 || len(drop.MagicOptions) == 0 {
					t.Fatalf("special constructor properties lost: %+v", drop)
				}
			}
			if equipment == 0 {
				t.Fatal("unique prepass dropped no equipment")
			}
		})
	}
}

/*
================
TestUniqueSealRewardsAreGuaranteed

The Star leaves every kill and the Moon only a draw of five: five admits it
(5 % 5 == 0) while one does not, so a Moon rate drifted to one-in-ten fails
here. The Sun is Tiger Girl's own chance (100 of 10000): a constant draw
lands on 0 (a Sun) and on 2769 or 3845 (no Sun), so the Sun is neither
guaranteed nor skipped.
================
*/
func TestUniqueSealRewardsAreGuaranteed(t *testing.T) {
	for _, tc := range []struct {
		name string
		roll uint32
		want map[string]int
	}{
		{"star moon and sun", 0, map[string]int{"_09_A_RARE": 1, "_09_B_RARE": 1, "_09_C_RARE": 1}},
		{"star and moon on a five", 5, map[string]int{"_09_A_RARE": 1, "_09_B_RARE": 1, "_09_C_RARE": 0}},
		{"star only on a one", 1, map[string]int{"_09_A_RARE": 1, "_09_B_RARE": 0, "_09_C_RARE": 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
			installLootReferences(t, rt)
			target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
			target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
			rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
			rt.DropRoll = constantDropRoll(tc.roll)
			drops := rt.prepareUniqueSeals(uniqueDropContext{mob: target, at: uniqueDropSpawn(target), owner: c.Name, now: rt.Now()})
			got := sealSuffixCounts(drops, "_09_A_RARE", "_09_B_RARE", "_09_C_RARE")
			for suffix, want := range tc.want {
				if got[suffix] != want {
					t.Fatalf("%s drops %d, want %d (all seals %v)", suffix, got[suffix], want, got)
				}
			}
		})
	}
}

/*
================
TestUniqueSealsBypassTheDropCap

The guaranteed seals are appended after admission and the per-kill drop
cap, so a cap of one still leaves the Star, the Moon and the Sun.
================
*/
func TestUniqueSealsBypassTheDropCap(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
	rt.DropCap = 1
	rt.DropRoll = constantDropRoll(0)
	drops, _ := rt.planMonsterKillLoot(c, target, monster.Pose{
		RegionID: target.Spawn.RegionID, X: target.Spawn.X, Y: target.Spawn.Y, Z: target.Spawn.Z,
	}, rt.Now().UnixMilli())
	got := sealSuffixCounts(drops, "_09_A_RARE", "_09_B_RARE", "_09_C_RARE")
	for suffix, want := range map[string]int{"_09_A_RARE": 1, "_09_B_RARE": 1, "_09_C_RARE": 1} {
		if got[suffix] != want {
			t.Fatalf("%s drops %d, want %d (all seals %v)", suffix, got[suffix], want, got)
		}
	}
}

/*
================
TestUniqueSunChancesAreExactlyTheTable

The whole table, not a sample: every base codename and its per-10000 chance,
with no other entry. A changed number or an added unique fails here.
================
*/
func TestUniqueSunChancesAreExactlyTheTable(t *testing.T) {
	want := map[string]uint32{
		"MOB_CH_TIGERWOMAN": 100,  // Tiger Girl
		"MOB_EU_KERBEROS":   100,  // Cerberus
		"MOB_AM_IVY":        500,  // Captain Ivy
		"MOB_OA_URUCHI":     500,  // Uruchi
		"MOB_KK_ISYUTARU":   800,  // Isyutaru
		"MOB_TK_BONELORD":   1000, // Lord Yarkan
		"MOB_RM_TAHOMET":    1500, // Demon Shaitan
		"MOB_TQ_WHITESNAKE": 5000, // BeakYung the White Viper
		"MOB_TQ_BLACKSNAKE": 2500, // SoSo the Black Viper
	}
	if got := UniqueSunChances(); !maps.Equal(got, want) {
		t.Fatalf("Sun chances = %v, want exactly %v", got, want)
	}
}

/*
================
TestUniqueSunChanceFollowsTheTable

Each unique's own Sun chance, drawn just under the threshold (a Sun) and at
it (no Sun): Tiger Girl 100, Demon Shaitan 1500 and the White Viper 5000 of
10000. The two draws are the combined-million roll; a zero second draw keeps
the first as the residue.
================
*/
func TestUniqueSunChanceFollowsTheTable(t *testing.T) {
	for _, tc := range []struct {
		name     string
		codename string
		chance   uint32
	}{
		{"Tiger Girl", "MOB_CH_TIGERWOMAN", 100},
		{"Demon Shaitan", "MOB_RM_TAHOMET", 1500},
		{"White Viper", "MOB_TQ_WHITESNAKE", 5000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := Runtime{DropRoll: dropRollSequence(tc.chance-1, 0)}
			if sun, ok := rt.rollUniqueSun(tc.codename, 0); !ok || !sun {
				t.Fatalf("roll %d of 10000: sun = %v/%v, want a Sun", tc.chance-1, sun, ok)
			}
			rt.DropRoll = dropRollSequence(tc.chance, 0)
			if sun, ok := rt.rollUniqueSun(tc.codename, 0); !ok || sun {
				t.Fatalf("roll %d of 10000: sun = %v/%v, want no Sun", tc.chance, sun, ok)
			}
		})
	}
}

/*
================
TestUniquesOutsideTheSunTableLeaveNoSun

A tomb _L3 row, the Roc and the Snake General get the Star and Moon but
never a Sun, and consume no Sun draw: the kill's draws are exactly the ones
the Star and Moon take, measured through the same pick path.
================
*/
func TestUniquesOutsideTheSunTableLeaveNoSun(t *testing.T) {
	for _, codename := range []string{"MOB_TQ_BLACKSNAKE_L3", "MOB_RM_ROC", "MOB_TQ_SNAKEGENERAL"} {
		t.Run(codename, func(t *testing.T) {
			rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
			installLootReferences(t, rt)
			target.Ref.Codename, target.Ref.MonsterType = codename, 3
			target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
			rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
			ctx := uniqueDropContext{mob: target, at: uniqueDropSpawn(target), owner: c.Name, now: rt.Now()}
			level := rt.uniqueDropTableLevel(target)

			// The draws Star and Moon take between them, through the same
			// pick path and stream the kill uses.
			star := &countingDropRoll{value: 0}
			rt.DropRoll = star.roll
			if _, ok := rt.prepareGuaranteedSeal(level, enterworld.SealStar, 0, ctx); !ok {
				t.Fatal("no guaranteed Star")
			}
			moon := &countingDropRoll{value: 0}
			rt.DropRoll = moon.roll
			if _, ok := rt.prepareGuaranteedSeal(level, enterworld.SealMoon, 0, ctx); !ok {
				t.Fatal("no guaranteed Moon")
			}
			wantDraws := star.calls + 1 + moon.calls

			all := &countingDropRoll{value: 0}
			rt.DropRoll = all.roll
			drops := rt.prepareUniqueSeals(ctx)
			if all.calls != wantDraws {
				t.Fatalf("%s consumed %d draws, want %d (Star and Moon only, no Sun draw)", codename, all.calls, wantDraws)
			}
			got := sealSuffixCounts(drops, "_09_A_RARE", "_09_B_RARE", "_09_C_RARE")
			want := map[string]int{"_09_A_RARE": 1, "_09_B_RARE": 1, "_09_C_RARE": 0}
			for suffix, count := range want {
				if got[suffix] != count {
					t.Fatalf("%s drops %d, want %d (all seals %v)", suffix, got[suffix], count, got)
				}
			}
		})
	}
}

/*
================
TestUniqueSealDrawFailureKeepsEarlierRewards

A failed Moon draw leaves the Star the kill already prepared, and a failed
Sun draw leaves the Star and the Moon. The failing call is placed on the
Moon's own roll and on the Sun's first combined-million roll, from the draw
counts the Star and Moon picks take on the same stream.
================
*/
func TestUniqueSealDrawFailureKeepsEarlierRewards(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
	ctx := uniqueDropContext{mob: target, at: uniqueDropSpawn(target), owner: c.Name, now: rt.Now()}
	level := rt.uniqueDropTableLevel(target)

	star := &countingDropRoll{value: 0}
	rt.DropRoll = star.roll
	if _, ok := rt.prepareGuaranteedSeal(level, enterworld.SealStar, 0, ctx); !ok {
		t.Fatal("no guaranteed Star")
	}
	moon := &countingDropRoll{value: 0}
	rt.DropRoll = moon.roll
	if _, ok := rt.prepareGuaranteedSeal(level, enterworld.SealMoon, 0, ctx); !ok {
		t.Fatal("no guaranteed Moon")
	}
	// star.calls build the Star, then the Moon's draw, then its pick.
	moonDraw := star.calls + 1
	sunDraw := moonDraw + moon.calls + 1

	for _, tc := range []struct {
		name   string
		failAt int
		want   map[string]int
	}{
		{"moon draw fails", moonDraw, map[string]int{"_09_A_RARE": 1, "_09_B_RARE": 0, "_09_C_RARE": 0}},
		{"sun draw fails", sunDraw, map[string]int{"_09_A_RARE": 1, "_09_B_RARE": 1, "_09_C_RARE": 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt.DropRoll = (&countingDropRoll{value: 0, failAt: tc.failAt}).roll
			drops := rt.prepareUniqueSeals(ctx)
			got := sealSuffixCounts(drops, "_09_A_RARE", "_09_B_RARE", "_09_C_RARE")
			for suffix, count := range tc.want {
				if got[suffix] != count {
					t.Fatalf("%s drops %d, want %d (all seals %v)", suffix, got[suffix], count, got)
				}
			}
		})
	}
}

/*
================
TestUniqueSealRewardsLowUniqueRollsAtTheCapDegree

A level-20 unique now leaves degree-9 seals with the max-level rule on, not
the degree-3 seals of its own table; with the rule off it keeps its own
degree.
================
*/
func TestUniqueSealRewardsLowUniqueRollsAtTheCapDegree(t *testing.T) {
	for _, tc := range []struct {
		name  string
		rules progression.UniqueRules
		want  map[string]int
	}{
		{"cap degree", progression.UniqueRules{MaxLevelLoot: true, SealDrops: true},
			map[string]int{"_09_A_RARE": 1, "_09_B_RARE": 1, "_09_C_RARE": 1, "_03_A_RARE": 0, "_03_B_RARE": 0}},
		{"own degree", progression.UniqueRules{SealDrops: true},
			map[string]int{"_03_A_RARE": 1, "_03_B_RARE": 1, "_03_C_RARE": 1, "_09_A_RARE": 0, "_09_B_RARE": 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
			installLootReferences(t, rt)
			target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
			target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
			rt.UniqueRules = tc.rules
			rt.DropRoll = constantDropRoll(0)
			drops := rt.prepareUniqueSeals(uniqueDropContext{mob: target, at: uniqueDropSpawn(target), owner: c.Name, now: rt.Now()})
			got := sealSuffixCounts(drops, "_03_A_RARE", "_03_B_RARE", "_03_C_RARE", "_09_A_RARE", "_09_B_RARE", "_09_C_RARE")
			for suffix, count := range tc.want {
				if got[suffix] != count {
					t.Fatalf("%s drops %d, want %d (all seals %v)", suffix, got[suffix], count, got)
				}
			}
		})
	}
}

/*
================
TestUniqueSealSwitchOffIsNative

With the seal switch off the kill keeps the native rare roll only: a draw
that never rolls rare leaves no sealed equipment even with the max-level
table in force.
================
*/
func TestUniqueSealSwitchOffIsNative(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true}
	rt.DropRoll = constantDropRoll(7)
	drops, _ := rt.planMonsterKillLoot(c, target, monster.Pose{
		RegionID: target.Spawn.RegionID, X: target.Spawn.X, Y: target.Spawn.Y, Z: target.Spawn.Z,
	}, rt.Now().UnixMilli())
	for _, drop := range drops {
		if strings.HasSuffix(drop.Codename, "_RARE") {
			t.Fatalf("seal switch off left %s", drop.Codename)
		}
	}
}

/*
================
TestUniqueOrdinaryEquipmentTakesTheTopStrengthTier

A low unique's ordinary (non-seal) pick under SRO_UNIQUE_MAX_LEVEL_LOOT
comes from the cap level's highest class: degree 9's C tier at the native
cap, whose required level and stats are the top of the three.
================
*/
func TestUniqueOrdinaryEquipmentTakesTheTopStrengthTier(t *testing.T) {
	rt, _, _, target := newCombatTestRuntimeAtLevel(t, 1, 20)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true}
	rt.DropRoll = constantDropRoll(7)
	item, ok := rt.prepareEquipmentDropKind(target, simulation.Spawn{}, target.Ref.Codename, rt.Now(), false)
	if !ok {
		t.Fatal("ordinary unique equipment pick failed")
	}
	if !strings.Contains(item.Codename, "_09_") || !strings.HasSuffix(item.Codename, "_C") {
		t.Fatalf("ordinary unique pick %s, want the degree-9 C tier", item.Codename)
	}
}

/*
================
uniqueDropSpawn

The simulation spawn a uniqueDropContext carries: the fixture monster's own
spawn point, as the kill planner builds it.
================
*/
func uniqueDropSpawn(instance monster.Instance) simulation.Spawn {
	return simulation.Spawn{
		RegionID: instance.Spawn.RegionID,
		X:        instance.Spawn.X,
		Y:        instance.Spawn.Y,
		Z:        instance.Spawn.Z,
	}
}

/*
================
countingDropRoll

A DropRoll that yields value on every call, counts the calls, and fails on
one 1-based call index (failAt 0 never fails).
================
*/
type countingDropRoll struct {
	value  uint32
	failAt int
	calls  int
}

/*
================
countingDropRoll.roll
================
*/
func (r *countingDropRoll) roll() (uint32, error) {
	r.calls++
	if r.calls == r.failAt {
		return 0, errors.New("entropy unavailable")
	}
	return r.value, nil
}

/*
================
sealSuffixCounts

How many drops end with each of the given seal suffixes.
================
*/
func sealSuffixCounts(drops []grounditem.Item, suffixes ...string) map[string]int {
	counts := make(map[string]int, len(suffixes))
	for _, drop := range drops {
		for _, suffix := range suffixes {
			if strings.HasSuffix(drop.Codename, suffix) {
				counts[suffix]++
			}
		}
	}
	return counts
}
