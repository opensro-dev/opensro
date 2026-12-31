/*
===========================================================================

enraged_seals_test.go - the Enraged seals table and the lower ranks' loot

With the table, a rank's Moon and Sun are exactly its drawn counts at the
level cap's degree, whatever the rolls; the native plan keeps its Star
but loses every native Moon and Sun, and the seal pity neither moves nor
forces. A lower rank's own draw keeps only the ordinary families (no
gold, no POP card, no seal), each item at the rank's keep chance.

===========================================================================
*/
package action

import (
	"math/rand/v2"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// sealStar, sealMoon and sealSun are the degree-9 seal suffixes.
	sealStar = "_09_A_RARE"
	sealMoon = "_09_B_RARE"
	sealSun  = "_09_C_RARE"
)

/*
================
newEnragedSealRuntime

Tiger Girl at the loot fixture's references (game data).
================
*/
func newEnragedSealRuntime(t *testing.T) (*Runtime, *enterworld.Character, monster.Instance) {
	t.Helper()
	rt, _, c, target := newCombatTestRuntimeAtLevel(t, 1, 20)
	installLootReferences(t, rt)
	target.Ref.Codename, target.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	target.Nest.HasRarityOverride, target.Nest.RarityOverride = true, 3
	rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
	return rt, c, target
}

/*
================
poseOfSpawn
================
*/
func poseOfSpawn(mob monster.Instance) monster.Pose {
	return monster.Pose{RegionID: mob.Spawn.RegionID, X: mob.Spawn.X, Y: mob.Spawn.Y, Z: mob.Spawn.Z}
}

/*
================
TestEnragedSealTableIsExactAtTheCapDegree

Sun and Moon land exactly as drawn, at the cap's degree, under any rolls
and past a drop cap of one.
================
*/
func TestEnragedSealTableIsExactAtTheCapDegree(t *testing.T) {
	rt, c, mob := newEnragedSealRuntime(t)
	rt.DropCap = 1
	for seed := range uint64(40) {
		source := rand.New(rand.NewPCG(seed, seed+1))
		rt.DropRoll = func() (uint32, error) { return uint32(source.IntN(32768)), nil }
		drops := rt.prepareEnragedSeals(c, mob, uniqueDropSpawn(mob), rt.Now(), EnragedSealCount{Sun: 2, Moon: 3})
		got := sealTiersAt(rt, drops)
		if got[[2]int{9, enterworld.SealSun}] != 2 || got[[2]int{9, enterworld.SealMoon}] != 3 || len(drops) != 5 {
			t.Fatalf("seed %d: seals (degree, tier) %v of %d drops, want 2 Suns and 3 Moons", seed, got, len(drops))
		}
		for _, d := range drops {
			if d.OwnerJID != enterworld.ObjectIDForCharacter(c) {
				t.Fatalf("seed %d: %s owned by %d", seed, d.Codename, d.OwnerJID)
			}
		}
	}
}

/*
================
TestEnragedSealLevelIsTheCapDegree

The table rolls at the level cap the catalogue publishes (90 D9, 100
D10, 110 D11), whatever SRO_UNIQUE_MAX_LEVEL_LOOT says, and falls to the
native 90 while the items above degree 9 are off.
================
*/
func TestEnragedSealLevelIsTheCapDegree(t *testing.T) {
	published := func(levelCap uint8) uint8 { return max(levelCap, 90) }
	for _, c := range []struct {
		levelCap int64
		off      bool
		want     uint8
	}{{0, false, 90}, {90, false, 90}, {100, false, 100}, {110, false, 110}, {110, true, 90}} {
		if c.off {
			t.Setenv(progression.EnvAboveDegree9DropsOff, "on")
		}
		rt := Runtime{LevelCap: c.levelCap, UniqueCapDropLevel: published, AboveDegree9Drops: progression.AboveDegree9DropsFromEnv()}
		if got := rt.enragedSealLevel(); got != c.want {
			t.Errorf("cap %d (above degree 9 off %v): level %d, want %d", c.levelCap, c.off, got, c.want)
		}
	}
}

