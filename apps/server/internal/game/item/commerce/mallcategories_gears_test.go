/*
===========================================================================

mallcategories_gears_test.go - Premium's v1.696 tabs and excluded gears stones

The later mall's layout (issue #3257, native v1.696 standing #3916):
the 112 gears stones stay unlisted even when their imported rows
stand. The layout keeps its
93 offers without Nasrun goods, with only Premium and Others. Carried
v1.696 tabs hold the Nasrun goods and share Others with summon scrolls,
with one listing per package. Bought stones still use the alchemy path.

===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/testsupport/clientdata"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

// gearsStubRefs layers the given codenames over a real item table:
// the catalogue a build with a partial later-client import resolves
// against (the layout's own authored goods still need their shipped
// rows).
/*
================
gearsStubRefs
================
*/
type gearsStubRefs struct {
	base  enterworld.ItemRefSource
	extra map[string]*enterworld.ItemRef
}

/*
================
gearsStubRefs::ItemRefByCodename
================
*/
func (s gearsStubRefs) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if ref, ok := s.extra[codename]; ok {
		return ref, true
	}
	return s.base.ItemRefByCodename(codename)
}

/*
================
gearsStubRefs::ItemRefByID
================
*/
func (s gearsStubRefs) ItemRefByID(id uint32) (*enterworld.ItemRef, bool) {
	for _, ref := range s.extra {
		if ref != nil && ref.RefObjID == id {
			return ref, true
		}
	}
	return s.base.ItemRefByID(id)
}

/*
================
TestMallCategoriesGearsNeverListStones

An imported gears stone stays unlisted: the catalogue keeps its 87
layout offers and Premium's Others tab holds only the summon scrolls.
================
*/
func TestMallCategoriesGearsNeverListStones(t *testing.T) {
	tier.Long(t, "gears stones stay unlisted despite their imported rows")
	clientdata.RequireNativeGameData(t)
	t.Setenv(nasrun.Env, "")
	dir := gamedatatest.TextdataDir(t)
	stone := "ITEM_ETC_ARCHEMY_LEVEL_MAGICSTONE_STR_05"
	refs := gearsStubRefs{base: enterworld.NewTextdataItems(dir), extra: map[string]*enterworld.ItemRef{
		stone: {RefObjID: 39262, Codename: stone, NameStrID: "SN_" + stone, TypeIDs: [4]int64{3, 3, 11, 1},
			NativeFields:      enterworld.NewNativeFields(map[string]float64{"maxStack": 20}),
			DescriptionSymbol: "SD_" + stone, Icon: "icon\\item\\etc\\archimy_magicstone_str.ddj"},
	}}
	catalog, err := LoadMall(dir, nil, true, refs)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Offers) != 87 {
		t.Fatalf("layout mall with one gears row: %d offers, want 87", len(catalog.Offers))
	}
	if listed := mallOfferNamed(catalog, "PACKAGE_"+stone); listed != nil {
		t.Fatalf("mall lists imported gears stone: %+v", listed)
	}
	if others := mallOffersOn(catalog, 4, 1); len(others) != 3 {
		t.Fatalf("Others tab holds %+v with an imported stone, want 3 summon scrolls", others)
	}
	if err := catalog.Hydrate(refs); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestMallCategoriesGearsAbsentWithoutImport

No imported rows, no gears listings: Premium's Others tab holds the
summon scrolls among the 87 layout offers a build without the later
client boots.
================
*/
func TestMallCategoriesGearsAbsentWithoutImport(t *testing.T) {
	tier.Long(t, "gears stones stay unlisted without the import")
	clientdata.RequireNativeGameData(t)
	t.Setenv(nasrun.Env, "")
	dir := gamedatatest.TextdataDir(t)
	refs := gearsStubRefs{base: enterworld.NewTextdataItems(dir), extra: map[string]*enterworld.ItemRef{}}
	catalog, err := LoadMall(dir, nil, true, refs)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Offers) != 87 {
		t.Fatalf("layout mall without gears rows: %d offers, want 87", len(catalog.Offers))
	}
	if others := mallOffersOn(catalog, 4, 1); len(others) != 3 {
		t.Fatalf("Others tab holds %+v without the import, want 3 summon scrolls", others)
	}
}

