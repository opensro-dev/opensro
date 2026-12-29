/*
===========================================================================

craftgoods_test.go - the crafting material on the shipped shop tabs (#4575)

===========================================================================
*/
package commerce

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
)

// craftStoneRefs adds the later client's stone to the shipped items, as the
// build does with the setting on.
type craftStoneRefs struct{ enterworld.ItemRefSource }

/*
================
craftStoneRefs.ItemRefByCodename
================
*/
func (r craftStoneRefs) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if codename == craftStoneCodename {
		return &enterworld.ItemRef{RefObjID: 400_001, Codename: codename, TypeIDs: [4]int64{3, 3, 11, 12},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 5000})}, true
	}
	return r.ItemRefSource.ItemRefByCodename(codename)
}

/*
================
TestCraftGoodsFollowTheSwitch

Off keeps every native tab; on adds the stone once to each teaching shop.
================
*/
func TestCraftGoodsFollowTheSwitch(t *testing.T) {
	c, refs := shippedCatalog(t)
	t.Setenv(alchemy.EnvCrafting, "off")
	if goods, err := CraftGoodsFromEnv(); err != nil || goods != nil {
		t.Fatalf("off lists %+v, %v", goods, err)
	}
	t.Setenv(alchemy.EnvCrafting, "on")
	goods, err := CraftGoodsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	native := map[string]int{}
	for _, tab := range craftStoneTabs {
		native[tab] = len(c.Tabs[c.tabIDs[tab]])
	}
	if err := c.AddExtraGoods(goods, craftStoneRefs{refs}); err != nil {
		t.Fatal(err)
	}
	for _, tab := range craftStoneTabs {
		offers := c.Tabs[c.tabIDs[tab]]
		last := offers[len(offers)-1]
		if native[tab] == 0 || len(offers) != native[tab]+1 || last.Ref.Codename != craftStoneCodename || last.Price != 10_000 || last.Currency != PaymentGold {
			t.Fatalf("%s: %d offers after %d, last %+v", tab, len(offers), native[tab], last)
		}
	}
}
