package gacha

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

// Three sealed prizes at their shipped 30/20/10, one plain weapon and
// the waste set the losing roll pays from.
const sealChancesFixturePrizes = "1 1 5101 30 1 1\n" +
	"1 1 5102 20 1 2\n" +
	"1 1 5103 10 1 3\n" +
	"1 1 4140 9 1 4\n" +
	"1 2 4141 10000 1 13\n"

func sealChancesItems() testItems {
	items := fixtureItems()
	for name, field := range map[string]struct {
		id    uint32
		class float64
	}{
		"SEAL_STAR": {5101, 25},
		"SEAL_MOON": {5102, 26},
		"SEAL_SUN":  {5103, 27},
	} {
		items[name] = &enterworld.ItemRef{
			RefObjID: field.id, Codename: name, TypeIDs: [4]int64{3, 1, 6, 2},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"itemClass": field.class, "rarity": 2}),
		}
	}
	return items
}

/*
================
TestApplySealChancesRewritesOnlySealedPrizes

The owner's seal chances land on the sealed prizes alone: the plain
weapon and the waste set keep their authored weights, so a lost roll
pays its consolation exactly as before.
================
*/
func TestApplySealChancesRewritesOnlySealedPrizes(t *testing.T) {
	dir := t.TempDir()
	writeGachaFixture(t, dir, sealChancesFixturePrizes, "1 9251 1 2\n")
	items := sealChancesItems()
	catalog, err := LoadCatalog(dir, items)
	if err != nil {
		t.Fatalf("LoadCatalog: %v", err)
	}
	if err := catalog.ApplySealChances(items, [3]uint32{5000, 1000, 500}); err != nil {
		t.Fatalf("ApplySealChances: %v", err)
	}
	for entry, want := range map[uint32]uint32{1: 5000, 2: 1000, 3: 500, 4: 9, 13: 10000} {
		if got := catalog.prizesByEntry[entry].ChancePer10000; got != want {
			t.Fatalf("entry %d chance %d, want %d", entry, got, want)
		}
	}
	if prize, ok := catalog.WastePrizeForNpc(9251, 0); !ok || prize.RewardRefObjID != 4141 {
		t.Fatalf("waste draw = %#v ok=%v, want the authored waste row", prize, ok)
	}
}

/*
================
TestApplySealChancesRefusesOverFullChance
================
*/
func TestApplySealChancesRefusesOverFullChance(t *testing.T) {
	dir := t.TempDir()
	writeGachaFixture(t, dir, sealChancesFixturePrizes, "1 9251 1 2\n")
	items := sealChancesItems()
	catalog, err := LoadCatalog(dir, items)
	if err != nil {
		t.Fatalf("LoadCatalog: %v", err)
	}
	if err := catalog.ApplySealChances(items, [3]uint32{10001, 1000, 500}); err == nil {
		t.Fatal("ApplySealChances admitted a chance over 10000")
	}
}
