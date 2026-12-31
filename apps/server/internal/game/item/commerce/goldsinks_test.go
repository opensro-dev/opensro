/*
===========================================================================

goldsinks_test.go - the gold sinks' setting, prices and shelves

===========================================================================
*/
package commerce

import (
	"slices"
	"strings"
	"testing"
)

// goldSinkTestHour is a round hour's gold so the prices read plainly.
const goldSinkTestHour = 20_000_000

/*
================
TestGoldSinkHourParses

Off sells nothing; a whole hour's gold turns the goods on; anything
else, or an hour whose dearest good overflows an offer price, refuses.
================
*/
func TestGoldSinkHourParses(t *testing.T) {
	for text, want := range map[string]uint64{"": 0, "off": 0, "0": 0, "20000000": goldSinkTestHour, " 1 ": 1} {
		if hour, err := parseGoldSinkHour(text); err != nil || hour != want {
			t.Fatalf("%q: %d, %v; want %d", text, hour, err, want)
		}
	}
	for _, bad := range []string{"on", "-5", "1.5", "20M", "5000000000"} {
		if _, err := parseGoldSinkHour(bad); err == nil {
			t.Fatalf("%q was accepted", bad)
		}
	}
}

/*
================
TestGoldSinkGoodsPriceInHours

Each good costs its hours times the hour's gold: Immortal 1 at 0.05 h,
Astral 8 at a full hour (twice Immortal 8), a +1000 potion at 0.05 h,
the 100% resurrection scroll at 0.1 h. The stones and runes go on the
stone tab given, the potions and resurrection scrolls on every
herbalist's tab, the scrolls only where the data holds them; switched
off there are none.
================
*/
func TestGoldSinkGoodsPriceInHours(t *testing.T) {
	if goods := goldSinkGoods(0, janganMagicStonesTab); goods != nil {
		t.Fatalf("off sells %+v", goods)
	}
	goods := goldSinkGoods(goldSinkTestHour, janganMagicStonesTab)
	price := map[string]uint64{}
	herbalists := map[string]int{}
	for _, good := range goods {
		if good.Currency != 0 || good.Price == 0 {
			t.Fatalf("%+v is not a gold offer", good)
		}
		if good.Codename == "ITEM_MALL_HP_INC_1000_POTION" {
			herbalists[good.Tab]++
			continue
		}
		herbalist := slices.Contains(goldSinkHerbalistTabs, good.Tab)
		if good.Tab != janganMagicStonesTab && !herbalist {
			t.Fatalf("%s on %s, want the stone tab or a herbalist", good.Codename, good.Tab)
		}
		if strings.Contains(good.Codename, "RESURRECTION") != good.IfHeld {
			t.Fatalf("%s IfHeld = %v, want only the resurrection scrolls held-only", good.Codename, good.IfHeld)
		}
		if strings.Contains(good.Codename, "RUNE_SEAL") {
			t.Fatalf("%s is on sale, and nothing in the port uses it", good.Codename)
		}
		price[good.Codename] = good.Price
	}
	for codename, want := range map[string]uint64{
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_01": 1_000_000,
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_08": 10_000_000,
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_08":    goldSinkTestHour,
		"ITEM_MALL_RESURRECTION_100P_SCROLL":       2_000_000,
	} {
		if price[codename] != want {
			t.Fatalf("%s costs %d, want %d", codename, price[codename], want)
		}
	}
	if len(herbalists) != len(goldSinkHerbalistTabs) {
		t.Fatalf("the +1000 HP potion sells at %v, want every herbalist", herbalists)
	}
	if GoldSinkPrice(goldSinkTestHour, "ITEM_MALL_HP_INC_1000_POTION") != 1_000_000 || GoldSinkPrice(goldSinkTestHour, "ITEM_ETC_ALL_POTION_01") != 0 {
		t.Fatal("GoldSinkPrice does not read the goods' table")
	}
}

/*
================
TestExtraGoodsCarryTheGoldSinks

Through the environment: the switch off leaves the extra goods as they
were; on, the stones join the regrouped stone tab under the default
list, and the smith's tab under an operator's own list.
================
*/
func TestExtraGoodsCarryTheGoldSinks(t *testing.T) {
	t.Setenv(EnvShopExtraGoods, "on")
	t.Setenv(EnvJanganAlchemyShop, "on")
	t.Setenv(EnvShopGoldSinks, "off")
	before, err := ExtraGoodsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv(EnvShopGoldSinks, "20000000")
	after, err := ExtraGoodsFromEnv()
	if err != nil || len(after) != len(before)+len(goldSinkGoods(goldSinkTestHour, janganMagicStonesTab)) {
		t.Fatalf("on: %d goods, %v; want %d more than off's %d", len(after), err,
			len(goldSinkGoods(goldSinkTestHour, janganMagicStonesTab)), len(before))
	}
	if !extraGoodsSell(after, janganMagicStonesTab, "ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01") {
		t.Fatal("the default list's gold sinks are not on the regrouped stone tab")
	}
	t.Setenv(EnvShopExtraGoods, "STORE_CH_POTION_TAB1:ITEM_ETC_ALL_POTION_01:100")
	own, err := ExtraGoodsFromEnv()
	if err != nil || !extraGoodsSell(own, janganSmithTab, "ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01") {
		t.Fatalf("an operator list's gold sinks are not at the smith: %v", err)
	}
	t.Setenv(EnvShopGoldSinks, "on")
	if _, err := ExtraGoodsFromEnv(); err == nil {
		t.Fatal("a malformed hour did not stop the goods")
	}
}

/*
================
extraGoodsSell
================
*/
func extraGoodsSell(goods []ExtraGood, tab, codename string) bool {
	for _, good := range goods {
		if good.Tab == tab && good.Codename == codename {
			return true
		}
	}
	return false
}
