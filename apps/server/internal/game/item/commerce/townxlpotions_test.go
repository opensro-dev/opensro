/*
===========================================================================

townxlpotions_test.go - the town X-Large potions switch (port-only, not native)

===========================================================================
*/
package commerce

import (
	"reflect"
	"strings"
	"testing"
)

/*
================
TestTownXLPotionsFromEnv

Unset is the owner's default-on; only an off value restores the native
shops, and anything else names the setting.
================
*/
func TestTownXLPotionsFromEnv(t *testing.T) {
	for value, want := range map[string]bool{
		"": true, "on": true, "ON": true, "1": true, "true": true,
		"off": false, "OFF": false, "0": false, "false": false,
	} {
		t.Setenv(EnvTownXLPotions, value)
		on, err := TownXLPotionsFromEnv()
		if err != nil || on != want {
			t.Fatalf("%q = %v, %v; want %v", value, on, err, want)
		}
	}
	t.Setenv(EnvTownXLPotions, "banana")
	if _, err := TownXLPotionsFromEnv(); err == nil || !strings.Contains(err.Error(), EnvTownXLPotions) {
		t.Fatalf("bad switch accepted (%v)", err)
	}
}

/*
================
TestTownXLPotionGoodsFromEnv

On, the goods are the X-Large pair on every non-Hotan potion tab at
Hotan's native price and Jangan's large pill; off, there are none.
================
*/
func TestTownXLPotionGoodsFromEnv(t *testing.T) {
	t.Setenv(EnvTownXLPotions, "on")
	goods, err := TownXLPotionGoodsFromEnv()
	want := []ExtraGood{
		{Tab: "STORE_CH_POTION_TAB1", Codename: "ITEM_ETC_HP_POTION_05", Price: 900},
		{Tab: "STORE_CH_POTION_TAB1", Codename: "ITEM_ETC_MP_POTION_05", Price: 900},
		{Tab: "STORE_WC_POTION_TAB1", Codename: "ITEM_ETC_HP_POTION_05", Price: 900},
		{Tab: "STORE_WC_POTION_TAB1", Codename: "ITEM_ETC_MP_POTION_05", Price: 900},
		{Tab: "STORE_EU_POTION_TAB1", Codename: "ITEM_ETC_HP_POTION_05", Price: 900},
		{Tab: "STORE_EU_POTION_TAB1", Codename: "ITEM_ETC_MP_POTION_05", Price: 900},
		{Tab: "STORE_CA_POTION_TAB1", Codename: "ITEM_ETC_HP_POTION_05", Price: 900},
		{Tab: "STORE_CA_POTION_TAB1", Codename: "ITEM_ETC_MP_POTION_05", Price: 900},
		{Tab: "STORE_CH_POTION_TAB1", Codename: "ITEM_ETC_CURE_ALL_03", Price: 150},
	}
	if err != nil || !reflect.DeepEqual(goods, want) {
		t.Fatalf("on = %+v, %v", goods, err)
	}
	t.Setenv(EnvTownXLPotions, "off")
	if goods, err := TownXLPotionGoodsFromEnv(); err != nil || goods != nil {
		t.Fatalf("off = %+v, %v; want the native stock", goods, err)
	}
}

/*
================
TestTownPotionTabsSellXLPotionsUnlessOff

Against the shipped data: with the switch on, each non-Hotan potion tab
gains the X-Large pair at 900 in its next free slots; Hotan's tab stays
at its authored twelve (already stocks the pair). Jangan's tab gains the
large pill after them. Off, every tab is exactly the authored stock.
================
*/
func TestTownPotionTabsSellXLPotionsUnlessOff(t *testing.T) {
	nativeCounts := map[string]int{
		"STORE_CH_POTION_TAB1": 8,
		"STORE_WC_POTION_TAB1": 10,
		"STORE_KT_POTION_TAB1": 12,
		"STORE_EU_POTION_TAB1": 8,
		"STORE_CA_POTION_TAB1": 10,
	}
	for _, off := range []bool{false, true} {
		c, refs := shippedCatalog(t)
		t.Setenv(EnvTownXLPotions, map[bool]string{false: "on", true: "off"}[off])
		goods, err := TownXLPotionGoodsFromEnv()
		if err != nil {
			t.Fatal(err)
		}
		if err := c.AddExtraGoods(goods, refs); err != nil {
			t.Fatal(err)
		}
		for tab, native := range nativeCounts {
			offers := c.Tabs[c.tabIDs[tab]]
			byCode := map[string]Offer{}
			for _, offer := range offers {
				if offer.Ref != nil {
					byCode[offer.Ref.Codename] = offer
				}
			}
			_, hpOK := byCode["ITEM_ETC_HP_POTION_05"]
			_, mpOK := byCode["ITEM_ETC_MP_POTION_05"]
			if tab == "STORE_KT_POTION_TAB1" {
				if !hpOK || !mpOK || len(offers) != native {
					t.Fatalf("%s off=%v: tab = %d offers, HP %v, MP %v; want Hotan's authored %d with XL",
						tab, off, len(offers), hpOK, mpOK, native)
				}
				continue
			}
			if off {
				if hpOK || mpOK || len(offers) != native {
					t.Fatalf("%s off: tab = %d offers, HP %v, MP %v; want the authored %d",
						tab, len(offers), hpOK, mpOK, native)
				}
				continue
			}
			added := 2
			if tab == janganPillTab {
				added = 3
				if pill := byCode[largePill]; pill.Price != largePillPrice || int(pill.Slot) != native+2 {
					t.Fatalf("%s on: large pill %+v; want %d gold at slot %d", tab, pill, largePillPrice, native+2)
				}
			}
			if !hpOK || !mpOK || len(offers) != native+added {
				t.Fatalf("%s on: tab = %d offers, HP %v, MP %v; want the authored %d plus %d",
					tab, len(offers), hpOK, mpOK, native, added)
			}
			hp, mp := byCode["ITEM_ETC_HP_POTION_05"], byCode["ITEM_ETC_MP_POTION_05"]
			if hp.Price != 900 || mp.Price != 900 || int(hp.Slot) != native || int(mp.Slot) != native+1 {
				t.Fatalf("%s on: HP %+v, MP %+v; want 900 gold at slots %d and %d",
					tab, hp, mp, native, native+1)
			}
		}
	}
}
