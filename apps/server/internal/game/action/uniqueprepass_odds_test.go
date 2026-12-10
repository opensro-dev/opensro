/*
===========================================================================

uniqueprepass_odds_test.go - the published prepass odds against the planner

UniquePrepassChances is what the website shows for a unique's own
equipment picks. These tests run the planner's own prepass many times and
hold the published odds to what it actually drops, and pin the level-cap
table level the catalogue publishes to the planner's.

===========================================================================
*/
package action

import (
	"math"
	"math/rand/v2"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// prepassOddsKills is the census size: Tiger Girl's 5-10 picks a kill
	// give tens of thousands of picks.
	prepassOddsKills = 6000
	// prepassOddsSeed fixes the census draw.
	prepassOddsSeed = 20261210
	// prepassOddsFloor is the lowest published chance the census checks;
	// rarer items have too few hits to hold to a tolerance.
	prepassOddsFloor = 0.03
	// prepassOddsSigmas bounds the census error in standard errors.
	prepassOddsSigmas = 5
	// prepassOddsLevelCap is the shard cap the census runs at.
	prepassOddsLevelCap = 90
	// prepassOddsUnique is the unique the census kills.
	prepassOddsUnique = "MOB_CH_TIGERWOMAN"
)

/*
================
TestUniquePrepassChancesMatchThePlanner

Kills Tiger Girl's prepass prepassOddsKills times at the level-cap table
and compares each item's kill frequency with its published chance.
================
*/
func TestUniquePrepassChancesMatchThePlanner(t *testing.T) {
	items := shippedItems(t)
	rt, _, _, target := newCombatTestRuntimeAtLevel(t, 1, 1)
	target.Ref = uniqueRefByCodename(t, prepassOddsUnique)
	target.Nest.HasRarityOverride = false
	rt.deps.(*enterworld.Deps).Items = items
	rt.deps.(*enterworld.Deps).MagicOptions = enterworld.NewTextdataMagicOptions(gamedatatest.TextdataDir(t))
	rt.UniqueRules.MaxLevelLoot = true
	rt.LevelCap = prepassOddsLevelCap
	source := rand.New(rand.NewPCG(prepassOddsSeed, uint64(target.Ref.RefObjID)))
	rt.DropRoll = func() (uint32, error) { return source.Uint32N(dropRollDomain), nil }

	refuses := func(codename string) bool {
		ref, ok := items.ItemRefByCodename(codename)
		return ok && ref != nil && UniquePrepassRefuses(ref)
	}
	published := UniquePrepassChances(UniquePrepassOdds{Rarity: target.Rarity(), Codename: target.Ref.BaseCodename(),
		Level: rt.uniqueDropTableLevel(target), Country: target.Ref.Country, GearRate: 1, Refuses: refuses})
	if len(published) == 0 {
		t.Fatal("no prepass odds published")
	}
	hits := prepassCensus(rt, target)
	checked := 0
	for _, want := range published {
		if want.Chance < prepassOddsFloor {
			continue
		}
		got := float64(hits[want.Codename]) / prepassOddsKills
		tolerance := prepassOddsSigmas * math.Sqrt(want.Chance*(1-want.Chance)/prepassOddsKills)
		if math.Abs(got-want.Chance) > tolerance {
			t.Errorf("%s: planner %.4f a kill, published %.4f (tolerance %.4f)", want.Codename, got, want.Chance, tolerance)
		}
		checked++
	}
	if checked == 0 {
		t.Fatalf("no published chance reaches %.2f", prepassOddsFloor)
	}
}

/*
================
prepassCensus

Each codename's number of kills whose prepass left it at least once.
================
*/
func prepassCensus(rt *Runtime, target monster.Instance) map[string]int {
	hits := map[string]int{}
	ctx := uniqueDropContext{mob: target, at: simulation.Spawn{}, owner: "census", now: time.Unix(0, 0)}
	for range prepassOddsKills {
		seen := map[string]bool{}
		for _, drop := range rt.prepareUniqueDrops(ctx) {
			seen[drop.Codename] = true
		}
		for codename := range seen {
			hits[codename]++
		}
	}
	return hits
}

/*
================
uniqueRefByCodename
================
*/
func uniqueRefByCodename(t *testing.T, codename string) monster.MonsterRef {
	t.Helper()
	for _, ref := range monster.LoadMonsterRefs(gamedatatest.TextdataDir(t)) {
		if ref.Codename == codename {
			return ref
		}
	}
	t.Fatalf("monster %s is absent", codename)
	return monster.MonsterRef{}
}

/*
================
TestUniqueTableLevelIsThePlannersLevel

The level the catalogue publishes for every unique (UniqueTableLevel) is
the one the planner rolls, for each cap, named degree and the degree-9
clamp, while a monster that is not a unique keeps its own level.
================
*/
func TestUniqueTableLevelIsThePlannersLevel(t *testing.T) {
	rt, _, _, target := newCombatTestRuntimeAtLevel(t, 1, 1)
	target.Ref = uniqueRefByCodename(t, prepassOddsUnique)
	target.Nest.HasRarityOverride = false
	rt.UniqueRules.MaxLevelLoot = true
	t.Setenv(progression.EnvAboveDegree9DropsOff, "on")
	clampOn := progression.AboveDegree9DropsFromEnv()
	resolve := func(levelCap uint8) uint8 { return max(levelCap, prepassOddsLevelCap) }
	rt.UniqueCapDropLevel = resolve
	cases := []UniqueLootLevel{
		{LevelCap: prepassOddsLevelCap},
		{LevelCap: 110},
		{LevelCap: 110, LootDegree: 10},
		{LevelCap: 110, AboveDegree9Off: true},
	}
	for _, in := range cases {
		rt.LevelCap, rt.UniqueRules.LootDegree = in.LevelCap, in.LootDegree
		rt.AboveDegree9Drops = progression.AboveDegree9Drops{}
		if in.AboveDegree9Off {
			rt.AboveDegree9Drops = clampOn
		}
		in.Resolve = resolve
		if got, want := UniqueTableLevel(in), rt.uniqueDropTableLevel(target); got != want {
			t.Errorf("%+v: published level %d, planner %d", in, got, want)
		}
	}
	rt.UniqueRules.MaxLevelLoot = false
	if got := rt.uniqueDropTableLevel(target); got != target.Ref.Level {
		t.Errorf("max-level loot off: level %d, want the unique's own %d", got, target.Ref.Level)
	}
}
