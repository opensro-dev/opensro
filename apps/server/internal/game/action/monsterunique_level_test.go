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
TestUniqueSunRewardChances

The Sun reward is the unique's own chance and nothing else: one Seal of
Sun of the top degree on a draw that lands, none on a draw that misses,
and no Star or Moon beside it on either. Tiger Girl's line is 100 of
10000: a constant draw lands on 0 (a Sun) and on 2769 (no Sun). The
exact thresholds of every line are pinned in
TestUniqueSunChanceFollowsTheTable and TestUniqueSunChanceTable.
================
*/
func TestUniqueSunRewardChances(t *testing.T) {
	for _, tc := range []struct {
		name string
		code string
		roll uint32
		want int
	}{
		{"tiger girl lands on a zero", "MOB_CH_TIGERWOMAN", 0, 1},
		{"tiger girl misses on a one", "MOB_CH_TIGERWOMAN", 1, 0},
		{"isyutaru lands on a zero", "MOB_KK_ISYUTARU", 0, 1},
		{"demon shaitan lands on a zero", "MOB_RM_TAHOMET", 0, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 85)
			installLootReferences(t, rt)
			target.Ref.Codename, target.Ref.MonsterType = tc.code, 3
			target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
			rt.UniqueRules = progression.UniqueRules{SealDrops: true}
			rt.DropRoll = constantDropRoll(tc.roll)
			drops := rt.prepareUniqueSeals(uniqueDropContext{mob: target, at: uniqueDropSpawn(target), owner: c.Name, now: rt.Now()})
			var items []grounditem.Item
			for _, drop := range drops {
				items = append(items, drop.item)
			}
			got := sealSuffixCounts(items, "_09_A_RARE", "_09_B_RARE", "_09_C_RARE")
			for suffix, want := range map[string]int{"_09_A_RARE": 0, "_09_B_RARE": 0, "_09_C_RARE": tc.want} {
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

The rolled Sun is appended after admission and the per-kill drop cap,
so a cap of one still leaves it.
================
*/
func TestUniqueSealsBypassTheDropCap(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{SealDrops: true}
	rt.DropCap = 1
	rt.DropRoll = constantDropRoll(0)
	drops := rt.planMonsterKillLoot(c, target, monster.Pose{
		RegionID: target.Spawn.RegionID, X: target.Spawn.X, Y: target.Spawn.Y, Z: target.Spawn.Z,
	}, rt.Now().UnixMilli())
	got := sealSuffixCounts(drops, "_09_A_RARE", "_09_B_RARE", "_09_C_RARE")
	for suffix, want := range map[string]int{"_09_A_RARE": 0, "_09_B_RARE": 0, "_09_C_RARE": 1} {
		if got[suffix] != want {
			t.Fatalf("%s drops %d, want %d (all seals %v)", suffix, got[suffix], want, got)
		}
	}
}

/*
================
TestUniqueSunChancesAreExactlyTheTable

The whole named table, not a sample: every owner-named codename and its
per-10000 chance, with no other entry. A changed number or an added
unique fails here. Unnamed uniques are not in it: they roll the level
ladder (TestUniqueSunChanceTable).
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
	}
	if got := UniqueSunChances(); !maps.Equal(got, want) {
		t.Fatalf("Sun chances = %v, want exactly %v", got, want)
	}
}

/*
================
TestUniqueSunChanceFollowsTheTable

Each unique's own Sun chance, drawn just under the threshold (a Sun) and at
it (no Sun): Tiger Girl 100, Demon Shaitan 1500, and the White Viper -
unnamed, so the ladder answers at its level 85 - 1000 of 10000. The two
draws are the combined-million roll; a zero second draw keeps the first as
the residue.
================
*/
func TestUniqueSunChanceFollowsTheTable(t *testing.T) {
	for _, tc := range []struct {
		name     string
		codename string
		level    uint8
		chance   uint32
	}{
		{"Tiger Girl", "MOB_CH_TIGERWOMAN", 20, 100},
		{"Demon Shaitan", "MOB_RM_TAHOMET", 90, 1500},
		{"White Viper on the ladder", "MOB_TQ_WHITESNAKE", 85, 1000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ref := monster.MonsterRef{Codename: tc.codename, Level: tc.level}
			rt := Runtime{DropRoll: dropRollSequence(tc.chance-1, 0)}
			if sun, ok := rt.rollUniqueSun(ref); !ok || !sun {
				t.Fatalf("roll %d of 10000: sun = %v/%v, want a Sun", tc.chance-1, sun, ok)
			}
			rt.DropRoll = dropRollSequence(tc.chance, 0)
			if sun, ok := rt.rollUniqueSun(ref); !ok || sun {
				t.Fatalf("roll %d of 10000: sun = %v/%v, want no Sun", tc.chance, sun, ok)
			}
		})
	}
}

/*
================
TestUniqueSunChanceTable

Every decided chance, named and ladder alike: the seven owner lines at
their uniques' own levels, a build-locked copy on its base's line, and
the ladder's edges - the level just under a rung keeps the lower
chance, the rung itself takes the higher. A drifted number, threshold
or line fails here without a kill plan behind it.
================
*/
func TestUniqueSunChanceTable(t *testing.T) {
	for _, tc := range []struct {
		name     string
		codename string
		variant  string
		level    uint8
		want     uint32
	}{
		{"Tiger Girl", "MOB_CH_TIGERWOMAN", "", 20, 100},
		{"Cerberus", "MOB_EU_KERBEROS", "", 24, 100},
		{"Captain Ivy", "MOB_AM_IVY", "", 30, 500},
		{"Uruchi", "MOB_OA_URUCHI", "", 40, 500},
		{"Isyutaru", "MOB_KK_ISYUTARU", "", 60, 800},
		{"Lord Yarkan", "MOB_TK_BONELORD", "", 80, 1000},
		{"Demon Shaitan", "MOB_RM_TAHOMET", "", 90, 1500},
		{"Tiger Girl STR copy", "MOB_CH_TIGERWOMAN_STR", "MOB_CH_TIGERWOMAN", 60, 100},
		{"unnamed at level 1", "MOB_TQ_SNAKEGENERAL", "", 1, 100},
		{"unnamed just under 30", "MOB_TQ_SNAKEGENERAL", "", 29, 100},
		{"unnamed at 30", "MOB_TQ_SNAKEGENERAL", "", 30, 500},
		{"unnamed just under 50", "MOB_TQ_SNAKEGENERAL", "", 49, 500},
		{"unnamed at 50", "MOB_TQ_SNAKEGENERAL", "", 50, 800},
		{"unnamed just under 70", "MOB_TQ_SNAKEGENERAL", "", 69, 800},
		{"unnamed at 70", "MOB_TQ_SNAKEGENERAL", "", 70, 1000},
		{"unnamed just under 90", "MOB_TQ_SNAKEGENERAL", "", 89, 1000},
		{"unnamed at 90", "MOB_TQ_SNAKEGENERAL", "", 90, 1500},
		{"unnamed at 110", "MOB_TQ_SNAKEGENERAL", "", 110, 1500},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ref := monster.MonsterRef{Codename: tc.codename, VariantOf: tc.variant, Level: tc.level}
			if got := uniqueSunChance(ref); got != tc.want {
				t.Fatalf("%s (level %d) Sun chance %d, want %d", tc.codename, tc.level, got, tc.want)
			}
		})
	}
}

