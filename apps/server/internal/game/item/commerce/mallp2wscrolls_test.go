/*
===========================================================================

mallp2wscrolls_test.go - the pay-to-win goods leave the mall; a pack names its count

===========================================================================
*/
package commerce

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestWithholdItemsNamedRemovesSinglesAndPacks

A listed scroll's single package and its pack of eleven both leave; a
return scroll beside them keeps its address, and a listed codename the tree
lacks (a plain build without the later items) names nothing.
================
*/
func TestWithholdItemsNamedRemovesSinglesAndPacks(t *testing.T) {
	const scroll, kept = 4201, 4202
	refs := stubItemRefs{
		"ITEM_MALL_DAMAGE_INC_10P_SCROLL": {RefObjID: scroll, Codename: "ITEM_MALL_DAMAGE_INC_10P_SCROLL"},
		"ITEM_MALL_REVERSE_RETURN_SCROLL": {RefObjID: kept, Codename: "ITEM_MALL_REVERSE_RETURN_SCROLL"},
	}
	catalog := &MallCatalog{Offers: []MallPackage{
		{Code: "PACKAGE_ITEM_MALL_DAMAGE_INC_10P_SCROLL", ItemIDs: []uint32{scroll}, MallAddress: MallAddress{Shop: 1, Tab: 3, Slot: 0}},
		{Code: "PACKAGE_ITEM_MALL_REVERSE_RETURN_SCROLL", ItemIDs: []uint32{kept}, MallAddress: MallAddress{Shop: 1, Tab: 3, Slot: 1}},
		{Code: "PACKAGE_ITEM_MALL_DAMAGE_INC_10P_SCROLL_11", ItemIDs: []uint32{scroll}, MallAddress: MallAddress{Shop: 1, Tab: 3, Slot: 2}},
	}}
	if removed := catalog.WithholdItemsNamed(refs, P2WItems); removed != 2 {
		t.Fatalf("removed %d offers, want 2", removed)
	}
	if len(catalog.Offers) != 1 || catalog.Offers[0].ItemIDs[0] != kept || catalog.Offers[0].Slot != 1 {
		t.Fatalf("kept %+v, want only the return scroll at slot 1", catalog.Offers)
	}
	if removed := (&MallCatalog{Offers: catalog.Offers}).WithholdItemsNamed(stubItemRefs{}, P2WItems); removed != 0 {
		t.Fatalf("a tree without the scrolls removed %d, want 0", removed)
	}
}

/*
================
TestWithholdItemsNamedRemovesGenderSwitchTools

Every armor gender switch tool (owner, 2026-12-06, #5856) leaves with the
scrolls, its single package and its pack of five alike; an avatar beside
them stays.
================
*/
func TestWithholdItemsNamedRemovesGenderSwitchTools(t *testing.T) {
	const avatar = 4300
	refs := stubItemRefs{"ITEM_MALL_AVATAR_M_DRESS": {RefObjID: avatar, Codename: "ITEM_MALL_AVATAR_M_DRESS"}}
	catalog := &MallCatalog{Offers: []MallPackage{{Code: "PACKAGE_ITEM_MALL_AVATAR_M_DRESS", ItemIDs: []uint32{avatar}}}}
	for tier := uint32(1); tier <= 4; tier++ {
		codename := fmt.Sprintf("ITEM_MALL_EQUIP_TRANSGENDER_%d", tier)
		refs[codename] = &enterworld.ItemRef{RefObjID: 4300 + tier, Codename: codename}
		catalog.Offers = append(catalog.Offers,
			MallPackage{Code: "PACKAGE_" + codename, ItemIDs: []uint32{4300 + tier}},
			MallPackage{Code: "PACKAGE_" + codename + "_5", ItemIDs: []uint32{4300 + tier}})
	}
	if removed := catalog.WithholdItemsNamed(refs, P2WItems); removed != 8 {
		t.Fatalf("removed %d offers, want the 8 gender tool packages", removed)
	}
	if len(catalog.Offers) != 1 || catalog.Offers[0].ItemIDs[0] != avatar {
		t.Fatalf("kept %+v, want only the avatar", catalog.Offers)
	}
}

