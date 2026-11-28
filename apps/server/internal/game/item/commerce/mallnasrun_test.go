/*
===========================================================================

mallnasrun_test.go - the jewel reuses package data and existing mall listings

Port-only, not native (#4360). An NPC listing does not supply the Item
Mall; existing mall offers and package identities are retained exactly once.

===========================================================================
*/
package commerce

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/nasrun"
)

/*
================
TestNasrunMallJewelReusesExistingPackageAndListing

Stage package data with and without a listing. Loading twice must keep one
package and one mall offer, while an NPC's listing remains independent.
================
*/
func TestNasrunMallJewelReusesExistingPackageAndListing(t *testing.T) {
	const jewelPackageID uint32 = 101
	for _, scenario := range []struct {
		name string
		tab  string
	}{
		{name: "package only"},
		{name: "already on carried Others", tab: "MALL_PREMIUM_NASRUN_ETC"},
		{name: "already on another mall tab", tab: "MALL_POTION"},
		{name: "listed only at an NPC", tab: "STORE_NASRUN"},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			t.Setenv(nasrun.Env, "on")
			t.Setenv(nasrun.UniqueDropsEnv, "off")
			refs := nasrunStubRefs(t.TempDir())
			tables := mallFixtureTables()
			good := MallExtraGood{Tab: "MALL_PREMIUM_NASRUN_ETC", Package: "PACKAGE_" + nasrunJewel,
				Item: nasrunJewel, Silk: nasrunJewelSilk}
			tables["refshoptab"] = append(tables["refshoptab"],
				[]string{"1", "11", "4410", good.Tab, "MALL_TABS", "UIIT_STT_SILKMALL_PREMIUM_NASRUN_ETC"},
				[]string{"1", "11", "1", "STORE_NASRUN", "STORE_TABS", "NPC"})
			if err := authorMallPackage(tables, good, refs, jewelPackageID); err != nil {
				t.Fatal(err)
			}
			if scenario.tab != "" {
				tables["refshopgoods"] = append(tables["refshopgoods"],
					[]string{"1", "11", scenario.tab, good.Package, "1"})
			}
			if err := addNasrunMallRows(tables, true, refs); err != nil {
				t.Fatal(err)
			}
			if err := addNasrunMallRows(tables, true, refs); err != nil {
				t.Fatal(err)
			}
			packages := 0
			for _, row := range tables["refpackageitem"] {
				if row[3] == good.Package {
					packages++
				}
			}
			catalog, err := buildMallCatalog(tables)
			if err != nil {
				t.Fatal(err)
			}
			listings := 0
			for _, offer := range catalog.Offers {
				if offer.Code == good.Package {
					listings++
					if offer.PackageID != jewelPackageID || offer.Silk != nasrunJewelSilk {
						t.Fatalf("jewel changed package or price: %+v", offer)
					}
				}
			}
			if packages != 1 || listings != 1 {
				t.Fatalf("jewel has %d package rows and %d mall listings, want one each", packages, listings)
			}
			if scenario.tab == "STORE_NASRUN" {
				npcListings := 0
				for _, row := range tables["refshopgoods"] {
					if row[2] == scenario.tab && row[3] == good.Package {
						npcListings++
					}
				}
				if npcListings != 1 {
					t.Fatalf("NPC jewel listings = %d, want one", npcListings)
				}
			}
		})
	}
}

/*
================
TestNasrunMallJewelFailureNamesItsSwitch

A full carried shelf refuses the boot under the system setting that
requested the jewel, even though the shared extra-goods writer detects it.
================
*/
func TestNasrunMallJewelFailureNamesItsSwitch(t *testing.T) {
	t.Setenv(nasrun.Env, "on")
	t.Setenv(nasrun.UniqueDropsEnv, "off")
	tables := mallFixtureTables()
	tables["refshoptab"] = append(tables["refshoptab"],
		[]string{"1", "11", "4410", "MALL_PREMIUM_NASRUN_ETC", "MALL_TABS", "Others"})
	tables["refshopgoods"] = append(tables["refshopgoods"],
		[]string{"1", "11", "MALL_PREMIUM_NASRUN_ETC", "PACKAGE", "255"})
	err := addNasrunMallRows(tables, true, nasrunStubRefs(t.TempDir()))
	if err == nil || !strings.HasPrefix(err.Error(), nasrun.Env+":") || !strings.Contains(err.Error(), "is full") {
		t.Fatalf("jewel failure = %v, want SRO_NASRUN naming the full shelf", err)
	}
}