/*
================
TestRocSunRewardIsPartyThenPublic

The Roc leaves two degree-9 Suns at 100%: the first stamped with the
killer's JID (the killer and, through the party pickup rule, the party
may take it), the second unowned and free for all from the first second.
================
*/
func TestRocSunRewardIsPartyThenPublic(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 90)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_RM_ROC", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{SealDrops: true}
	rt.DropCap = 1
	rt.DropRoll = constantDropRoll(0)
	var suns []uint32
	for _, drop := range rt.planMonsterKillLoot(c, target, monster.Pose{
		RegionID: target.Spawn.RegionID, X: target.Spawn.X, Y: target.Spawn.Y, Z: target.Spawn.Z,
	}, rt.Now().UnixMilli()) {
		if strings.HasSuffix(drop.Codename, "_09_C_RARE") {
			suns = append(suns, drop.OwnerJID)
		}
	}
	if len(suns) != 2 {
		t.Fatalf("roc kill left %d suns, want exactly 2", len(suns))
	}
	if want := enterworld.ObjectIDForCharacter(c); suns[0] != want {
		t.Fatalf("first roc sun owner = %d, want the killer %d", suns[0], want)
	}
	if suns[1] != 0 {
		t.Fatalf("second roc sun owner = %d, want 0 (free for all)", suns[1])
	}
}

/*
================
TestUniqueSunDrawFailureLeavesNoSeal

The Sun is the kill's only seal, so a failed chance draw leaves
nothing: there is no earlier reward to keep. The failure is placed on
the draw's first combined-million roll.
================
*/
func TestUniqueSunDrawFailureLeavesNoSeal(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{SealDrops: true}
	rt.DropRoll = (&countingDropRoll{value: 0, failAt: 1}).roll
	drops := rt.prepareUniqueSeals(uniqueDropContext{mob: target, at: uniqueDropSpawn(target), owner: c.Name, now: rt.Now()})
	if len(drops) != 0 {
		t.Fatalf("failed Sun draw left %d seals, want none", len(drops))
	}
}

/*
================
TestUniqueSunRewardIgnoresTheUniqueLevel

The Sun is always the top degree, never the unique's own: a level-20
Tiger Girl kill that lands (her 1% line admits roll 0) leaves one
degree-9 Sun and no degree-3 seal of any tier, with the max-level rule
off. The ordinary tables still follow their own rule; only the Sun is
pinned to the cap degree.
================
*/
func TestUniqueSunRewardIgnoresTheUniqueLevel(t *testing.T) {
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{SealDrops: true}
	rt.DropRoll = constantDropRoll(0)
	drops := rt.planMonsterKillLoot(c, target, monster.Pose{
		RegionID: target.Spawn.RegionID, X: target.Spawn.X, Y: target.Spawn.Y, Z: target.Spawn.Z,
	}, rt.Now().UnixMilli())
	got := sealSuffixCounts(drops, "_03_A_RARE", "_03_B_RARE", "_03_C_RARE", "_09_A_RARE", "_09_B_RARE", "_09_C_RARE")
	for suffix, count := range map[string]int{"_03_A_RARE": 0, "_03_B_RARE": 0, "_03_C_RARE": 0, "_09_A_RARE": 0, "_09_B_RARE": 0, "_09_C_RARE": 1} {
		if got[suffix] != count {
			t.Fatalf("%s drops %d, want %d (all seals %v)", suffix, got[suffix], count, got)
		}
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
	for _, drop := range rt.planMonsterKillLoot(c, target, monster.Pose{
		RegionID: target.Spawn.RegionID, X: target.Spawn.X, Y: target.Spawn.Y, Z: target.Spawn.Z,
	}, rt.Now().UnixMilli()) {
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
