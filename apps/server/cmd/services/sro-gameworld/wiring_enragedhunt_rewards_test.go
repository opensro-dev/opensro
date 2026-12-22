/*
===========================================================================

wiring_enragedhunt_rewards_test.go - the adapter's answer to an Enraged death

A unique placed with rewards answers its first death question with the
rules and one list of distinct bonus picks per rank (3 / 2 / 1), each at
its entry's quantity; a second question, an unknown unique and one
placed without rewards answer not Known, so the death pays natively.
Every shipped file ranks its Enraged uniques with items the game ships.

===========================================================================
*/
package main

import (
	"encoding/json"
	"math/rand/v2"
	"testing"
	"time"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/servermission/rewarddraw"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// rewardsTestDivision is the division the test unique stands in.
	rewardsTestDivision = "global-official"
	// rewardsTestGid and rewardsTestPlainGid are a unique with rewards
	// and one without.
	rewardsTestGid      = 0x00F0_0001
	rewardsTestPlainGid = 0x00F0_0002
)

/*
================
TestEnragedKilledAnswersOnceWithEachRanksPicks
================
*/
func TestEnragedKilledAnswersOnceWithEachRanksPicks(t *testing.T) {
	world := &enragedWorld{placed: map[enragedKey]uint32{}, random: rand.New(rand.NewPCG(1, 2)).IntN}
	rules := &enragedhunt.Rewards{TenureMs: 60000, RangeUnits: 1000, DeadGraceMs: 120000, ReservationMs: 120000,
		BonusDraws: []int{3, 2, 1}, Pools: map[string][]string{"mounts": {"ITEM_MOUNT_A", "ITEM_MOUNT_B"}},
		BonusLoot: []rewarddraw.Entry{{Pool: "mounts", Quantity: 1, Weight: 25}, {Codename: "ITEM_STONE", Quantity: 1, Weight: 20},
			{Codename: "ITEM_BOX", Quantity: 2, Weight: 10}, {Codename: "ITEM_POTION", Quantity: 1, Weight: 10}},
		HonorPoints: []int64{6, 4, 2}, HonorMinShareBP: 100, HonorMinHealBP: 500}
	world.remember(rewardsTestDivision, rewardsTestGid, rules)
	world.remember(rewardsTestDivision, rewardsTestPlainGid, nil)
	got := world.killed(action.EnragedKill{Division: rewardsTestDivision, Gid: rewardsTestGid, NowMs: 1})
	if !got.Known || got.Reservation != 120*time.Second || got.Eligibility != (action.EnragedEligibility{TenureMs: 60000,
		RangeUnits: 1000, DeadGraceMs: 120000}) {
		t.Fatalf("answer = %+v", got)
	}
	if len(got.Honor) != 3 || got.Honor[0] != 6 || got.Honor[1] != 4 || got.Honor[2] != 2 || got.HonorMinShareBP != 100 || got.HonorMinHealBP != 500 {
		t.Fatalf("honor = %v from %d or %d healed, want 6 / 4 / 2 from 100 or 500", got.Honor, got.HonorMinShareBP, got.HonorMinHealBP)
	}
	if len(got.Bonus) != 3 || len(got.Bonus[0]) != 3 || len(got.Bonus[1]) != 2 || len(got.Bonus[2]) != 1 {
		t.Fatalf("bonus picks = %+v, want 3 / 2 / 1", got.Bonus)
	}
	for rank, picks := range got.Bonus {
		seen := map[string]bool{}
		for _, pick := range picks {
			if seen[pick.Codename] || pick.Count == 0 || (pick.Codename == "ITEM_BOX" && pick.Count != 2) {
				t.Fatalf("rank %d picks %+v", rank+1, picks)
			}
			seen[pick.Codename] = true
		}
	}
	if again := world.killed(action.EnragedKill{Division: rewardsTestDivision, Gid: rewardsTestGid, NowMs: 2}); again.Known {
		t.Fatal("a second question was answered")
	}
	if plain := world.killed(action.EnragedKill{Division: rewardsTestDivision, Gid: rewardsTestPlainGid}); plain.Known {
		t.Fatal("a unique without rewards was answered")
	}
	if unknown := world.killed(action.EnragedKill{Division: rewardsTestDivision, Gid: 7}); unknown.Known {
		t.Fatal("an unknown unique was answered")
	}
}