/*
================
TestEnragedPlanDropsTheNativeMoonAndSun

The same rolls that give the native plan its Star, Moon and Sun give the
Enraged plan its Star alone.
================
*/
func TestEnragedPlanDropsTheNativeMoonAndSun(t *testing.T) {
	rt, c, mob := newEnragedSealRuntime(t)
	rt.DropRoll = constantDropRoll(0)
	native, _ := rt.planKillLoot(c, mob, poseOfSpawn(mob), rt.Now().UnixMilli(), lootPlanMode{})
	if got := sealSuffixCounts(native, sealStar, sealMoon, sealSun); got[sealMoon] == 0 || got[sealSun] == 0 {
		t.Fatalf("the control plan holds %v, want native Moons and Suns", got)
	}
	enraged, _ := rt.planKillLoot(c, mob, poseOfSpawn(mob), rt.Now().UnixMilli(), lootPlanMode{enragedSeals: true})
	got := sealSuffixCounts(enraged, sealStar, sealMoon, sealSun)
	if got[sealStar] == 0 || got[sealMoon] != 0 || got[sealSun] != 0 {
		t.Fatalf("the Enraged plan holds %v, want its Star and no Moon or Sun", got)
	}
	for _, d := range enraged {
		if tier, sealed := rt.sealTierOf(d); sealed && tier != enterworld.SealStar {
			t.Fatalf("the Enraged plan keeps %s", d.Codename)
		}
	}
}

/*
================
TestEnragedPlanLeavesTheSealPityAlone
================
*/
func TestEnragedPlanLeavesTheSealPityAlone(t *testing.T) {
	rt, killer, mob := sealPityRuntime(t, "on", 85)
	*killer.Level = 85
	rt.DropRoll = constantDropRoll(0)
	pose := poseOfSpawn(mob)
	if _, delta := rt.planKillLoot(killer, mob, pose, sealPityNoon.UnixMilli(), lootPlanMode{}); len(delta.counters) == 0 {
		t.Fatal("the control plan moved no pity counter")
	}
	planned, delta := rt.planKillLoot(killer, mob, pose, sealPityNoon.UnixMilli(), lootPlanMode{enragedSeals: true})
	if len(delta.counters) != 0 || len(delta.notes) != 0 {
		t.Fatalf("the Enraged plan moved the pity: %+v", delta)
	}
	for _, d := range planned {
		if d.SealPityForced {
			t.Fatalf("the Enraged plan forced %s", d.Codename)
		}
	}
}

/*
================
TestEnragedOrdinaryDrawKeepsTheOrdinaryFamilies

A lower rank's draw: equipment without seals and the consumable
families; no gold, no POP card, no seal of any tier.
================
*/
func TestEnragedOrdinaryDrawKeepsTheOrdinaryFamilies(t *testing.T) {
	rt, c, mob := newEnragedSealRuntime(t)
	rt.UniqueRules.PopTicket = true
	rt.DropRoll = constantDropRoll(0)
	drops, delta := rt.planKillLoot(c, mob, poseOfSpawn(mob), rt.Now().UnixMilli(), lootPlanMode{ordinaryOnly: true})
	if len(drops) == 0 {
		t.Fatal("the ordinary draw left nothing")
	}
	if len(delta.counters) != 0 {
		t.Fatalf("the ordinary draw moved the pity: %+v", delta)
	}
	for _, d := range drops {
		if _, sealed := rt.sealTierOf(d); sealed || d.IsGold() || d.UniqueGacha || !rt.enragedOrdinary(d) {
			t.Fatalf("the ordinary draw holds %s", d.Codename)
		}
	}
}

