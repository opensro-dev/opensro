/*
===========================================================================

honorgoods_test.go - the earned goods' prices, switch and shelf

===========================================================================
*/
package commerce

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/inventory"
)

// honorGoodsTestHour is a round hour's gold so the pet price reads plainly.
const honorGoodsTestHour = 20_000_000

// honorGoodsTestPetGold is four of those hours.
const honorGoodsTestPetGold = 80_000_000

// The test shelf: Jangan's honor tab, a good sold for honor alone and
// a pet, both in the retail data.
const (
	honorGoodsTestTab  = "STORE_CH_HONOR_TAB2"
	honorGoodsTestCard = "ITEM_MALL_GACHA_CARD"
	honorGoodsTestPet  = "ITEM_COS_P_BEAR_SCROLL"
	// honorGoodsTestStack is a card stack for the grant test.
	honorGoodsTestStack = 50
)

/*
================
TestHonorEarnGoodsPrices

Every honor tab gets every good, each bound and listed only where the
data holds it: the draws, tickets and boosters for honor alone, the
pets for 30 honor plus four hours of gold.
================
*/
func TestHonorEarnGoodsPrices(t *testing.T) {
	goods := HonorEarnGoods(honorGoodsTestHour, false, false, false)
	perTab := len(honorOnlyGoods) + len(honorPets) + len(honorUtilityGoods()) + len(honorStones)
	if len(goods) != len(nasrunShopTabs)*perTab {
		t.Fatalf("%d goods, want %d per tab on %d tabs", len(goods), perTab, len(nasrunShopTabs))
	}
	want := map[string]uint64{
		"ITEM_MALL_GACHA_CARD":                          honorGachaCardPrice,
		"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS":        honorGoldPlusPremiumPrice,
		"ITEM_MALL_200_SKILL_EXP_SCROLL_2TIME":          2 * honorBooster200Price,
		"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W":         honorGoldTicketPrice,
		"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_4W":   30,
		"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_4W": 15,
		"ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_1D":   2,
		"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_1D": 1,
		"ITEM_MALL_EQUIP_TRANSGENDER_1":                 honorGenderToolPrice,
		"ITEM_MALL_EQUIP_TRANSGENDER_4":                 honorGenderToolPrice + 3,
	}
	for _, good := range goods {
		if !good.CharacterBound || !good.IfHeld {
			t.Fatalf("%+v is not bound and data-gated", good)
		}
		if good.Currency == PaymentGold && strings.Contains(good.Codename, "MAGICSTONE") {
			continue // TestHonorEarnGoodsSellTheDegree9Stones
		}
		if good.HonorPrice == honorUtilityPrice {
			continue // TestHonorEarnGoodsSellTheUtilityPets
		}
		if good.Currency == PaymentGold {
			if good.Price != honorGoodsTestPetGold || good.HonorPrice != honorPetPrice {
				t.Fatalf("pet %+v, want %d gold and %d honor", good, honorGoodsTestPetGold, honorPetPrice)
			}
			continue
		}
		if good.Currency != PaymentHonor || good.HonorPrice != 0 {
			t.Fatalf("%+v is not an honor-only good", good)
		}
		if price, pinned := want[good.Codename]; pinned && good.Price != price {
			t.Fatalf("%s costs %d honor, want %d", good.Codename, good.Price, price)
		}
	}
}

/*
================
TestHonorEarnGoodsSwitch

Off lists nothing. On needs Activity Honor and the gold sink hour, and
refuses an hour whose pets overflow an offer; with both it lists.
================
*/
func TestHonorEarnGoodsSwitch(t *testing.T) {
	t.Setenv(EnvHonorEarnGoods, "")
	t.Setenv(honor.EnvEnabled, "on")
	t.Setenv(EnvShopGoldSinks, "20000000")
	if goods, err := HonorEarnGoodsFromEnv(); goods != nil || err != nil {
		t.Fatalf("unset: %d goods, %v", len(goods), err)
	}
	t.Setenv(EnvHonorEarnGoods, "on")
	if goods, err := HonorEarnGoodsFromEnv(); len(goods) == 0 || err != nil {
		t.Fatalf("on: %d goods, %v", len(goods), err)
	}
	t.Setenv(EnvShopGoldSinks, "2000000000")
	if _, err := HonorEarnGoodsFromEnv(); err == nil || !strings.Contains(err.Error(), "overflows") {
		t.Fatalf("overflowing hour: %v", err)
	}
	t.Setenv(EnvShopGoldSinks, "off")
	if _, err := HonorEarnGoodsFromEnv(); err == nil || !strings.Contains(err.Error(), EnvShopGoldSinks) {
		t.Fatalf("no hour: %v", err)
	}
	t.Setenv(EnvShopGoldSinks, "20000000")
	t.Setenv(honor.EnvEnabled, "off")
	if _, err := HonorEarnGoodsFromEnv(); err == nil || !strings.Contains(err.Error(), honor.EnvEnabled) {
		t.Fatalf("no honor: %v", err)
	}
}