// nasrunStubRefs stages the Devil's Spirit rows as
// scripts/content/nasrun_import.py writes them: the six A grade Spirits,
// the extension gear and Sabakun's jewel over a real item table.
/*
================
nasrunStubRefs
================
*/
func nasrunStubRefs(dir string) gearsStubRefs {
	extra := map[string]*enterworld.ItemRef{
		nasrunGear: {RefObjID: 24415, Codename: nasrunGear, NameStrID: "SN_" + nasrunGear,
			TypeIDs:           [4]int64{3, 3, 13, 16},
			NativeFields:      enterworld.NewNativeFields(map[string]float64{"maxStack": 1}),
			DescriptionSymbol: "SD_" + nasrunGear,
			Icon:              "icon\\item\\mall\\nasrun_extension.ddj"},
		nasrunJewel: {RefObjID: 24417, Codename: nasrunJewel, NameStrID: "SN_" + nasrunJewel,
			TypeIDs:           [4]int64{3, 3, 10, 1},
			NativeFields:      enterworld.NewNativeFields(map[string]float64{"maxStack": 250}),
			DescriptionSymbol: "SD_" + nasrunJewel, Icon: "icon\\item\\etc\\nasrun_jewel.ddj"},
	}
	durability := int64(100)
	for index, spirit := range nasrunSpirits {
		extra[spirit] = &enterworld.ItemRef{RefObjID: uint32(24409 + index), Codename: spirit, NameStrID: "SN_" + spirit,
			TypeIDs:           [4]int64{3, 1, 14, 1},
			NativeFields:      enterworld.NewNativeFields(map[string]float64{"maxStack": 1}),
			DescriptionSymbol: "SD_" + spirit, Icon: "icon\\item\\mall\\nasrun.ddj",
			VarianceIntMin1c0: &durability}
	}
	return gearsStubRefs{base: enterworld.NewTextdataItems(dir), extra: extra}
}