/*
================
TestEnragedOrdinaryClassification
================
*/
func TestEnragedOrdinaryClassification(t *testing.T) {
	rt, _, _ := newEnragedSealRuntime(t)
	installItemRefs(t, rt, "ITEM_ETC_ARCHEMY_MAGICSTONE_STR_01", "ITEM_ETC_ARCHEMY_MAGICTABLET_STR_01",
		"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_A", "ITEM_ETC_HP_POTION_01", "ITEM_ETC_SCROLL_RETURN_01",
		"ITEM_ETC_AMMO_ARROW_01", "ITEM_MALL_GACHA_CARD",
		"ITEM_ETC_GOLD_02", "ITEM_CH_BLADE_09_A_RARE", "ITEM_CH_BLADE_09_A", "ITEM_ETC_TRADE_EU_01")
	// The Nasrun shard is optional. Supply its jewel even on vanilla game data.
	rt.deps.ItemReferences().(staticItemSource)[nasrunDropJewel] = dropPrizeRefs[nasrunDropJewel]
	for codename, want := range map[string]bool{
		"ITEM_ETC_ARCHEMY_MAGICSTONE_STR_01":         true,
		"ITEM_ETC_ARCHEMY_MAGICTABLET_STR_01":        true,
		"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_A": true,
		"ITEM_ETC_HP_POTION_01":                      true,
		"ITEM_ETC_SCROLL_RETURN_01":                  true,
		"ITEM_ETC_AMMO_ARROW_01":                     true,
		"ITEM_CH_BLADE_09_A":                         true,
		"ITEM_MALL_GACHA_CARD":                       false,
		nasrunDropJewel:                              false,
		"ITEM_ETC_GOLD_02":                           false,
		"ITEM_CH_BLADE_09_A_RARE":                    false,
		"ITEM_ETC_TRADE_EU_01":                       false,
	} {
		if got := rt.enragedOrdinary(grounditem.Item{Codename: codename}); got != want {
			t.Errorf("%s ordinary = %v, want %v", codename, got, want)
		}
	}
}

/*
================
TestEnragedKeepEachItem

Each item stays when its draw of parts per million falls under the keep
chance: all at a million, none at zero, the low draws between.
================
*/
func TestEnragedKeepEachItem(t *testing.T) {
	rt, _, _, _ := newCombatTestRuntime(t, 100)
	items := []grounditem.Item{{Codename: "A"}, {Codename: "B"}, {Codename: "C"}, {Codename: "D"}}
	// Two DropRoll draws make one combined draw: (second<<15 | first).
	draws := []uint32{0, 0, 30000, 22, 1, 0, 0, 30}
	rt.DropRoll = func() (uint32, error) {
		d := draws[0]
		draws = draws[1:]
		return d, nil
	}
	kept := rt.keepEnragedOrdinary(items, 750_000)
	if len(kept) != 2 || kept[0].Codename != "A" || kept[1].Codename != "C" {
		t.Fatalf("kept %+v, want A and C", kept)
	}
	rt.DropRoll = constantDropRoll(0)
	if len(rt.keepEnragedOrdinary(items, 1_000_000)) != 4 || len(rt.keepEnragedOrdinary(items, 0)) != 0 {
		t.Fatal("the bounds do not keep all and none")
	}
}

/*
================
sealTiersAt

The sealed drops counted by (degree, tier).
================
*/
func sealTiersAt(rt *Runtime, drops []grounditem.Item) map[[2]int]int {
	out := map[[2]int]int{}
	for _, d := range drops {
		if tier, sealed := rt.sealTierOf(d); sealed {
			out[[2]int{enterworld.EquipmentDegree(rt.itemRefOf(d)), tier}]++
		}
	}
	return out
}

/*
================
installItemRefs

Adds the shipped references of codenames to the runtime's items.
================
*/
func installItemRefs(t *testing.T, rt *Runtime, codenames ...string) {
	t.Helper()
	items := shippedItems(t)
	source := rt.deps.ItemReferences().(staticItemSource)
	for _, codename := range codenames {
		ref, ok := items.ItemRefByCodename(codename)
		if !ok {
			t.Fatalf("%s is not shipped", codename)
		}
		source[codename] = ref
	}
}

