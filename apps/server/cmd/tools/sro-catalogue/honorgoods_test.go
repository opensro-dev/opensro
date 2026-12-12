/*
===========================================================================

honorgoods_test.go - the catalogue sells each Honor Shop good in one place

With SRO_HONOR_EARN_GOODS on, the GameWorld puts the Honor Shop's goods
back in the Item Mall for Activity Honor and gold and takes them off the
Honor Shop (action.ShapeMall, Runtime.withdrawMallHonorGoods). The
published catalogue runs the same passes (shardMallMoves), so its Honor
Shop tabs and its kept-out-of-the-mall list must agree with that (#6254).

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/catalogue"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

// honorGoodsTestGoldHour is the gold sink hour the test shard runs
// (SRO_SHOP_GOLD_SINKS); the Honor Shop's pets need one to price.
const honorGoodsTestGoldHour = "100000"

// honorGoodsTestPriceHour is the hour the overlap test prices at.
const honorGoodsTestPriceHour = 100000

// variantStandInTemplate is the v1.150 etc row a stand-in copies: a
// gold sink stone, an expendable the shop loader accepts.
const variantStandInTemplate = "ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01"

// variantStandInBase is the first id a stand-in item takes: far past
// every v1.150 row.
const variantStandInBase uint32 = 0x7f000000

/*
================
variantStandIns

The v1.150 items, plus a stand-in for each row only the variant data a
live shard runs holds (the gold sinks' rune seals and instant potions): the test data is the
v1.150 tree, and the gold sinks SRO_HONOR_EARN_GOODS needs list them.
A stand-in copies a v1.150 stone's row under the variant codename; no
Honor Shop or mall pass reads it.
================
*/
type variantStandIns struct {
	base  enterworld.ItemRefSource
	sinks map[string]bool
	byID  map[uint32]*enterworld.ItemRef
	named map[string]*enterworld.ItemRef
}

func (v *variantStandIns) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if ref, ok := v.base.ItemRefByCodename(codename); ok {
		return ref, ok
	}
	if ref, ok := v.named[codename]; ok || !v.sinks[codename] {
		return ref, ok
	}
	template, ok := v.base.ItemRefByCodename(variantStandInTemplate)
	if !ok || template == nil {
		return nil, false
	}
	ref := *template
	ref.RefObjID, ref.Codename = variantStandInBase+uint32(len(v.named)), codename
	v.named[codename], v.byID[ref.RefObjID] = &ref, &ref
	return &ref, true
}

func (v *variantStandIns) ItemRefByID(id uint32) (*enterworld.ItemRef, bool) {
	if ref, ok := v.byID[id]; ok {
		return ref, true
	}
	return v.base.ItemRefByID(id)
}

/*
================
TestBalloonPricingFollowsBuffSwitch
================
*/
func TestBalloonPricingFollowsBuffSwitch(t *testing.T) {
	t.Setenv(honor.EnvEnabled, "on")
	t.Setenv(commerce.EnvShopGoldSinks, honorGoodsTestGoldHour)
	t.Setenv(commerce.EnvHonorEarnGoods, "on")
	for _, setting := range []string{"on", "off"} {
		t.Setenv(action.EnvBalloonBuffOff, setting)
		rules, err := action.MallRulesFromEnv()
		if err != nil || rules.SilkRate.CosmeticBalloons != (setting == "on") {
			t.Fatalf("balloon switch %s: %+v, %v", setting, rules.SilkRate, err)
		}
	}
}