/*
================
TestLoadMallNasrunSwitchMatrix

All switch combinations preserve carried prices and one listing per
package. The unique-only rule removes Awakening Item before addressing;
the optional layout badges offers and shares Others with summon scrolls.
Missing carried tabs never cause the layout to invent Nasrun listings.
================
*/
func TestLoadMallNasrunSwitchMatrix(t *testing.T) {
	tier.Long(t, "Premium follows the carried v1.696 tabs and the Nasrun switch")
	clientdata.RequireNativeGameData(t)
	dir := gamedatatest.TextdataDir(t)
	refs := nasrunStubRefs(dir)
	tables := map[string][][]string{}
	for _, name := range []string{
		"refshopgroup", "refmappingshopgroup", "refmappingshopwithtab", "refshoptab",
		"refshopgoods", "refpackageitem", "refpricepolicyofitem", "refscrapofpackageitem",
		"refconditiontosellpackageitem", "refrewardpolicytosellpackageitem",
	} {
		rows, err := mallTable(dir, name)
		if err != nil {
			t.Fatal(err)
		}
		tables[name] = rows
	}
	var premium MallTab
	for _, row := range tables["refshoptab"] {
		if len(row) >= 6 && row[4] == "MALL_PREMIUM_GROUP1" && row[0] == "1" {
			premium = MallTab{Shop: 4, Tab: 0, Category: "MALL_PREMIUM", Code: row[3], Label: row[5]}
			break
		}
	}
	if premium.Code == "" {
		t.Fatal("the shipped mall has no Premium tab")
	}
	tables["refshoptab"] = append(tables["refshoptab"],
		[]string{"1", "11", "4409", "MALL_PREMIUM_NASRUN", "MALL_PREMIUM_GROUP1", "UIIT_STT_SILKMALL_PREMIUM_NASRUN"},
		[]string{"1", "11", "4410", "MALL_PREMIUM_NASRUN_ETC", "MALL_PREMIUM_GROUP1", "UIIT_STT_SILKMALL_PREMIUM_NASRUN_ETC"})
	// Stage the seven carried v1.696 listings, including package data.
	// The jewel is authored at load time and has no carried listing.
	var carried []MallExtraGood
	for _, spirit := range nasrunSpirits {
		carried = append(carried, MallExtraGood{Tab: "MALL_PREMIUM_NASRUN",
			Package: "PACKAGE_" + spirit, Item: spirit, Silk: 150})
	}
	carried = append(carried, MallExtraGood{Tab: "MALL_PREMIUM_NASRUN_ETC",
		Package: "PACKAGE_" + nasrunGear, Item: nasrunGear, Silk: 50})
	for index, good := range carried {
		if err := authorMallPackage(tables, good, refs, uint32(51522+index)); err != nil {
			t.Fatal(err)
		}
		slot := index
		if good.Item == nasrunGear {
			slot = 0
		}
		tables["refshopgoods"] = append(tables["refshopgoods"],
			[]string{"1", "11", good.Tab, good.Package, strconv.Itoa(slot)})
	}
	staged := t.TempDir()
	writeMallTables(t, staged, tables)

	for _, scenario := range []struct {
		name        string
		dir         string
		nasrun      string
		uniqueDrops string
		categories  bool
		omitTab     string
		omitJewel   bool
		wantSpirits bool
		wantOthers  bool
		wantJewel   bool
	}{
		{name: "system off layout off", dir: staged, nasrun: "off", uniqueDrops: "off"},
		{name: "system off unique on layout off", dir: staged, nasrun: "off", uniqueDrops: "on"},
		{name: "system off layout on", dir: staged, nasrun: "off", uniqueDrops: "off", categories: true},
		{name: "system off unique on layout on", dir: staged, nasrun: "off", uniqueDrops: "on", categories: true},
		// The jewel is port-only: the later client's mall as shipped has none.
		{name: "native later mall", dir: staged, nasrun: "on", uniqueDrops: "off", wantSpirits: true, wantOthers: true},
		{name: "native later mall with layout", dir: staged, nasrun: "on", uniqueDrops: "off", categories: true, wantSpirits: true, wantOthers: true, wantJewel: true},
		{name: "unique only", dir: staged, nasrun: "on", uniqueDrops: "on", wantOthers: true},
		{name: "unique only with layout", dir: staged, nasrun: "on", uniqueDrops: "on", categories: true, wantOthers: true},
		{name: "no carried tabs", dir: dir, nasrun: "on", categories: true},
		{name: "only Spirits tab carried", nasrun: "on", categories: true, omitTab: "MALL_PREMIUM_NASRUN_ETC", wantSpirits: true},
		{name: "only Others tab carried", nasrun: "on", categories: true, omitTab: "MALL_PREMIUM_NASRUN", wantOthers: true, wantJewel: true},
		{name: "no jewel item", dir: staged, nasrun: "on", categories: true, omitJewel: true, wantSpirits: true, wantOthers: true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			t.Setenv(nasrun.Env, scenario.nasrun)
			t.Setenv(nasrun.UniqueDropsEnv, scenario.uniqueDrops)
			layout := "off"
			if scenario.categories {
				layout = "on"
			}
			t.Setenv(EnvMallCategories, layout)
			categories, err := MallCategoriesFromEnv()
			if err != nil {
				t.Fatal(err)
			}
			caseRefs := nasrunStubRefs(dir)
			if scenario.omitJewel {
				// Mask a later base tree's row too, so the item is truly absent.
				caseRefs.extra[nasrunJewel] = nil
			}
			mallDir := scenario.dir
			if scenario.omitTab != "" {
				half := map[string][][]string{}
				for name, rows := range tables {
					half[name] = rows
				}
				half["refshoptab"] = nil
				for _, row := range tables["refshoptab"] {
					if len(row) > 3 && row[3] == scenario.omitTab {
						continue
					}
					half["refshoptab"] = append(half["refshoptab"], row)
				}
				half["refshopgoods"] = nil
				for _, row := range tables["refshopgoods"] {
					if len(row) > 2 && row[2] == scenario.omitTab {
						continue
					}
					half["refshopgoods"] = append(half["refshopgoods"], row)
				}
				mallDir = t.TempDir()
				writeMallTables(t, mallDir, half)
			}
			catalog, err := LoadMall(mallDir, nil, categories, caseRefs)
			if err != nil {
				t.Fatal(err)
			}
			wantTabs := []MallTab{premium}
			wantOffers := 81
			if categories {
				wantOffers = 87
			}
			if scenario.wantSpirits {
				wantTabs = append(wantTabs,
					MallTab{Shop: 4, Tab: 1, Category: "MALL_PREMIUM", Code: "MALL_PREMIUM_NASRUN", Label: "UIIT_STT_SILKMALL_PREMIUM_NASRUN"})
				wantOffers += len(nasrunSpirits)
			}
			othersTab := uint8(len(wantTabs))
			if scenario.wantOthers {
				wantTabs = append(wantTabs,
					MallTab{Shop: 4, Tab: othersTab, Category: "MALL_PREMIUM", Code: "MALL_PREMIUM_NASRUN_ETC", Label: "UIIT_STT_SILKMALL_PREMIUM_NASRUN_ETC"})
				wantOffers++
				if scenario.wantJewel {
					wantOffers++
				}
			} else if categories {
				wantTabs = append(wantTabs,
					MallTab{Shop: 4, Tab: othersTab, Category: "MALL_PREMIUM", Code: "MALL_PREMIUM_OTHERS", Label: "UIIT_STT_SILKMALL_ETC"})
			}
			var gotTabs []MallTab
			for _, tab := range catalog.Tabs {
				if tab.Category == "MALL_PREMIUM" {
					gotTabs = append(gotTabs, tab)
				}
			}
			if len(gotTabs) != len(wantTabs) {
				t.Fatalf("Premium tabs = %+v, want %+v", gotTabs, wantTabs)
			}
			for index, tab := range gotTabs {
				if tab != wantTabs[index] {
					t.Fatalf("Premium tab %d = %+v, want %+v", index, tab, wantTabs[index])
				}
			}
			if len(catalog.Offers) != wantOffers {
				t.Fatalf("layout mall: %d offers, want %d", len(catalog.Offers), wantOffers)
			}
			wantSilk := map[string]uint32{}
			if categories {
				wantSilk["PACKAGE_ITEM_ETC_E050729_SUMMON_SCROLL"] = 30
				wantSilk["PACKAGE_ITEM_ETC_E050729_SUMMON_ONE_SCROLL"] = 30
				wantSilk["PACKAGE_ITEM_ETC_E050729_SUMMON_TWO_SCROLL"] = 60
			}
			if scenario.wantSpirits {
				for _, spirit := range nasrunSpirits {
					wantSilk["PACKAGE_"+spirit] = 150
				}
			}
			if scenario.wantOthers {
				wantSilk["PACKAGE_"+nasrunGear] = 50
			}
			if scenario.wantJewel {
				wantSilk["PACKAGE_"+nasrunJewel] = 30
			}
			listings := map[string]int{}
			for _, offer := range catalog.Offers {
				listings[offer.Code]++
				if _, wanted := wantSilk[offer.Code]; !wanted && strings.Contains(offer.Code, "NASRUN") {
					t.Fatalf("mall lists %s without its active carried tab", offer.Code)
				}
			}
			for code, count := range listings {
				if count != 1 {
					t.Fatalf("%s lists %d times, want once", code, count)
				}
			}
			if err := catalog.Hydrate(caseRefs); err != nil {
				t.Fatal(err)
			}
			// The two carried Nasrun outfits carry the native Recommend
			// mark (issue #6102); the Spirit rows, the extension gear, the
			// jewel and the summon scrolls carry no mark.
			wantBadge := ""
			for code, silk := range wantSilk {
				offer := mallOfferNamed(catalog, code)
				wantTab := othersTab
				if strings.HasPrefix(code, "PACKAGE_ITEM_MALL_AVATAR_") {
					wantTab = 1
				}
				badge := wantBadge
				if categories && (code == "PACKAGE_ITEM_MALL_AVATAR_M_NASRUN" || code == "PACKAGE_ITEM_MALL_AVATAR_W_NASRUN") {
					badge = mallBadgeRecommended
				}
				if offer == nil || offer.Shop != 4 || offer.Tab != wantTab || offer.Silk != silk || offer.Badge != badge {
					t.Fatalf("%s = %+v, want Premium tab %d at %d silk with badge %q", code, offer, wantTab, silk, badge)
				}
				if len(offer.ItemIDs) != 1 {
					t.Fatalf("%s contents = %v, want one item", code, offer.ItemIDs)
				}
				quote, err := catalog.Quote(wire.MallPurchase{
					Group: offer.Group, Shop: offer.Shop, Tab: offer.Tab, Slot: offer.Slot,
					Package: offer.PackageID, Quantity: 1,
				})
				if err != nil || quote.Cost.Silk != silk {
					t.Fatalf("%s quote = %+v, %v; want %d silk", code, quote.Cost, err, silk)
				}
			}
			for index, good := range carried {
				if _, wanted := wantSilk[good.Package]; !wanted {
					continue
				}
				if offer := mallOfferNamed(catalog, good.Package); offer.PackageID != uint32(51522+index) {
					t.Fatalf("%s package id = %d, want the carried %d", good.Package, offer.PackageID, 51522+index)
				}
			}
		})
	}
}
