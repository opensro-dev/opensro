/*
===========================================================================

rewards_test.go - the hunt's ranked rewards block

The owner's block passes and rides every spawn request in world units
and milliseconds; each malformed field, an unknown pool and an item the
world refuses are refused at validation; a hunt without the block sends
none.

===========================================================================
*/
package enragedhunt

import (
	"fmt"
	"strings"
	"testing"

	"opensro.online/server/internal/game/servermission/rewarddraw"
)

const (
	// testBadItem is an item the memory world refuses.
	testBadItem = "ITEM_REFUSED"
	// testMountPool names the test's mount pool.
	testMountPool = "premiumMounts"
)

/*
================
testRewards

The owner's block (2026-12-22) over test items.
================
*/
func testRewards() *RewardsParams {
	return &RewardsParams{
		Eligibility:        EligibilityParams{PartyTenureSeconds: 60, RangeMetres: 100, DeadGraceSeconds: 120},
		ReservationSeconds: 120,
		BonusDraws:         []int{3, 2, 1},
		Pools:              map[string][]string{testMountPool: {"ITEM_MOUNT_A", "ITEM_MOUNT_B"}},
		BonusLoot: []rewarddraw.Entry{
			{Pool: testMountPool, Quantity: 1, Weight: 25},
			{Codename: "ITEM_STONE", Quantity: 1, Weight: 20},
			{Codename: "ITEM_BOX", Quantity: 2, Weight: 10},
		},
		MinDamagePercent: 5,
		Seals: []SealRankParams{
			{Sun: SealDrawParams{Guaranteed: 1, ChancesPercent: []float64{25}}, Moon: SealDrawParams{Guaranteed: 3}},
			{Sun: SealDrawParams{ChancesPercent: []float64{10}}, Moon: SealDrawParams{Guaranteed: 2, ChancesPercent: []float64{25}}},
			{Moon: SealDrawParams{Guaranteed: 1, ChancesPercent: []float64{50}}},
		},
		OrdinaryLootPercent: []float64{100, 75, 50},
		HonorPoints:         []int64{6, 4, 2},

		HonorMinDamagePercent: 1,
		HonorMinHealPercent:   5,
	}
}