/*
================
TestPublishedHonorShopDropsTheMallsHonorGoods

A shard with SRO_HONOR_EARN_GOODS on: the mall sells some Honor Shop
goods for honor; no published shop tab still sells one of them bound,
none a pass emptied is published (an authored empty tab still is, as the
GameWorld sends it), the kept-out-of-the-mall list names none of them,
and the published mall honor list names every one.
================
*/
func TestPublishedHonorShopDropsTheMallsHonorGoods(t *testing.T) {
	tier.Long(t, "the published Honor Shop and mall list agree with the shard's mall")
	clientdata.RequireNativeGameData(t)
	t.Setenv(honor.EnvEnabled, "on")
	t.Setenv(commerce.EnvShopGoldSinks, honorGoodsTestGoldHour)
	t.Setenv(commerce.EnvHonorEarnGoods, "on")
	t.Setenv(commerce.EnvShopExtraGoods, "off")
	dir := gamedatatest.TextdataDir(t)
	items := &variantStandIns{base: enterworld.NewTextdataItems(dir), sinks: map[string]bool{},
		byID: map[uint32]*enterworld.ItemRef{}, named: map[string]*enterworld.ItemRef{}}
	for _, sink := range commerce.GoldSinkGoods() {
		items.sinks[sink.Codename] = true
	}
	mall, moved, err := shardMall(dir, items)
	if err != nil {
		t.Fatal(err)
	}
	if len(moved) == 0 {
		t.Fatal("the shard's mall sells no Honor Shop good for honor")
	}
	published := map[uint32]bool{}
	for _, good := range catalogue.BuildMallHonor(mall.Offers) {
		for _, id := range good.ItemIDs {
			published[id] = true
		}
	}
	shops, err := shardShops(dir, items)
	if err != nil {
		t.Fatal(err)
	}
	npcs := catalogue.BuildNpcs(catalogue.NpcSource{Roster: simulation.LoadNpcWorldRoster(dir), Shops: shops})
	for id, goods := range publishedGoods(t, npcs) {
		if shops.Emptied(id) {
			t.Errorf("tab %d is published though a pass emptied it", id)
		}
		for _, good := range goods {
			ref, ok := items.ItemRefByID(good.ItemID)
			if ok && ref != nil && good.Bound && moved[ref.Codename] {
				t.Errorf("tab %d still sells %s, which the mall sells for honor", id, ref.Codename)
			}
		}
	}
	itemID := func(codename string) uint32 {
		if ref, ok := items.ItemRefByCodename(codename); ok && ref != nil {
			return ref.RefObjID
		}
		return 0
	}
	sold := map[uint32]string{}
	for codename := range moved {
		sold[itemID(codename)] = codename
		if !published[itemID(codename)] {
			t.Errorf("the mall sells %s for honor but the published mall honor list leaves it out", codename)
		}
	}
	for _, withheld := range catalogue.BuildMallWithheld(itemID, moved) {
		for _, id := range withheld.ItemIDs {
			if codename, found := sold[id]; found {
				t.Errorf("%s lists %s as kept out of the mall, which sells it for honor", withheld.Flag, codename)
			}
		}
	}
}

/*
================
TestMallWiringScrollsAreNoHonorGoods

shardMallMoves loads the mall without the scrolls the GameWorld's wiring
adds (name change, reset, equipment switch, Magic Cube). That leaves
both lists unchanged only while no Honor Shop good shares a codename
with them.
================
*/
func TestMallWiringScrollsAreNoHonorGoods(t *testing.T) {
	scrolls := []string{action.NameChangeScrollItem}
	for _, scroll := range commerce.ResetScrolls {
		scrolls = append(scrolls, scroll.Codename)
	}
	for _, scroll := range commerce.EquipSwitchScrolls {
		scrolls = append(scrolls, scroll.Codename)
	}
	for _, cube := range commerce.MagicCubeListings {
		scrolls = append(scrolls, cube.Codename)
	}
	goods := map[string]bool{}
	for _, good := range commerce.HonorEarnGoods(honorGoodsTestPriceHour, true, true) {
		goods[good.Codename] = true
	}
	for _, scroll := range scrolls {
		if goods[scroll] {
			t.Errorf("%s is both a wiring mall scroll and an Honor Shop good: shardMallMoves must list it", scroll)
		}
	}
}