/*
================
TestWithholdItemsNamedRemovesWaveOneGoods

Wave 1's Item Mall audit (Earn, Don't Buy): every power and growth item
leaves, and every convenience good the audit keeps for silk stays. Each
item stands in its own package, so the count is the listed items.
================
*/
func TestWithholdItemsNamedRemovesWaveOneGoods(t *testing.T) {
	withheld := []string{
		"ITEM_MALL_GACHA_CARD",
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_01",
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_11",
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01",
		"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_11",
		"ITEM_MALL_GOOD_LUCK_CHARM_12_MAGIC",
		"ITEM_MALL_GOOD_LUCK_CHARM_12_RARE",
		"ITEM_MALL_GOOD_LUCK_CHARM_12_LEGEND",
		"ITEM_MALL_TRADE_MAGICRUNE_SEAL",
		"ITEM_MALL_TRADE_STRENTHRUNE_SEAL",
		"ITEM_MALL_HP_INC_2000_POTION",
		"ITEM_MALL_MP_INC_1000_POTION",
		"ITEM_COS_P_FLUTE_WHITE_SMALL",
		"ITEM_COS_P_JINN_SCROLL",
		"ITEM_PET2_SCROLL_ASS_DRAGON_B",
		"ITEM_MALL_NASRUN_EXTENSION",
		"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS",
		"ITEM_MALL_EXPERT_PACKAGE_SERVICE_GLOBAL",
		"ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_1D",
		"ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W",
		"ITEM_MALL_100_EXP_SCROLL_2TIME",
		"ITEM_MALL_200_SKILL_EXP_SCROLL_1TIME",
	}
	kept := []string{
		"ITEM_MALL_RETURN_SCROLL_HIGH_SPEED",
		"ITEM_MALL_REVERSE_RETURN_SCROLL",
		"ITEM_MALL_HP_SUPERSET_5_BAG",
		"ITEM_MALL_INVENTORY_ADDITION",
		"ITEM_MALL_SKILL_RESTORATION_POTION",
		"ITEM_COS_P_EXTENSION",
		"ITEM_COS_P_CAT_SCROLL",
		"ITEM_MALL_CHAR_SKIN_CHANGE_SCROLL",
	}
	refs := stubItemRefs{}
	catalog := &MallCatalog{}
	for i, codename := range append(append([]string{}, withheld...), kept...) {
		id := uint32(5000 + i)
		refs[codename] = &enterworld.ItemRef{RefObjID: id, Codename: codename}
		catalog.Offers = append(catalog.Offers, MallPackage{Code: "PACKAGE_" + codename, ItemIDs: []uint32{id}})
	}
	if removed := catalog.WithholdItemsNamed(refs, P2WItems); removed != len(withheld) {
		t.Fatalf("removed %d offers, want the %d power and growth goods", removed, len(withheld))
	}
	if len(catalog.Offers) != len(kept) {
		t.Fatalf("kept %d offers, want the %d convenience goods", len(catalog.Offers), len(kept))
	}
	for i, offer := range catalog.Offers {
		if offer.Code != "PACKAGE_"+kept[i] {
			t.Fatalf("kept %s at %d, want %s", offer.Code, i, kept[i])
		}
	}
}

/*
================
TestMallP2WScrollsOffSwitch

Unset is the shipped mall; on withholds; a typo refuses the boot.
================
*/
func TestMallP2WScrollsOffSwitch(t *testing.T) {
	for _, tc := range []struct {
		value   string
		want    bool
		refused bool
	}{{"", false, false}, {"off", false, false}, {"on", true, false}, {"onn", false, true}} {
		t.Setenv(EnvMallP2WScrollsOff, tc.value)
		got, err := MallP2WScrollsOffFromEnv()
		if (err != nil) != tc.refused || got != tc.want {
			t.Fatalf("%q: got %t, err %v; want %t, refused %t", tc.value, got, err, tc.want, tc.refused)
		}
	}
}

/*
================
TestPackageCountNamesThePack

A pack of eleven scrolls counts eleven; a single, a non-stackable item and
a bundle of two items count nothing, so only the pack's title changes.
================
*/
func TestPackageCountNamesThePack(t *testing.T) {
	scroll := &enterworld.ItemRef{RefObjID: 4201, TypeIDs: [4]int64{3, 3, 13, 1}}
	sword := &enterworld.ItemRef{RefObjID: 4300, TypeIDs: [4]int64{3, 1, 6, 2}}
	for _, tc := range []struct {
		name     string
		contents []Content
		want     uint16
	}{
		{"pack", []Content{{Ref: scroll, Stack: 50, Data: 11}}, 11},
		{"single", []Content{{Ref: scroll, Stack: 50, Data: 1}}, 0},
		{"past a u16", []Content{{Ref: scroll, Stack: 50, Data: 70000}}, 0},
		{"buy by stack", []Content{{Ref: scroll, Stack: 50}}, 0},
		{"equipment", []Content{{Ref: sword, Stack: 1, Data: 40}}, 0},
		{"bundle", []Content{{Ref: scroll, Stack: 50, Data: 11}, {Ref: scroll, Stack: 50, Data: 11}}, 0},
	} {
		if got := packageCount(tc.contents); got != tc.want {
			t.Fatalf("%s: count %d, want %d", tc.name, got, tc.want)
		}
	}
}
