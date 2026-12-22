/*
===========================================================================

pools_test.go - loot pools: one weighted entry, one model among many

A pool entry draws as one entry of its table, with its own weight, and
then hands out one model of the pool, uniformly, at the entry's
quantity (owner, 2026-12-22: the premium mounts and transports).

===========================================================================
*/
package treasurerush

import (
	"math/rand/v2"
	"strings"
	"testing"
)

// The pools these tests name.
const (
	testPoolMounts = "mounts"
	testPoolCarts  = "carts"
)

/*
================
poolRushParams

The nominal params with two pools, a mount pool of three models and a
cart pool of one, each an entry of the Silver table.
================
*/
func poolRushParams() Params {
	params := rushParams()
	params.Regions = append([]RegionParams(nil), testRegions...)
	params.Pools = map[string][]string{
		testPoolMounts: {"ITEM_MOUNT_A", "ITEM_MOUNT_B", "ITEM_MOUNT_C"},
		testPoolCarts:  {"ITEM_CART_A"},
	}
	params.Chests.Silver.Loot = append(append([]LootEntry(nil), params.Chests.Silver.Loot...),
		LootEntry{Pool: testPoolMounts, Quantity: 2, Weight: 5}, LootEntry{Pool: testPoolCarts, Quantity: 1, Weight: 5})
	return params
}

/*
================
TestRushPoolsValidate

The pooled params pass; every malformed pool or pool entry is refused.
================
*/
func TestRushPoolsValidate(t *testing.T) {
	handler := Handler{World: newMemoryWorld(rushParams())}
	if err := handler.Validate(defOf(t, poolRushParams())); err != nil {
		t.Fatalf("the pooled params: %v", err)
	}
	last := func(p *Params) *LootEntry { return &p.Chests.Silver.Loot[len(p.Chests.Silver.Loot)-1] }
	cases := map[string]struct {
		edit func(*Params)
		want string
	}{
		"codename and pool": {func(p *Params) { last(p).Codename = "ITEM_MOUNT_A" }, "a codename or a pool"},
		"neither":           {func(p *Params) { last(p).Pool = "" }, "a codename or a pool"},
		"unknown pool":      {func(p *Params) { last(p).Pool = "wagons" }, "no pool \"wagons\""},
		"empty pool":        {func(p *Params) { p.Pools[testPoolCarts] = nil }, "pools.carts holds 0"},
		"repeated model":    {func(p *Params) { p.Pools[testPoolMounts][1] = "ITEM_MOUNT_A" }, "names \"ITEM_MOUNT_A\" twice"},
		"empty model":       {func(p *Params) { p.Pools[testPoolMounts][1] = "" }, "names \"\" twice or empty"},
		"pool entry twice":  {func(p *Params) { last(p).Pool = testPoolMounts }, "twice or empty"},
		"unknown model":     {func(p *Params) { p.Pools[testPoolMounts][2] = "NOT_AN_ITEM" }, "pool mounts NOT_AN_ITEM: no such item"},
		"model over stack":  {func(p *Params) { last(p).Quantity = testStack + 1 }, "over its stack"},
	}
	for name, c := range cases {
		params := poolRushParams()
		params.Pools = map[string][]string{
			testPoolMounts: append([]string(nil), params.Pools[testPoolMounts]...),
			testPoolCarts:  append([]string(nil), params.Pools[testPoolCarts]...),
		}
		c.edit(&params)
		err := handler.Validate(defOf(t, params))
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: err = %v, want %q", name, err, c.want)
		}
	}
}

/*
================
TestRushPoolDrawsOneModelAtTheEntrysWeight

A pool weighs what its entry weighs, whatever its size (the three-model
and one-model pools come out equally often), its models come out
uniformly, and the model drawn carries the entry's quantity.
================
*/
func TestRushPoolDrawsOneModelAtTheEntrysWeight(t *testing.T) {
	params := poolRushParams()
	table := []LootEntry{{Codename: "ITEM_PLAIN", Quantity: 1, Weight: 10},
		{Pool: testPoolMounts, Quantity: 2, Weight: 5}, {Pool: testPoolCarts, Quantity: 1, Weight: 5}}
	random := rand.New(rand.NewPCG(5, 6))
	counts := map[string]int{}
	const chests = 60000
	for range chests {
		reward := drawContents(table, params.Pools, 1, random.IntN)[0]
		counts[reward.Codename]++
		if strings.HasPrefix(reward.Codename, "ITEM_MOUNT_") && reward.Quantity != 2 {
			t.Fatalf("a mount came %d at a time, want the entry's 2", reward.Quantity)
		}
	}
	mounts := counts["ITEM_MOUNT_A"] + counts["ITEM_MOUNT_B"] + counts["ITEM_MOUNT_C"]
	if share := float64(mounts) / chests; share < 0.24 || share > 0.26 {
		t.Fatalf("the mount pool came %.3f of the time, want its weight's 0.25", share)
	}
	if share := float64(counts["ITEM_CART_A"]) / chests; share < 0.24 || share > 0.26 {
		t.Fatalf("the one-model pool came %.3f of the time, want its weight's 0.25", share)
	}
	for _, model := range params.Pools[testPoolMounts] {
		if share := float64(counts[model]) / float64(mounts); share < 0.31 || share > 0.356 {
			t.Fatalf("%s came %.3f of the pool's draws, want a third", model, share)
		}
	}
	both := drawContents(table, params.Pools, 3, random.IntN)
	if len(both) != 3 {
		t.Fatalf("three draws from three entries gave %+v", both)
	}
}
