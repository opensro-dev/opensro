/*
===========================================================================

earn_drops_test.go - the wave 1 drop rows

Port-only, custom (slice 7, earn_drops.go): the kill degrees, the kill
classes, degree 9 stones from uniques and bosses only while the shop
holds degree 9, and a unique's ground cards kept.

===========================================================================
*/
package action

import (
	"math"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// The fixtures' kills: a rarity byte, a level and a layer.
const (
	earnTestGradeUnique   = 3
	earnTestGradeChampion = 1
	earnTestGradeGiant    = 4
	earnTestDegree9Level  = 80
	// earnTestToguiWorld is INS_GOD_TOGUI_35_50_LEVEL_1; earnTestWreckWorld
	// INS_GOD_WRECK_IN_91_100_LEVEL_1.
	earnTestToguiWorld instance.DefinitionID = 63
	earnTestWreckWorld instance.DefinitionID = 77
	earnTestStoneRef                         = 31000
)

/*
================
earnTestMob
================
*/
func earnTestMob(codename string, grade uint8, level uint8) monster.Instance {
	return monster.Instance{Ref: monster.MonsterRef{Codename: codename, MonsterType: grade, Level: level}}
}

/*
================
earnTestLooter

A looter, inside the given Forgotten World layer when world is not 0.
================
*/
func earnTestLooter(world instance.DefinitionID) *enterworld.Character {
	c := instanceWorldTestCharacter(1, "Looter")
	if world != 0 {
		packed := uint32(instance.Pack(world, 1))
		c.World.PackedInstance = &packed
	}
	return c
}

/*
================
TestEarnStoneDegreeBands
================
*/
func TestEarnStoneDegreeBands(t *testing.T) {
	for level, want := range map[uint8]int{1: 1, 7: 1, 8: 2, 41: 5, 42: 6, 61: 7, 62: 8, 73: 8, 74: 9, 89: 9, 90: 10, 100: 10} {
		if got := earnStoneDegree(level); got != want {
			t.Fatalf("level %d: degree %d, want %d", level, got, want)
		}
	}
}

/*
================
TestClassifyEarnKill
================
*/
func TestClassifyEarnKill(t *testing.T) {
	for _, tc := range []struct {
		name   string
		mob    monster.Instance
		world  instance.DefinitionID
		source EarnDropSource
		degree int
	}{
		{"Tahomet", earnTestMob("MOB_RM_TAHOMET", earnTestGradeUnique, 90), 0, EarnSourceDegree10Boss, 10},
		{"a field unique", earnTestMob("MOB_CH_TIGERWOMAN", earnTestGradeUnique, 20), 0, EarnSourceUnique, 3},
		{"a champion", earnTestMob("MOB_CH_MANGNYANG", earnTestGradeChampion, 30), 0, EarnSourceChampion, 4},
		{"a giant", earnTestMob("MOB_CH_MANGNYANG", earnTestGradeGiant, 30), 0, EarnSourceChampion, 4},
		{"a plain monster", earnTestMob("MOB_CH_MANGNYANG", 0, 30), 0, EarnSourceNone, 4},
		{"a 35-50 band boss", earnTestMob("MOB_GOD_TOGUI_BOSS", earnTestGradeUnique, 50), earnTestToguiWorld, EarnSourceFGWBoss, 6},
		{"a 91-100 band boss", earnTestMob("MOB_GOD_WRECK_BOSS", earnTestGradeUnique, 98), earnTestWreckWorld, EarnSourceDegree10Boss, 10},
	} {
		kill := classifyEarnKill(tc.mob, earnTestLooter(tc.world))
		if kill.source != tc.source || kill.degree != tc.degree {
			t.Fatalf("%s: source %d degree %d, want %d and %d", tc.name, kill.source, kill.degree, tc.source, tc.degree)
		}
	}
}

/*
================
earnTestRuntime

A runtime that holds the degree 9 stones, with the shop-only rule on and
every roll at zero (every row hits; the pick is the Immortal stone).
================
*/
func earnTestRuntime(t *testing.T, on bool) (*Runtime, *enterworld.Character) {
	t.Helper()
	t.Setenv(progression.EnvBetaShopOnlyDegree9, "on")
	c := earnTestLooter(0)
	items := testItems()
	for i, codename := range EarnRowCodenames(EarnDropRow{Family: EarnFamilyStone}, 9) {
		items[codename] = &enterworld.ItemRef{RefObjID: uint32(earnTestStoneRef + i), Codename: codename, TypeIDs: [4]int64{3, 3, 11, 7},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"itemClass": 9})}
	}
	rt, _ := newTestRuntime(c, items)
	rt.ShopOnly = progression.BetaShopOnlyDegree9FromEnv()
	rt.EarnDropRows = on
	rt.DropRoll = constantDropRoll(0)
	return rt, c
}