/*
================
TestEnragedKilledDrawsEachRanksSeals

Each rank's seals: its guarantee plus one per extra chance won, a draw
of parts per million against the chance; the share and the ordinary
keep chances ride along; no seals rule, no seal counts.
================
*/
func TestEnragedKilledDrawsEachRanksSeals(t *testing.T) {
	// The draws in order: rank 1 Sun 25% (wins at 249999), rank 2 Sun
	// 10% (loses at 100000), rank 2 Moon 25% (wins at 0), rank 3 Moon
	// 50% (loses at 500000).
	draws := []int{249999, 100000, 0, 500000}
	random := func(n int) int {
		if n != enragedChanceDomain {
			return 0
		}
		d := draws[0]
		draws = draws[1:]
		return d
	}
	world := &enragedWorld{placed: map[enragedKey]uint32{}, random: random}
	rules := &enragedhunt.Rewards{ReservationMs: 120000, BonusDraws: []int{0, 0, 0},
		BonusLoot:  []rewarddraw.Entry{{Codename: "ITEM_STONE", Quantity: 1, Weight: 1}},
		MinShareBP: 500, OrdinaryKeepPPM: []uint32{1000000, 750000, 500000},
		Seals: []enragedhunt.SealRank{
			{Sun: enragedhunt.SealDraw{Guaranteed: 1, ChancesPPM: []uint32{250000}}, Moon: enragedhunt.SealDraw{Guaranteed: 3}},
			{Sun: enragedhunt.SealDraw{ChancesPPM: []uint32{100000}}, Moon: enragedhunt.SealDraw{Guaranteed: 2, ChancesPPM: []uint32{250000}}},
			{Moon: enragedhunt.SealDraw{Guaranteed: 1, ChancesPPM: []uint32{500000}}},
		}}
	world.remember(rewardsTestDivision, rewardsTestGid, rules)
	got := world.killed(action.EnragedKill{Division: rewardsTestDivision, Gid: rewardsTestGid})
	want := []action.EnragedSealCount{{Sun: 2, Moon: 3}, {Sun: 0, Moon: 3}, {Sun: 0, Moon: 1}}
	if len(got.Seals) != 3 || got.Seals[0] != want[0] || got.Seals[1] != want[1] || got.Seals[2] != want[2] {
		t.Fatalf("seals = %+v, want %+v", got.Seals, want)
	}
	if got.MinShareBP != 500 || len(got.OrdinaryKeepPPM) != 3 || got.OrdinaryKeepPPM[2] != 500000 {
		t.Fatalf("share %d, ordinary %v", got.MinShareBP, got.OrdinaryKeepPPM)
	}
	rules.Seals = nil
	world.remember(rewardsTestDivision, rewardsTestPlainGid, rules)
	if plain := world.killed(action.EnragedKill{Division: rewardsTestDivision, Gid: rewardsTestPlainGid}); plain.Seals != nil {
		t.Fatalf("no seals rule answered seals %+v", plain.Seals)
	}
}

/*
================
TestEnragedRewardFilesNameShippedData

Every shipped file carries the owner's rewards block, and every item it
may hand out, its pools' models included, is a shipped item whose
quantity lands within the stacks one pick may drop.
================
*/
func TestEnragedRewardFilesNameShippedData(t *testing.T) {
	items := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	for _, name := range []string{servermission.DefaultFile, serverMissionDevFile, serverMissionEnragedLocalTestFile} {
		var config struct {
			Events []servermission.EventDef `json:"events"`
		}
		if err := json.Unmarshal(readMissionFile(t, name), &config); err != nil {
			t.Fatal(err)
		}
		found := false
		for _, def := range config.Events {
			if def.Kind != enragedhunt.Kind {
				continue
			}
			var params enragedhunt.Params
			if err := json.Unmarshal(def.Params, &params); err != nil {
				t.Fatal(err)
			}
			if params.Rewards == nil || len(params.Rewards.BonusDraws) != 3 {
				t.Fatalf("%s: the Enraged hunt ships without its ranked rewards", name)
			}
			checkShippedLoot(t, name, items, params.Rewards.BonusLoot, params.Rewards.Pools)
			found = true
		}
		if !found {
			t.Fatalf("%s: no Enraged hunt", name)
		}
	}
}
