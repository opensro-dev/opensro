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

// craftStoneRefs adds the later client's stones to the shipped items, as the
// build does with the settings on.
type craftStoneRefs struct{ enterworld.ItemRefSource }

/*
================
craftStoneRefs.ItemRefByCodename
================
*/
func (r craftStoneRefs) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if codename == craftStoneCodename || codename == dismantlerCodename {
		return &enterworld.ItemRef{RefObjID: 400_001, Codename: codename, TypeIDs: [4]int64{3, 3, 11, 12},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 5000})}, true
	}
	return r.ItemRefSource.ItemRefByCodename(codename)
}

/*
================
TestCraftGoodsFollowTheirSwitches

Off keeps every native tab; each setting adds its stone once to each shop.
================
*/
func TestCraftGoodsFollowTheirSwitches(t *testing.T) {
	t.Setenv(alchemy.EnvCrafting, "off")
	t.Setenv(alchemy.EnvJobEquipment, "off")
	if goods, err := CraftGoodsFromEnv(); err != nil || goods != nil {
		t.Fatalf("off lists %+v, %v", goods, err)
	}
	for _, sale := range []struct {
		setting, codename string
		price             uint64
	}{
		{alchemy.EnvCrafting, craftStoneCodename, 10_000},
		{alchemy.EnvJobEquipment, dismantlerCodename, 3_000_000},
	} {
		t.Run(sale.setting, func(t *testing.T) {
			t.Setenv(sale.setting, "on")
			checkCraftGoods(t, sale.codename, sale.price)
		})
	}
}

/*
================
checkCraftGoods

Each of the four tabs ends with codename at price, after its native goods.
================
*/
func checkCraftGoods(t *testing.T, codename string, price uint64) {
	t.Helper()
	c, refs := shippedCatalog(t)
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
		if native[tab] == 0 || len(offers) != native[tab]+1 || last.Ref.Codename != codename || last.Price != price || last.Currency != PaymentGold {
			t.Fatalf("%s: %d offers after %d, last %+v", tab, len(offers), native[tab], last)
		}
	}
}