/*
================
earnTestDrops
================
*/
func earnTestDrops(rt *Runtime, c *enterworld.Character, mob monster.Instance, admitted []grounditem.Item) []grounditem.Item {
	return rt.applyEarnDrops(admitted, uniqueDropContext{mob: mob, owner: c.Name, now: time.Unix(0, 0)}, c)
}

/*
================
TestEarnRowsDropNoSealedRune

The runes are for job equipment, which the port does not have, so no row
may bring them back (owner 2026-12-25).
================
*/
func TestEarnRowsDropNoSealedRune(t *testing.T) {
	for _, row := range EarnDropRows {
		for _, codename := range EarnRowCodenames(row, row.MaxDegree) {
			if strings.Contains(codename, "RUNE_SEAL") {
				t.Fatalf("%+v drops %s", row, codename)
			}
		}
	}
}

/*
================
TestDegree9StonesDropFromUniquesOnly

While the shop holds degree 9, a degree 9 unique still drops its stone
from the row (the damage scrolls are not in this tree, so they drop
nothing); a degree 9 champion has no row; an ordinary pick of the same stone is
refused; and with the switch off the unique drops nothing.
================
*/
func TestDegree9StonesDropFromUniquesOnly(t *testing.T) {
	stone := EarnRowCodenames(EarnDropRow{Family: EarnFamilyStone}, 9)[0]
	rt, c := earnTestRuntime(t, true)
	got := earnTestDrops(rt, c, earnTestMob("MOB_TEST_UNIQUE", earnTestGradeUnique, earnTestDegree9Level), nil)
	if len(got) != 1 || got[0].Codename != stone {
		t.Fatalf("the unique dropped %+v, want one %s", got, stone)
	}
	if got := earnTestDrops(rt, c, earnTestMob("MOB_TEST_CHAMPION", earnTestGradeChampion, earnTestDegree9Level), nil); len(got) != 0 {
		t.Fatalf("a degree 9 champion dropped %+v", got)
	}
	if _, ok := rt.prepareSelectedDrop(loot.DropItem{Codename: stone, Count: 1}, simulation.Spawn{}, c.Name, time.Unix(0, 0)); ok {
		t.Fatal("an ordinary degree 9 stone pick dropped while the shop holds degree 9")
	}
	off, offChar := earnTestRuntime(t, false)
	if got := earnTestDrops(off, offChar, earnTestMob("MOB_TEST_UNIQUE", earnTestGradeUnique, earnTestDegree9Level), nil); len(got) != 0 {
		t.Fatalf("switch off dropped %+v", got)
	}
}