/*
================
TestEarnedGoodsShelfBoundAndHeld

On the retail data's honor tab, every earned good the data holds lands
after the authored stock with its honor row and the bound mark; the
goods it lacks (the later boosters and fellow pets) are left out
instead of refusing; an ordinary missing good still refuses.
================
*/
func TestEarnedGoodsShelfBoundAndHeld(t *testing.T) {
	c, refs := shippedCatalog(t)
	tab := c.tabIDs[honorGoodsTestTab]
	authored := len(c.Tabs[tab])
	goods := honorEarnTabGoods(honorGoodsTestTab, honorGoodsTestHour, false)
	held := 0
	for _, good := range goods {
		if itemHeld(refs, good.Codename) {
			held++
		}
	}
	if held == 0 || held == len(goods) {
		t.Fatalf("%d of %d goods held: the test needs some held and some not", held, len(goods))
	}
	if err := c.AddExtraGoods(goods, refs); err != nil {
		t.Fatal(err)
	}
	added := c.Tabs[tab][authored:]
	if len(added) != held {
		t.Fatalf("%d goods landed, want the %d held", len(added), held)
	}
	for _, offer := range added {
		if !offer.CharacterBound || offer.HonorAmount() == 0 {
			t.Fatalf("%s: %+v is not a bound honor good", offer.Ref.Codename, offer)
		}
		if offer.Ref.Codename == honorGoodsTestCard && (offer.Currency != PaymentHonor || offer.Price != honorGachaCardPrice) {
			t.Fatalf("card offer %+v", offer)
		}
		if offer.Ref.Codename == honorGoodsTestPet && (offer.Price != honorGoodsTestPetGold || offer.HonorPrice != honorPetPrice) {
			t.Fatalf("pet offer %+v", offer)
		}
	}
	missing := []ExtraGood{{Tab: honorGoodsTestTab, Codename: "ITEM_NOT_IN_DATA", Price: 1}}
	if err := c.AddExtraGoods(missing, refs); err == nil {
		t.Fatal("an ordinary good the data lacks was accepted")
	}
}

/*
================
TestGrantPackageStampsCharacterBound

A bound delivery marks every item it grants; an unmarked one marks none.
================
*/
func TestGrantPackageStampsCharacterBound(t *testing.T) {
	ref := &enterworld.ItemRef{RefObjID: 101, Codename: honorGoodsTestCard, TypeIDs: [4]int64{3, 3, 14, 1}}
	contents := []Content{{Ref: ref, Stack: honorGoodsTestStack}}
	for _, bound := range []bool{true, false} {
		inv := inventory.New(nil, 40)
		if _, err := GrantPackage(inv, contents, 3, 27, GrantMarks{CharacterBound: bound}); err != nil {
			t.Fatal(err)
		}
		for _, item := range inv.Items() {
			if item.CharacterBound != bound {
				t.Fatalf("bound=%t delivered %+v", bound, item)
			}
		}
	}
}

/*
================
TestHonorEarnGoodsListTheSkinScroll

With the skin rules on, every honor tab ends with the bound skin change
scroll at 150 honor plus seven hours of gold; off, no tab lists it.
================
*/
func TestHonorEarnGoodsListTheSkinScroll(t *testing.T) {
	perTab := len(honorOnlyGoods) + len(honorPets) + len(honorUtilityGoods()) + len(honorStones) + 1
	goods := HonorEarnGoods(honorGoodsTestHour, true, false, false)
	if len(goods) != len(nasrunShopTabs)*perTab {
		t.Fatalf("%d goods, want %d per tab on %d tabs", len(goods), perTab, len(nasrunShopTabs))
	}
	for tab := range nasrunShopTabs {
		scroll := goods[(tab+1)*perTab-1]
		if scroll.Codename != enterworld.SkinChangeScrollCodename || scroll.HonorPrice != honorSkinScrollPrice ||
			scroll.Price != goldSinkPrice(honorGoodsTestHour, honorSkinScrollMilliHours) || !scroll.CharacterBound {
			t.Fatalf("tab %d ends with %+v", tab, scroll)
		}
	}
	for _, good := range HonorEarnGoods(honorGoodsTestHour, false, false, false) {
		if good.Codename == enterworld.SkinChangeScrollCodename {
			t.Fatal("the scroll is listed with the skin rules off")
		}
	}
}

