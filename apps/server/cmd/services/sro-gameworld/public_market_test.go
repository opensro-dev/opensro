package main

import (
	"testing"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/market"
)

// The TypeIDs of a potion, which pet gear shares its first two with.
var marketConsumableTypes = [4]int64{3, 3, 1, 1}

/*
================
marketCollar

The tenth-degree collar with a companion seal tier, 0 for a plain one.
================
*/
func marketCollar(tier int) *enterworld.ItemRef {
	last := companion.D.Gear[len(companion.D.Gear)-1]
	gear, slot, _ := companion.GearByID(last.Items[0].ID + uint32(tier*10))
	item := gear.Items[slot]
	return &enterworld.ItemRef{RefObjID: item.ID, Codename: item.Codename, Name: item.Name, TypeIDs: marketConsumableTypes}
}

/*
================
TestMarketFindsPetGearByItsSeal

Pet gear carries its own degree and seal and suits either race's pets, while
a real consumable has neither.
================
*/
func TestMarketFindsPetGearByItsSeal(t *testing.T) {
	refs := map[string]*enterworld.ItemRef{
		"potion": {RefObjID: 4, Codename: "ITEM_ETC_HP_POTION_01", TypeIDs: marketConsumableTypes, Country: 3},
	}
	want := map[string]market.ItemInfo{"potion": {TypeIDs: marketConsumableTypes}}
	degree := companion.D.Gear[len(companion.D.Gear)-1].Degree
	for tier, seal := range []string{"", publicstats.MarketRarityStar, publicstats.MarketRarityMoon, publicstats.MarketRaritySun} {
		ref := marketCollar(tier)
		refs[ref.Codename] = ref
		want[ref.Codename] = market.ItemInfo{Name: ref.Name, TypeIDs: marketConsumableTypes, Degree: degree,
			Sealed: tier > 0, Seal: seal, PetGear: true}
	}
	if len(refs) != 5 {
		t.Fatalf("%d references, want a potion and four different collars", len(refs))
	}
	for name, ref := range refs {
		if got := marketItem(ref); got != want[name] {
			t.Errorf("%s = %+v, want %+v", name, got, want[name])
		}
	}
}