/*
================
TestUniqueGroundCardsKept

A unique's ground Gacha Cards stay with the switch on; a champion's
stay, and so does every card with the switch off.
================
*/
func TestUniqueGroundCardsKept(t *testing.T) {
	card := func() []grounditem.Item {
		return []grounditem.Item{{Codename: gacha.CardCodename}, {Codename: gacha.CardCodename}}
	}
	cards := func(items []grounditem.Item) int {
		n := 0
		for _, item := range items {
			if item.Codename == gacha.CardCodename {
				n++
			}
		}
		return n
	}
	rt, c := earnTestRuntime(t, true)
	rt.DropRoll = constantDropRoll(dropRollDomain - 1) // no row hits
	if got := cards(earnTestDrops(rt, c, earnTestMob("MOB_TEST_UNIQUE", earnTestGradeUnique, 20), card())); got != 2 {
		t.Fatalf("a unique kept %d ground cards", got)
	}
	if got := cards(earnTestDrops(rt, c, earnTestMob("MOB_TEST_CHAMPION", earnTestGradeChampion, 20), card())); got != 2 {
		t.Fatalf("a champion kept %d of 2 cards", got)
	}
	off, offChar := earnTestRuntime(t, false)
	if got := cards(earnTestDrops(off, offChar, earnTestMob("MOB_TEST_UNIQUE", earnTestGradeUnique, 20), card())); got != 2 {
		t.Fatalf("switch off kept %d of 2 cards", got)
	}
}

/*
================
TestUniquesDropTheTenPercentDamageScrolls

Every unique rolls the damage scroll row: 2% a kill, one of the three
10% scrolls; no 20% scroll drops, and a champion rolls none.
================
*/
func TestUniquesDropTheTenPercentDamageScrolls(t *testing.T) {
	const rowChance, scrolls = 0.02, 3
	scroll := map[string]float64{}
	for _, drop := range EarnDropsFor("MOB_TEST_UNIQUE", earnTestDegree9Level, earnTestGradeUnique, 0) {
		if strings.Contains(drop.Codename, "DAMAGE_") {
			scroll[drop.Codename] = drop.Chance
		}
	}
	if len(scroll) != scrolls {
		t.Fatalf("a unique drops %v, want the three 10%% scrolls", scroll)
	}
	for codename, chance := range scroll {
		if !strings.Contains(codename, "_10P_") || math.Abs(chance-rowChance/scrolls) > 1e-12 {
			t.Fatalf("%s at %v, want a 10%% scroll at %v", codename, chance, rowChance/scrolls)
		}
	}
	for _, drop := range EarnDropsFor("MOB_TEST_CHAMPION", earnTestDegree9Level, earnTestGradeChampion, 0) {
		if strings.Contains(drop.Codename, "DAMAGE_") {
			t.Fatalf("a champion drops %s", drop.Codename)
		}
	}
}

/*
================
TestLevel90UniquesDropDegree10Stones

A level 90+ unique's stone is degree 10 (owner 2026-12-17: degree 10
keeps degree 9's rules), and its row still matches: an ordinary unique
drops the degree 10 Immortal and Astral at the unique row's 10%, a
Forgotten World boss of a band below the top at the boss row's 15%.
================
*/
func TestLevel90UniquesDropDegree10Stones(t *testing.T) {
	const uniqueLevel, uniqueRow, bossBandTop, bossRow = 95, 0.10, 90, 0.15
	for _, tc := range []struct {
		level   uint8
		bandTop int
		row     float64
	}{{uniqueLevel, 0, uniqueRow}, {90, bossBandTop, bossRow}} {
		stones := map[string]float64{}
		for _, drop := range EarnDropsFor("MOB_TEST_UNIQUE", tc.level, earnTestGradeUnique, tc.bandTop) {
			if strings.Contains(drop.Codename, "MAGICSTONE") {
				stones[drop.Codename] = drop.Chance
			}
		}
		if len(stones) != 2 {
			t.Fatalf("level %d band %d drops stones %v, want the two degree 10 stones", tc.level, tc.bandTop, stones)
		}
		for codename, chance := range stones {
			if !strings.HasSuffix(codename, "_10") || math.Abs(chance-tc.row/2) > 1e-12 {
				t.Fatalf("level %d band %d: %s at %v, want degree 10 at %v", tc.level, tc.bandTop, codename, chance, tc.row/2)
			}
		}
	}
}