/*
================
TestEnragedKillPaysEachRankItsSealsAndOrdinaryLoot

Rank 1 (the rival) takes the classic plan with its Star and none of the
native Moon and Sun, plus its table seals; rank 2 (the killer) its table
seals and its own ordinary draw, no gold, no Star. Every drop is reserved
to its rank. A keep chance of zero leaves rank 2 its seals and bonus only.
================
*/
func TestEnragedKillPaysEachRankItsSealsAndOrdinaryLoot(t *testing.T) {
	for _, keep := range []uint32{1_000_000, 0} {
		f := newEnragedFixture(t)
		installLootReferences(t, f.rt)
		f.mob.Ref.Codename, f.mob.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
		f.mob.Nest.HasRarityOverride, f.mob.Nest.RarityOverride = true, 3
		f.rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
		f.rt.DropRoll = constantDropRoll(0)
		answer := f.rt.EnragedUniqueKilled(EnragedKill{})
		answer.Seals = []EnragedSealCount{{Sun: 1, Moon: 3}, {Sun: 1, Moon: 2}, {Moon: 1}}
		answer.OrdinaryKeepPPM = []uint32{1_000_000, keep, keep}
		f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return answer }
		rival, killer := f.gid(f.rival), f.gid(f.killer)
		out := f.settle([]simulation.EnragedTally{
			{Entry: simulation.EnragedEntry{Solo: killer}, Damage: 100, FirstHitMs: 1, ByCredit: map[uint32]uint64{killer: 100}},
			{Entry: simulation.EnragedEntry{Solo: rival}, Damage: 900, FirstHitMs: 2, ByCredit: map[uint32]uint64{rival: 900}},
		})
		first, second := dropsOwnedBy(out.drops, rival), dropsOwnedBy(out.drops, killer)
		one, two := sealTiersAt(f.rt, first), sealTiersAt(f.rt, second)
		if one[[2]int{9, enterworld.SealSun}] != 1 || one[[2]int{9, enterworld.SealMoon}] != 3 || one[[2]int{9, enterworld.SealStar}] == 0 {
			t.Fatalf("keep %d: rank 1 seals %v, want its Star, 1 Sun and 3 Moons", keep, one)
		}
		if two[[2]int{9, enterworld.SealSun}] != 1 || two[[2]int{9, enterworld.SealMoon}] != 2 || len(two) != 2 {
			t.Fatalf("keep %d: rank 2 seals %v, want 1 Sun and 2 Moons", keep, two)
		}
		ordinary := 0
		for _, d := range second {
			if d.IsGold() || d.UniqueGacha {
				t.Fatalf("keep %d: rank 2 holds %s", keep, d.Codename)
			}
			if _, sealed := f.rt.sealTierOf(d); !sealed && d.Codename != enragedTestPotion {
				ordinary++
			}
			if d.Reserved == nil || !d.Reserved.Allows(killer) || d.Reserved.Allows(rival) {
				t.Fatalf("keep %d: rank 2 drop %s is not reserved to the killer alone", keep, d.Codename)
			}
		}
		if (keep == 0) != (ordinary == 0) {
			t.Fatalf("keep %d: rank 2 drew %d ordinary items", keep, ordinary)
		}
	}
}

/*
================
TestEnragedFallbackCannotBypassTheMinimumShare

The only entry past 5 % stands nowhere near; the rival nearby struck
4 %. Nobody ranks, so the death is native: the native winner's classic
loot under the native reservation, its native seals, no table seal, no
bonus (every bonus drop lands reserved), nothing for the rival.
================
*/
func TestEnragedFallbackCannotBypassTheMinimumShare(t *testing.T) {
	f := newEnragedFixture(t)
	installLootReferences(t, f.rt)
	f.mob.Ref.Codename, f.mob.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	f.mob.Nest.HasRarityOverride, f.mob.Nest.RarityOverride = true, 3
	f.rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
	f.rt.DropRoll = constantDropRoll(0)
	answer := f.rt.EnragedUniqueKilled(EnragedKill{})
	answer.MinShareBP = 500
	answer.Seals = []EnragedSealCount{{Sun: 5, Moon: 5}, {Sun: 5}, {Moon: 5}}
	f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return answer }
	rival := f.gid(f.rival)
	out := f.settle([]simulation.EnragedTally{
		{Entry: simulation.EnragedEntry{Solo: 777}, Damage: 9600, FirstHitMs: 1},
		{Entry: simulation.EnragedEntry{Solo: rival}, Damage: 400, FirstHitMs: 2, ByCredit: map[uint32]uint64{rival: 400}},
	})
	if len(dropsOwnedBy(out.drops, rival)) != 0 {
		t.Fatal("the rival under the minimum share was paid")
	}
	seals := sealTiersAt(f.rt, out.drops)
	if seals[[2]int{9, enterworld.SealSun}] >= 5 || seals[[2]int{9, enterworld.SealMoon}] >= 5 {
		t.Fatalf("the fallback paid the table: %v", seals)
	}
	for _, d := range out.drops {
		if d.Reserved != nil || d.OwnerJID != f.gid(f.killer) {
			t.Fatalf("the fallback dropped %+v", d)
		}
	}
}

