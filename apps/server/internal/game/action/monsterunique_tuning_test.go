/*
===========================================================================

monsterunique_tuning_test.go - the owner's 2026-12-06 unique tunings

Port-only, not native: SRO_UNIQUE_LOOT_DEGREE names the degree unique loot
rolls at in place of the cap's, and SRO_UNIQUE_SEAL_CHANCES gives every
unique the same Moon and Sun percents. Empty keeps the cap's degree, the
Moon one kill in five and the per-unique Sun table.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

// nativeCapForTest is the native level cap the shard keeps (SRO_LEVEL_CAP 90).
const nativeCapForTest int64 = 90

/*
================
TestUniqueLootDegreeStandsInForTheCap

At cap 90 with degree 10 named, the catalogue is asked about level 100, the
top of degree 10, not the cap. Ignoring the degree asks about 90 and fails.
================
*/
func TestUniqueLootDegreeStandsInForTheCap(t *testing.T) {
	unique := monster.Instance{Ref: monster.MonsterRef{Level: 20, MonsterType: 3}}
	var seen []uint8
	rt := Runtime{
		UniqueRules: progression.UniqueRules{MaxLevelLoot: true, LootDegree: 10},
		LevelCap:    nativeCapForTest,
		UniqueCapDropLevel: func(levelCap uint8) uint8 {
			seen = append(seen, levelCap)
			return levelCap
		},
	}
	if got := rt.uniqueDropTableLevel(unique); got != 100 {
		t.Fatalf("degree 10 at cap 90 rolls at %d, want 100", got)
	}
	if len(seen) != 1 || seen[0] != 100 {
		t.Fatalf("catalogue asked about %v, want exactly [100]", seen)
	}
}

/*
================
TestUniqueSealChancesReplaceMoonAndSun

moon=10,sun=5: the Moon wins below 1000 of 10000 and the Sun below 500, for
a unique the Sun table does not name at all. The shipped one-in-five Moon
draw would win on roll 0 and lose on 999.
================
*/
func TestUniqueSealChancesReplaceMoonAndSun(t *testing.T) {
	tuned := progression.UniqueRules{SealDrops: true,
		SealChances: progression.UniqueSealChances{Named: true, Moon: 10, Sun: 5}}
	for _, tc := range []struct {
		name string
		roll uint32
		moon bool
		sun  bool
	}{
		{"both under", 499, true, true},
		{"moon only", 999, true, false},
		{"neither", 1000, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := Runtime{UniqueRules: tuned, DropRoll: dropRollSequence(tc.roll, 0)}
			if moon, ok := rt.drawUniqueSeal(enterworld.SealMoon, 5, ""); !ok || moon != tc.moon {
				t.Fatalf("roll %d: moon = %v/%v, want %v", tc.roll, moon, ok, tc.moon)
			}
			rt.DropRoll = dropRollSequence(tc.roll, 0)
			if sun, ok := rt.rollUniqueSun("MOB_NOT_IN_THE_SUN_TABLE", 0); !ok || sun != tc.sun {
				t.Fatalf("roll %d: sun = %v/%v, want %v", tc.roll, sun, ok, tc.sun)
			}
		})
	}
}

/*
================
TestUniqueSealChancesUnnamedKeepTheShippedDraws

Not named, the Moon keeps its one kill in five and a unique outside the Sun
table draws no Sun.
================
*/
func TestUniqueSealChancesUnnamedKeepTheShippedDraws(t *testing.T) {
	rt := Runtime{UniqueRules: progression.UniqueRules{SealDrops: true}, DropRoll: constantDropRoll(5)}
	if moon, ok := rt.drawUniqueSeal(enterworld.SealMoon, 5, ""); !ok || !moon {
		t.Fatalf("roll 5: moon = %v/%v, want the one-in-five win", moon, ok)
	}
	if sun, ok := rt.rollUniqueSun("MOB_NOT_IN_THE_SUN_TABLE", 0); !ok || sun {
		t.Fatalf("sun = %v/%v, want none outside the table", sun, ok)
	}
}

/*
================
TestUniqueMoonFollowsAHighSun

Owner 2026-12-11: a unique whose Sun beats the one-in-five Moon draws its
Moon at its Sun plus 5 points (the White Viper 55%, the Black Viper 30%);
every other unique keeps the one kill in five.
================
*/
func TestUniqueMoonFollowsAHighSun(t *testing.T) {
	rules := progression.UniqueRules{SealDrops: true}
	for _, tc := range []struct {
		codename string
		roll     uint32
		moon     bool
	}{
		{"MOB_TQ_WHITESNAKE", 5499, true},
		{"MOB_TQ_WHITESNAKE", 5500, false},
		{"MOB_TQ_BLACKSNAKE", 2999, true},
		{"MOB_TQ_BLACKSNAKE", 3000, false},
	} {
		rt := Runtime{UniqueRules: rules, DropRoll: dropRollSequence(tc.roll, 0)}
		if moon, ok := rt.drawUniqueSeal(enterworld.SealMoon, 5, tc.codename); !ok || moon != tc.moon {
			t.Fatalf("%s roll %d: moon = %v/%v, want %v", tc.codename, tc.roll, moon, ok, tc.moon)
		}
	}
	if _, ok := uniqueMoonChance("MOB_RM_TAHOMET", 5); ok {
		t.Fatal("Demon Shaitan's 15% Sun is under the Moon's 20%: it keeps the shared draw")
	}
	rt := Runtime{UniqueRules: rules, DropRoll: constantDropRoll(4)}
	if moon, ok := rt.drawUniqueSeal(enterworld.SealMoon, 5, "MOB_CH_TIGERWOMAN"); !ok || moon {
		t.Fatalf("Tiger Girl roll 4: moon = %v/%v, want the one-in-five loss", moon, ok)
	}
}