/*
================
TestRewardsValidate
================
*/
func TestRewardsValidate(t *testing.T) {
	world := newMemoryWorld(t)
	sound := huntParams()
	sound.Rewards = testRewards()
	if err := (Handler{World: world}).Validate(huntDef(t, sound)); err != nil {
		t.Fatalf("the owner's rewards were refused: %v", err)
	}
	cases := []struct {
		name   string
		edit   func(*RewardsParams)
		reason string
	}{
		{"no rank", func(r *RewardsParams) { r.BonusDraws = nil }, "rewards.bonusDraws"},
		{"nine ranks", func(r *RewardsParams) { r.BonusDraws = []int{1, 1, 1, 1, 1, 1, 1, 1, 1} }, "rewards.bonusDraws"},
		{"negative draws", func(r *RewardsParams) { r.BonusDraws = []int{3, -1} }, "rewards.bonusDraws"},
		{"more draws than entries", func(r *RewardsParams) { r.BonusDraws = []int{4} }, "rewards.bonusDraws"},
		{"zero range", func(r *RewardsParams) { r.Eligibility.RangeMetres = 0 }, "rewards.eligibility.rangeMetres"},
		{"negative tenure", func(r *RewardsParams) { r.Eligibility.PartyTenureSeconds = -1 }, "rewards.eligibility.partyTenureSeconds"},
		{"long grace", func(r *RewardsParams) { r.Eligibility.DeadGraceSeconds = 3601 }, "rewards.eligibility.deadGraceSeconds"},
		{"no reservation", func(r *RewardsParams) { r.ReservationSeconds = 0 }, "rewards.reservationSeconds"},
		{"reservation past the decay", func(r *RewardsParams) { r.ReservationSeconds = 181 }, "rewards.reservationSeconds"},
		{"empty table", func(r *RewardsParams) { r.BonusLoot, r.BonusDraws = nil, []int{0} }, "rewards.bonusLoot"},
		{"unknown pool", func(r *RewardsParams) { r.BonusLoot[0].Pool = "nope" }, "names no pool"},
		{"zero weight", func(r *RewardsParams) { r.BonusLoot[1].Weight = 0 }, "rewards.bonusLoot[1]"},
		{"refused item", func(r *RewardsParams) { r.BonusLoot[2].Codename = testBadItem }, testBadItem},
		{"refused pool model", func(r *RewardsParams) { r.Pools[testMountPool] = []string{testBadItem} }, testBadItem},
		{"negative share", func(r *RewardsParams) { r.MinDamagePercent = -0.01 }, "rewards.minDamagePercent"},
		{"share past all", func(r *RewardsParams) { r.MinDamagePercent = 100.01 }, "rewards.minDamagePercent"},
		{"seals for two ranks", func(r *RewardsParams) { r.Seals = r.Seals[:2] }, "rewards.seals"},
		{"negative guarantee", func(r *RewardsParams) { r.Seals[1].Moon.Guaranteed = -1 }, "rewards.seals[1].moon.guaranteed"},
		{"many guarantees", func(r *RewardsParams) { r.Seals[0].Sun.Guaranteed = maxGuaranteedSeals + 1 }, "rewards.seals[0].sun.guaranteed"},
		{"chance past all", func(r *RewardsParams) { r.Seals[0].Sun.ChancesPercent = []float64{100.5} }, "rewards.seals[0].sun.chancesPercent[0]"},
		{"negative chance", func(r *RewardsParams) { r.Seals[2].Moon.ChancesPercent = []float64{-1} }, "rewards.seals[2].moon.chancesPercent[0]"},
		{"many chances", func(r *RewardsParams) { r.Seals[2].Moon.ChancesPercent = make([]float64, maxSealChances+1) }, "rewards.seals[2].moon.chancesPercent"},
		{"ordinary for two ranks", func(r *RewardsParams) { r.OrdinaryLootPercent = r.OrdinaryLootPercent[:2] }, "rewards.ordinaryLootPercent"},
		{"rank one thinned", func(r *RewardsParams) { r.OrdinaryLootPercent[0] = 90 }, "rewards.ordinaryLootPercent[0]"},
		{"ordinary past all", func(r *RewardsParams) { r.OrdinaryLootPercent[2] = 101 }, "rewards.ordinaryLootPercent[2]"},
		{"honor for two ranks", func(r *RewardsParams) { r.HonorPoints = r.HonorPoints[:2] }, "rewards.honorPoints"},
		{"negative honor", func(r *RewardsParams) { r.HonorPoints[1] = -1 }, "rewards.honorPoints[1]"},
		{"honor past the bound", func(r *RewardsParams) { r.HonorPoints[0] = maxRankHonorPoints + 1 }, "rewards.honorPoints[0]"},
		{"honor without a minimum", func(r *RewardsParams) { r.HonorMinDamagePercent = 0 }, "rewards.honorMinDamagePercent"},
		{"honor minimum past all", func(r *RewardsParams) { r.HonorMinDamagePercent = 100.5 }, "rewards.honorMinDamagePercent"},
		{"honor without a healing minimum", func(r *RewardsParams) { r.HonorMinHealPercent = 0 }, "rewards.honorMinHealPercent"},
		{"healing minimum past all", func(r *RewardsParams) { r.HonorMinHealPercent = 100.5 }, "rewards.honorMinHealPercent"},
	}
	for _, c := range cases {
		params := huntParams()
		params.Rewards = testRewards()
		c.edit(params.Rewards)
		err := Handler{World: world}.Validate(huntDef(t, params))
		if err == nil || !strings.Contains(err.Error(), c.reason) {
			t.Errorf("%s: err = %v, want %q", c.name, err, c.reason)
		}
	}
}

/*
================
TestRewardsRideTheSpawnRequest

Every unique the hunt raises carries the resolved rules; a hunt without
the block raises uniques with none (today's native rewards).
================
*/
func TestRewardsRideTheSpawnRequest(t *testing.T) {
	params := huntParams()
	params.Rewards = testRewards()
	h := newHarnessOf(t, 1, params)
	h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	if len(h.world.requests) == 0 {
		t.Fatal("no unique was raised")
	}
	for _, request := range h.world.requests {
		rules := request.Rewards
		if rules == nil || rules.TenureMs != 60000 || rules.RangeUnits != 1000 || rules.DeadGraceMs != 120000 ||
			rules.ReservationMs != 120000 || fmt.Sprint(rules.BonusDraws) != "[3 2 1]" || len(rules.BonusLoot) != 3 ||
			len(rules.Pools[testMountPool]) != 2 {
			t.Fatalf("spawn request rewards = %+v", rules)
		}
		if rules.MinShareBP != 500 || fmt.Sprint(rules.OrdinaryKeepPPM) != "[1000000 750000 500000]" ||
			fmt.Sprint(rules.Seals) != "[{{1 [250000]} {3 []}} {{0 [100000]} {2 [250000]}} {{0 []} {1 [500000]}}]" {
			t.Fatalf("spawn request ranked rules = share %d, ordinary %v, seals %v", rules.MinShareBP, rules.OrdinaryKeepPPM, rules.Seals)
		}
		if fmt.Sprint(rules.HonorPoints) != "[6 4 2]" || rules.HonorMinShareBP != 100 || rules.HonorMinHealBP != 500 {
			t.Fatalf("spawn request honor = %v from %d or %d healed, want [6 4 2] from 100 or 500", rules.HonorPoints, rules.HonorMinShareBP, rules.HonorMinHealBP)
		}
	}
	plain := newHarness(t, 1)
	plain.startHunt(divisionA, t0)
	plain.run(divisionA, t0+tickMs, t0+2*tickMs)
	for _, request := range plain.world.requests {
		if request.Rewards != nil {
			t.Fatalf("a hunt without rewards sent %+v", request.Rewards)
		}
	}
}
