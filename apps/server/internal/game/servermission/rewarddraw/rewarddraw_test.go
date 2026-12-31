/*
===========================================================================

rewarddraw_test.go - the weighted reward draw and its table checks

A draw gives distinct entries by weight without replacement; a pool
weighs its entry's weight whatever its size and hands out one model,
uniformly, at the entry's quantity. A table and its pools are refused
when an entry names neither or both, an unknown pool, a name twice, or
an out-of-range quantity or weight.

===========================================================================
*/
package rewarddraw

import (
	"math/rand/v2"
	"strings"
	"testing"
)

const (
	testPoolMounts = "mounts"
	testPoolCarts  = "carts"
)

/*
================
testPools
================
*/
func testPools() map[string][]string {
	return map[string][]string{
		testPoolMounts: {"ITEM_MOUNT_A", "ITEM_MOUNT_B", "ITEM_MOUNT_C"},
		testPoolCarts:  {"ITEM_CART_A"},
	}
}

/*
================
TestDrawWeightedWithoutReplacement

One draw follows the weights (1:3 within a few percent); several draws
are distinct; drawing as many as the table holds gives it whole.
================
*/
func TestDrawWeightedWithoutReplacement(t *testing.T) {
	random := rand.New(rand.NewPCG(3, 4))
	table := []Entry{{Codename: "A", Quantity: 1, Weight: 1}, {Codename: "B", Quantity: 2, Weight: 3}}
	counts := map[string]int{}
	const draws = 40000
	for range draws {
		counts[Draw(table, nil, 1, random.IntN)[0].Codename]++
	}
	if share := float64(counts["B"]) / draws; share < 0.73 || share > 0.77 {
		t.Fatalf("B drawn %.3f of the time, want 0.75", share)
	}
	wide := []Entry{{Codename: "A", Quantity: 1, Weight: 5}, {Codename: "B", Quantity: 1, Weight: 1},
		{Codename: "C", Quantity: 4, Weight: 1}, {Codename: "D", Quantity: 1, Weight: 100}}
	for range 1000 {
		got := Draw(wide, nil, 3, random.IntN)
		seen := map[string]bool{}
		for _, reward := range got {
			if seen[reward.Codename] {
				t.Fatalf("one draw holds %s twice: %+v", reward.Codename, got)
			}
			seen[reward.Codename] = true
		}
		if len(got) != 3 {
			t.Fatalf("drew %d items, want 3", len(got))
		}
	}
	if all := Draw(wide, nil, 5, random.IntN); len(all) != 4 {
		t.Fatalf("five draws from four entries = %+v, want the four", all)
	}
}

/*
================
TestDrawPoolAtItsEntrysWeight

A pool weighs what its entry weighs, whatever its size, its models come
out uniformly, and the model drawn carries the entry's quantity.
================
*/
func TestDrawPoolAtItsEntrysWeight(t *testing.T) {
	pools := testPools()
	table := []Entry{{Codename: "ITEM_PLAIN", Quantity: 1, Weight: 10},
		{Pool: testPoolMounts, Quantity: 2, Weight: 5}, {Pool: testPoolCarts, Quantity: 1, Weight: 5}}
	random := rand.New(rand.NewPCG(5, 6))
	counts := map[string]int{}
	const draws = 60000
	for range draws {
		reward := Draw(table, pools, 1, random.IntN)[0]
		counts[reward.Codename]++
		if strings.HasPrefix(reward.Codename, "ITEM_MOUNT_") && reward.Quantity != 2 {
			t.Fatalf("a mount came %d at a time, want the entry's 2", reward.Quantity)
		}
	}
	mounts := counts["ITEM_MOUNT_A"] + counts["ITEM_MOUNT_B"] + counts["ITEM_MOUNT_C"]
	if share := float64(mounts) / draws; share < 0.24 || share > 0.26 {
		t.Fatalf("the mount pool came %.3f of the time, want its weight's 0.25", share)
	}
	if share := float64(counts["ITEM_CART_A"]) / draws; share < 0.24 || share > 0.26 {
		t.Fatalf("the one-model pool came %.3f of the time, want its weight's 0.25", share)
	}
	for _, model := range pools[testPoolMounts] {
		if share := float64(counts[model]) / float64(mounts); share < 0.31 || share > 0.356 {
			t.Fatalf("%s came %.3f of the pool's draws, want a third", model, share)
		}
	}
}

/*
================
TestValidateTableRefusals

Each malformed entry is refused with its path in the message; a sound
table passes.
================
*/
func TestValidateTableRefusals(t *testing.T) {
	pools := testPools()
	cases := map[string]Entry{
		"neither":      {Quantity: 1, Weight: 1},
		"both":         {Codename: "A", Pool: testPoolMounts, Quantity: 1, Weight: 1},
		"unknown pool": {Pool: "nope", Quantity: 1, Weight: 1},
		"zero weight":  {Codename: "A", Quantity: 1, Weight: 0},
		"zero qty":     {Codename: "A", Quantity: 0, Weight: 1},
		"huge qty":     {Codename: "A", Quantity: MaxQuantity + 1, Weight: 1},
		"huge weight":  {Codename: "A", Quantity: 1, Weight: MaxWeight + 1},
	}
	for name, entry := range cases {
		err := ValidateTable("x.loot", []Entry{entry}, pools)
		if err == nil || !strings.Contains(err.Error(), "x.loot[0]") {
			t.Fatalf("%s: got %v, want a refusal naming x.loot[0]", name, err)
		}
	}
	twice := []Entry{{Codename: "A", Quantity: 1, Weight: 1}, {Codename: "A", Quantity: 2, Weight: 1}}
	if err := ValidateTable("x.loot", twice, pools); err == nil {
		t.Fatal("an item named twice passed")
	}
	sound := []Entry{{Codename: "A", Quantity: 1, Weight: 1}, {Pool: testPoolMounts, Quantity: 1, Weight: 5}}
	if err := ValidateTable("x.loot", sound, pools); err != nil {
		t.Fatalf("a sound table was refused: %v", err)
	}
}

/*
================
TestValidatePoolsRefusals

Too many pools, an empty or oversized pool, a model twice or empty are
refused; the test pools pass.
================
*/
func TestValidatePoolsRefusals(t *testing.T) {
	if err := ValidatePools(testPools()); err != nil {
		t.Fatalf("sound pools refused: %v", err)
	}
	bad := []map[string][]string{
		{"empty": {}},
		{"twice": {"A", "A"}},
		{"blank": {""}},
		{"": {"A"}},
	}
	for _, pools := range bad {
		if err := ValidatePools(pools); err == nil {
			t.Fatalf("pools %v passed", pools)
		}
	}
	many := map[string][]string{}
	for i := range MaxPools + 1 {
		many[string(rune('a'+i))] = []string{"A"}
	}
	if err := ValidatePools(many); err == nil {
		t.Fatal("too many pools passed")
	}
	oversized := make([]string, MaxPoolItems+1)
	for i := range oversized {
		oversized[i] = "ITEM_" + string(rune('A'+i%26)) + string(rune('A'+i/26))
	}
	if err := ValidatePools(map[string][]string{"big": oversized}); err == nil {
		t.Fatal("an oversized pool passed")
	}
}