/*
================
TestHonorEarnGoodsSellTheDegree9Stones

Owner 2026-12-11: the degree 9 Immortal and Astral stones sell for a
little honor plus half the gold Jangan's alchemist asks (12,500,000
and 25,000,000 today), bound to the buyer.
================
*/
func TestHonorEarnGoodsSellTheDegree9Stones(t *testing.T) {
	want := map[string][2]uint64{
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_09": {12_500_000, honorImmortalStonePrice},
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_09":    {25_000_000, honorAstralStonePrice},
	}
	seen := 0
	for _, good := range HonorEarnGoods(honorGoodsTestHour, false, false, false) {
		price, stone := want[good.Codename]
		if !stone {
			continue
		}
		seen++
		if good.Currency != PaymentGold || good.Price != price[0] || good.HonorPrice != price[1] || !good.CharacterBound {
			t.Fatalf("%s = %+v, want %d gold and %d honor, bound", good.Codename, good, price[0], price[1])
		}
	}
	if seen != len(want)*len(nasrunShopTabs) {
		t.Fatalf("%d stone listings, want %d", seen, len(want)*len(nasrunShopTabs))
	}
}

/*
================
TestHonorEarnGoodsSellTheUtilityPets

Owner 2026-12-11: Pikachu and the other ability pets, the rides (the
Beetle among them) and the transports sell for 15 honor plus two hours of
gold, bound; the stables' gold horses and carts are not among them.
================
*/
func TestHonorEarnGoodsSellTheUtilityPets(t *testing.T) {
	want := map[string]bool{
		"ITEM_COS_P_PIKACHU_SCROLL":       true,
		"ITEM_COS_C_SCARABAEUS_SCROLL":    true,
		"ITEM_COS_T_WHITEELEPHANT_SCROLL": true,
	}
	gold := goldSinkPrice(honorGoodsTestHour, honorUtilityMilliHours)
	for _, good := range HonorEarnGoods(honorGoodsTestHour, false, false, false) {
		if good.Codename == "ITEM_COS_C_HORSE1" || good.Codename == "ITEM_COS_T_HORSE1" {
			t.Fatalf("%s is the stables' gold good", good.Codename)
		}
		if !want[good.Codename] {
			continue
		}
		delete(want, good.Codename)
		if good.Price != gold || good.HonorPrice != honorUtilityPrice || !good.CharacterBound {
			t.Fatalf("%s = %+v, want %d gold and %d honor, bound", good.Codename, good, gold, honorUtilityPrice)
		}
	}
	if len(want) > 0 {
		t.Fatalf("missing %v", want)
	}
}

/*
================
TestHonorEarnGoodsSellEvolutionOnlyWithItsSwitch

The evolution potions are on the shelf only while SRO_FELLOW_EVOLUTION
runs: with it off, item use refuses them, so the shelf must not sell
them (#4797).
================
*/
func TestHonorEarnGoodsSellEvolutionOnlyWithItsSwitch(t *testing.T) {
	t.Parallel()
	count := func(goods []ExtraGood) int {
		n := 0
		for _, good := range goods {
			if good.Codename == honorFellowEvolutionGoods[0].codename {
				n++
			}
		}
		return n
	}
	if n := count(HonorEarnGoods(honorGoodsTestHour, false, false, false)); n != 0 {
		t.Fatalf("switch off: %d evolution offers, want none", n)
	}
	if n := count(HonorEarnGoods(honorGoodsTestHour, false, true, false)); n != len(nasrunShopTabs) {
		t.Fatalf("switch on: %d evolution offers, want one per tab (%d)", n, len(nasrunShopTabs))
	}
}

/*
================
TestHonorShopSellsDegree10StonesWithTheShop

Owner 2026-12-17: while the shop sells degree 10 the honor tab lists the
degree 10 Immortal and Astral at 5 and 7 honor, a step above degree 9's
4 and 6, with half Jangan's degree 10 gold; otherwise only degree 9.
================
*/
func TestHonorShopSellsDegree10StonesWithTheShop(t *testing.T) {
	want := map[string][2]uint64{
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_10": {honorImmortalD10StonePrice, janganD10AthanasiaPrice / honorStoneGoldDivisor},
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_10":    {honorAstralD10StonePrice, janganD10AstralPrice / honorStoneGoldDivisor},
	}
	found := 0
	for _, good := range honorEarnTabGoods(honorGoodsTestTab, honorGoodsTestHour, true) {
		price, ok := want[good.Codename]
		if !ok {
			continue
		}
		found++
		if uint64(good.HonorPrice) != price[0] || uint64(good.Price) != price[1] || !good.CharacterBound {
			t.Fatalf("%s: honor %d gold %d bound %v, want %d and %d bound", good.Codename, good.HonorPrice, good.Price, good.CharacterBound, price[0], price[1])
		}
	}
	if found != len(want) {
		t.Fatalf("%d degree 10 stones listed, want %d", found, len(want))
	}
	if honorImmortalD10StonePrice <= honorImmortalStonePrice || honorAstralD10StonePrice <= honorAstralStonePrice {
		t.Fatal("a degree 10 stone costs no more honor than its degree 9 twin")
	}
	for _, good := range honorEarnTabGoods(honorGoodsTestTab, honorGoodsTestHour, false) {
		if _, ok := want[good.Codename]; ok {
			t.Fatalf("%s listed while the shop withholds degree 10", good.Codename)
		}
	}
}