/*
================
sealsByCharacter

A seal sink that keeps each character's count by tier.
================
*/
type sealsByCharacter map[int64]map[int]int

/*
================
NoteSealDrop
================
*/
func (s sealsByCharacter) NoteSealDrop(characterID int64, _, tier int, _ bool, _ time.Time) {
	if s[characterID] == nil {
		s[characterID] = map[int]int{}
	}
	s[characterID][tier]++
}

/*
================
TestEnragedRanksCountTheirTableSeals

The weekly seal board and the Sun count read every rank's committed
seals for that rank's representative: rank 1 its Star, Sun and three
Moons, rank 2 its Sun and two Moons. A GM-spawned unique counts none.
================
*/
func TestEnragedRanksCountTheirTableSeals(t *testing.T) {
	for _, gmSpawned := range []bool{false, true} {
		f := newEnragedFixture(t)
		installLootReferences(t, f.rt)
		f.mob.Ref.Codename, f.mob.Ref.MonsterType, f.mob.GMSpawned = "MOB_CH_TIGERWOMAN", 3, gmSpawned
		f.mob.Nest.HasRarityOverride, f.mob.Nest.RarityOverride = true, 3
		f.rt.UniqueRules = progression.UniqueRules{MaxLevelLoot: true, SealDrops: true}
		f.rt.DropRoll = constantDropRoll(0)
		seals, suns := sealsByCharacter{}, &recordingSunSink{}
		f.rt.SealDrops, f.rt.SunDrops = seals, suns
		answer := f.rt.EnragedUniqueKilled(EnragedKill{})
		answer.Seals = []EnragedSealCount{{Sun: 1, Moon: 3}, {Sun: 1, Moon: 2}, {Moon: 1}}
		f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return answer }
		rival, killer := f.gid(f.rival), f.gid(f.killer)
		f.settle([]simulation.EnragedTally{
			{Entry: simulation.EnragedEntry{Solo: killer}, Damage: 100, FirstHitMs: 1, ByCredit: map[uint32]uint64{killer: 100}},
			{Entry: simulation.EnragedEntry{Solo: rival}, Damage: 900, FirstHitMs: 2, ByCredit: map[uint32]uint64{rival: 900}},
		})
		if gmSpawned {
			if len(seals) != 0 || len(suns.notes) != 0 {
				t.Fatalf("a GM-spawned unique counted seals %v, suns %d", seals, len(suns.notes))
			}
			continue
		}
		one, two := seals[f.rival.ID], seals[f.killer.ID]
		if one[enterworld.SealSun] != 1 || one[enterworld.SealMoon] != 3 || one[enterworld.SealStar] == 0 {
			t.Fatalf("rank 1 counted %v, want its Star, 1 Sun and 3 Moons", one)
		}
		if two[enterworld.SealSun] != 1 || two[enterworld.SealMoon] != 2 || two[enterworld.SealStar] != 0 {
			t.Fatalf("rank 2 counted %v, want 1 Sun and 2 Moons", two)
		}
		byOwner := map[int64]int{}
		for _, note := range suns.notes {
			byOwner[note.characterID]++
		}
		if byOwner[f.rival.ID] != 1 || byOwner[f.killer.ID] != 1 || len(suns.notes) != 2 {
			t.Fatalf("Sun count by character = %v, want one each", byOwner)
		}
	}
}
