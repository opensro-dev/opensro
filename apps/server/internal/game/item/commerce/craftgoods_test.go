/*
===========================================================================

craftgoods_test.go - the crafting material and the siege goods on the
shipped shop tabs (#4575, #4982)

===========================================================================
*/
package commerce

import (
	"fmt"
	"slices"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
)

// laterTabID is an id no shipped tab has.
const laterTabID int32 = 1 << 20

// craftStoneRefs adds the later client's stones to the shipped items, as the
// build does with the settings on.
type craftStoneRefs struct{ enterworld.ItemRefSource }

/*
================
craftStoneRefs.ItemRefByCodename
================
*/
func (r craftStoneRefs) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if slices.Contains([]string{craftStoneCodename, dismantlerCodename}, codename) ||
		slices.Contains(siegeRecipeGoods, codename) || slices.Contains(siegeMaterials, codename) {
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
	t.Setenv(alchemy.EnvSiegeEngines, "off")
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

/*
================
TestSiegeGoodsFollowTheirSwitch

The official ends with the two recipe scrolls and the guild shops with the
five materials, and no other tab changes. Hotan's official, which comes with
its fortress, sells the same once its tab is there.
================
*/
func TestSiegeGoodsFollowTheirSwitch(t *testing.T) {
	for _, hotan := range []bool{false, true} {
		t.Run(fmt.Sprintf("hotan %t", hotan), func(t *testing.T) { checkSiegeGoods(t, hotan) })
	}
}

/*
================
checkSiegeGoods
================
*/
func checkSiegeGoods(t *testing.T, hotan bool) {
	t.Helper()
	t.Setenv(alchemy.EnvCrafting, "off")
	t.Setenv(alchemy.EnvJobEquipment, "off")
	t.Setenv(alchemy.EnvSiegeEngines, "on")
	c, refs := shippedCatalog(t)
	if hotan {
		c.tabIDs[hotanSiegeRecipeTab[0]] = laterTabID
		c.Tabs[laterTabID] = slices.Clone(c.Tabs[c.tabIDs[siegeRecipeTab[0]]])
	}
	native := map[string]int{}
	for tab, id := range c.tabIDs {
		native[tab] = len(c.Tabs[id])
	}
	goods, err := CraftGoodsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if err := c.AddExtraGoods(goods, craftStoneRefs{refs}); err != nil {
		t.Fatal(err)
	}
	for tab, id := range c.tabIDs {
		var want []string
		price := uint64(20_000)
		switch {
		case tab == siegeRecipeTab[0], tab == hotanSiegeRecipeTab[0]:
			want, price = siegeRecipeGoods, 500_000
		case slices.Contains(siegeMaterialTabs, tab):
			want = siegeMaterials
		}
		added := c.Tabs[id][native[tab]:]
		if len(added) != len(want) || (want != nil && native[tab] == 0) {
			t.Fatalf("%s: %d new offers after %d, want %d", tab, len(added), native[tab], len(want))
		}
		for i, offer := range added {
			if offer.Ref.Codename != want[i] || offer.Price != price || offer.Currency != PaymentGold {
				t.Fatalf("%s sells %+v, want %s for %d gold", tab, offer, want[i], price)
			}
		}
	}
}
