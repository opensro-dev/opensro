/*
===========================================================================

mallpetscroll_test.go - the attack-pet scroll a mall package names (#6613)

===========================================================================
*/
package commerce

import (
	"encoding/json"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
summonScrap

One package content row naming a summon scroll, which authors no record.
================
*/
func summonScrap(item string) []string {
	row := genderScrap(item)
	for column := 4; column < 8; column++ {
		row[column] = "0"
	}
	return row
}

/*
================
TestMallPackageNamesItsAttackPetScroll

Only an attack-pet scroll is named, wherever it sits in the package, and
every other package publishes no field at all.
================
*/
func TestMallPackageNamesItsAttackPetScroll(t *testing.T) {
	attack := genderRef("ITEM_COS_P_BEAR_SCROLL", 201, nil)
	attack.TypeIDs = [4]int64{3, 2, 1, 1}
	pickup := genderRef("ITEM_COS_P_RABBIT_SCROLL", 202, nil)
	pickup.TypeIDs = [4]int64{3, 2, 1, 2}
	refs := genderRefs{byCode: map[string]*enterworld.ItemRef{
		attack.Codename: attack, pickup.Codename: pickup,
		"ITEM_PLAIN": genderRef("ITEM_PLAIN", 203, nil),
	}}
	catalog := &MallCatalog{Offers: []MallPackage{
		{Code: "PKG_BEAR", Scraps: [][]string{summonScrap(attack.Codename)}},
		{Code: "PKG_BUNDLE", Scraps: [][]string{genderScrap("ITEM_PLAIN"), summonScrap(attack.Codename)}},
		{Code: "PKG_RABBIT", Scraps: [][]string{summonScrap(pickup.Codename)}},
		{Code: "PKG_PLAIN", Scraps: [][]string{genderScrap("ITEM_PLAIN")}},
	}}
	if err := catalog.Hydrate(refs); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"PKG_BEAR": attack.Codename, "PKG_BUNDLE": attack.Codename}
	for _, offer := range catalog.Offers {
		if offer.PetScroll != want[offer.Code] {
			t.Errorf("%s names %q, want %q", offer.Code, offer.PetScroll, want[offer.Code])
		}
		payload, err := json.Marshal(offer)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(payload), "petScroll") != (want[offer.Code] != "") {
			t.Errorf("%s publishes %s", offer.Code, payload)
		}
	}
}
