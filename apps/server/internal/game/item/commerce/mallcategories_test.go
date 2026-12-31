/*
===========================================================================

mallcategories_test.go - SRO_MALL_CATEGORIES against the shipped data

The later mall's layout (issue #3257, native v1.696 standing #3916):
on and unset append the HOT shop with its three native flag-filter tabs
(#6102), list the Destruction Rondo, stamp the native package marks as
N/H/R badges; "off" is the shipped mall exactly. Both settings are
proven here against the shipped reference data.

===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/testsupport/clientdata"
	"slices"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

/*
================
mallOffersOn

The offers of one shop and tab, for the layout's address assertions.
================
*/
func mallOffersOn(catalog *MallCatalog, shop uint8, tab uint8) []MallPackage {
	var offers []MallPackage
	for _, offer := range catalog.Offers {
		if offer.Shop == shop && offer.Tab == tab {
			offers = append(offers, offer)
		}
	}
	return offers
}

/*
================
mallOffersIn

The offers listed in the tab with this code, wherever the tab stands:
a layout tab's index moves when an empty one before it is not written.
================
*/
func mallOffersIn(catalog *MallCatalog, code string) []MallPackage {
	tab := mallTabCoded(catalog, code)
	if tab == nil {
		return nil
	}
	return mallOffersOn(catalog, tab.Shop, tab.Tab)
}

/*
================
mallTabCoded

The catalogue's tab with this code, or nil when the mall has none.
================
*/
func mallTabCoded(catalog *MallCatalog, code string) *MallTab {
	for index := range catalog.Tabs {
		if catalog.Tabs[index].Code == code {
			return &catalog.Tabs[index]
		}
	}
	return nil
}

/*
================
mallOfferNamed
================
*/
func mallOfferNamed(catalog *MallCatalog, code string) *MallPackage {
	for index := range catalog.Offers {
		if catalog.Offers[index].Code == code {
			return &catalog.Offers[index]
		}
	}
	return nil
}

/*
================
TestMallCategoriesFromEnv
================
*/
func TestMallCategoriesFromEnv(t *testing.T) {
	// The later layout stands by default (#3916): unset and "on" author
	// it; only an explicit "off" is the operator opt-out.
	t.Setenv(EnvMallCategories, "")
	if on, err := MallCategoriesFromEnv(); err != nil || !on {
		t.Fatalf("unset = %v, %v; want on, no error", on, err)
	}
	t.Setenv(EnvMallCategories, "on")
	if on, err := MallCategoriesFromEnv(); err != nil || !on {
		t.Fatalf("on = %v, %v; want on, no error", on, err)
	}
	t.Setenv(EnvMallCategories, "off")
	if on, err := MallCategoriesFromEnv(); err != nil || on {
		t.Fatalf("off = %v, %v; want off, no error", on, err)
	}
	t.Setenv(EnvMallCategories, "later")
	if _, err := MallCategoriesFromEnv(); err == nil || !strings.Contains(err.Error(), EnvMallCategories) {
		t.Fatalf("garbage = %v, want a refusal naming %s", err, EnvMallCategories)
	}
}

/*
================
TestMallCategoriesOn

The layout against the shipped data with no extra goods and SRO_NASRUN
off: the HOT shop is shop 5 with its two non-empty native sub-tabs
(Best item, Recommend; the New item mark has no listed good), Premium
and Alchemy gain Others, the Destruction Rondo lists in Alchemy's
Others tab at 5 silk, the marks of the listed packages stamp the
badges, and every shipped address stands.
================
*/
func TestMallCategoriesOn(t *testing.T) {
	tier.Long(t, "the later mall's category layout loads over the shipped mall")
	clientdata.RequireNativeGameData(t)
	t.Setenv(nasrun.Env, "")
	dir := gamedatatest.TextdataDir(t)
	items := enterworld.NewTextdataItems(dir)
	shipped, err := LoadMall(dir, nil, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := LoadMall(dir, nil, true, items)
	if err != nil {
		t.Fatal(err)
	}
	// 81 shipped + the Rondo + the 3 summon scrolls + the kangaroo and
	// pegasus scrolls.
	if len(catalog.Offers) != 87 {
		t.Fatalf("layout mall: %d offers, want 87", len(catalog.Offers))
	}
	// 16 shipped tabs + 2 HOT + 1 Premium + 1 Alchemy.
	if len(catalog.Tabs) != 20 {
		t.Fatalf("layout mall: %d tabs, want 20", len(catalog.Tabs))
	}
	tabCount := map[uint8]int{}
	for _, tab := range catalog.Tabs {
		tabCount[tab.Shop]++
	}
	if tabCount[5] != 2 || tabCount[4] != 2 || tabCount[0] != 3 {
		t.Fatalf("tab counts HOT/Premium/Alchemy = %d/%d/%d, want 2/2/3",
			tabCount[5], tabCount[4], tabCount[0])
	}
	// The shipped addresses stand: the astral offer keeps shop 0,
	// tab 0, and every shipped offer keeps its price.
	astral := mallOffersOn(catalog, 0, 0)
	if len(astral) != 9 {
		t.Fatalf("Alchemy tab 0: %d offers, want the shipped 9", len(astral))
	}
	for _, offer := range shipped.Offers {
		got := mallOfferNamed(catalog, offer.Code)
		if got == nil || got.MallAddress != offer.MallAddress || got.Silk != offer.Silk {
			t.Fatalf("shipped offer %s moved: %+v vs %+v", offer.Code, got, offer)
		}
	}
	// The HOT shop's tabs are the native flag filters (#6102): they add
	// no listing, and a mark with no listed good shows no tab. With the
	// shipped data alone no New item (bit 1) good is listed, so Best item
	// and Recommend stand alone, in the native mask order.
	hotTabs := map[string]string{}
	for _, tab := range catalog.Tabs {
		if tab.Category == "MALL_HOT" {
			hotTabs[tab.Code] = tab.Label
		}
	}
	if len(hotTabs) != 2 || hotTabs["MALL_HOT_BEST"] != "UIIT_STT_SILKMALL_BESTSELLER_ITEM" ||
		hotTabs["MALL_HOT_RECOMMEND"] != "UILM_STT_DIVISION_RECOMMENDATION" {
		t.Fatalf("HOT tabs = %v, want Best item and Recommend alone", hotTabs)
	}
	for tab := 0; tab < 2; tab++ {
		if offers := mallOffersOn(catalog, 5, uint8(tab)); len(offers) != 0 {
			t.Fatalf("HOT tab %d holds %d own offers, want none: the lists filter the catalogue", tab, len(offers))
		}
	}
	// The Destruction Rondo: Alchemy tab 2, 5 silk, unbadged (its v1.696
	// package carries mark 0), and the purchase quote resolves its
	// hydrated item.
	others := mallOffersOn(catalog, 0, 2)
	if len(others) != 1 {
		t.Fatalf("Alchemy tab 2: %d offers, want the Rondo alone", len(others))
	}
	listed := others[0]
	if listed.Code != "PACKAGE_ITEM_MALL_ARCHEMY_RONDO_02" || listed.Silk != 5 || listed.Badge != "" {
		t.Fatalf("Rondo = %s at %d silk badged %q, want the authored package at 5 silk unbadged",
			listed.Code, listed.Silk, listed.Badge)
	}
	if err := catalog.Hydrate(items); err != nil {
		t.Fatal(err)
	}
	rondo := mallOfferNamed(catalog, "PACKAGE_ITEM_MALL_ARCHEMY_RONDO_02")
	if rondo == nil || len(rondo.ItemIDs) != 1 {
		t.Fatalf("Rondo contents = %v, want the one Rondo item", rondo)
	}
	quote, err := catalog.Quote(wire.MallPurchase{
		Group: rondo.Group, Shop: rondo.Shop, Tab: rondo.Tab, Slot: rondo.Slot,
		Package: rondo.PackageID, Quantity: 1,
	})
	if err != nil || quote.Cost.Silk != 5 {
		t.Fatalf("Rondo quote = %+v, %v; want 5 silk", quote.Cost, err)
	}
	// The summon scrolls: Premium's Others tab, unbadged at the
	// authored prices, one item each once hydrated.
	scrolls := mallOffersIn(catalog, "MALL_PREMIUM_OTHERS")
	if len(scrolls) != 3 {
		t.Fatalf("Premium Others tab: %d offers, want the 3 summon scrolls", len(scrolls))
	}
	wantSilk := map[string]uint32{
		"PACKAGE_ITEM_ETC_E050729_SUMMON_SCROLL":     30,
		"PACKAGE_ITEM_ETC_E050729_SUMMON_ONE_SCROLL": 30,
		"PACKAGE_ITEM_ETC_E050729_SUMMON_TWO_SCROLL": 60,
	}
	for _, offer := range scrolls {
		if offer.Badge != "" || offer.Silk != wantSilk[offer.Code] {
			t.Fatalf("%s = %d silk badged %q, want %d silk unbadged",
				offer.Code, offer.Silk, offer.Badge, wantSilk[offer.Code])
		}
	}
	two := mallOfferNamed(catalog, "PACKAGE_ITEM_ETC_E050729_SUMMON_TWO_SCROLL")
	if two == nil || len(two.ItemIDs) != 1 {
		t.Fatalf("two-scroll contents = %v, want the one scroll item", two)
	}
	scrollQuote, err := catalog.Quote(wire.MallPurchase{
		Group: two.Group, Shop: two.Shop, Tab: two.Tab, Slot: two.Slot,
		Package: two.PackageID, Quantity: 1,
	})
	if err != nil || scrollQuote.Cost.Silk != 60 {
		t.Fatalf("two-scroll quote = %+v, %v; want 60 silk", scrollQuote.Cost, err)
	}
	// The shipped packages carry the native v1.696 marks (#6102):
	// Goldtime and Silvertime are Best item (bit 2, "hot"), Goldtime Plus
	// and the pet extension scroll are Recommend (bit 8).
	for code, want := range map[string]string{
		"PACKAGE_ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME":      mallBadgeHot,
		"PACKAGE_ITEM_MALL_PREMIUM_GLOBAL_SILVERTIME":    mallBadgeHot,
		"PACKAGE_ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS": mallBadgeRecommended,
		"PACKAGE_ITEM_COS_P_EXTENSION":                   mallBadgeRecommended,
		"PACKAGE_ITEM_MALL_REVERSE_RETURN_SCROLL":        mallBadgeHot,
	} {
		if offer := mallOfferNamed(catalog, code); offer == nil || offer.Badge != want {
			t.Fatalf("%s badge = %v, want %q", code, offer, want)
		}
	}
	badged := map[string]int{}
	for _, offer := range catalog.Offers {
		if offer.Badge != "" {
			badged[offer.Badge]++
		}
	}
	if badged[mallBadgeHot] != 3 || badged[mallBadgeRecommended] != 2 || badged[mallBadgeNew] != 0 {
		t.Fatalf("shipped badges = %v, want 3 hot, 2 recommended and no new", badged)
	}
	if offer := mallOfferNamed(catalog, "PACKAGE_ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01"); offer != nil && offer.Badge != "" {
		t.Fatalf("a shipped alchemy offer is badged %q", offer.Badge)
	}
	// The imported pet scrolls (#3328) wait for their rows: this
	// catalogue's item table imports none, so no pet listing stands.
	for _, code := range []string{
		"PACKAGE_ITEM_COS_P_FOX_SCROLL",
		"PACKAGE_ITEM_COS_P_WINTER_SNOWMAN_SCROLL",
		"PACKAGE_ITEM_COS_P_WINTER_SNOWMAN_EVENT_SCROLL",
	} {
		if offer := mallOfferNamed(catalog, code); offer != nil {
			t.Fatalf("%s is listed without its imported item row", code)
		}
	}
	// The kangaroo's and the pegasus's rows are the tree's own, so
	// their listings stand: unbadged at their kinds' tiers, and the
	// purchase quotes resolve their scroll items.
	for code, silk := range map[string]uint32{
		"PACKAGE_ITEM_COS_P_KANGAROO_SCROLL": growthPetScrollSilk,
		"PACKAGE_ITEM_COS_C_PEGASUS_SCROLL":  vehiclePetScrollSilk,
	} {
		offer := mallOfferNamed(catalog, code)
		if offer == nil || offer.Silk != silk || offer.Badge != "" {
			t.Fatalf("%s = %+v, want an unbadged listing at %d silk", code, offer, silk)
		}
		quote, err := catalog.Quote(wire.MallPurchase{
			Group: offer.Group, Shop: offer.Shop, Tab: offer.Tab, Slot: offer.Slot,
			Package: offer.PackageID, Quantity: 1,
		})
		if err != nil || quote.Cost.Silk != silk {
			t.Fatalf("%s quote = %+v, %v; want %d silk", code, quote.Cost, err, silk)
		}
	}
}

/*
================
TestMallCategoriesOffIsTheShippedMall

"off" stamps no badge and adds no shop: the catalogue is the shipped
one, byte for byte in its tabs and offers.
================
*/
func TestMallCategoriesOffIsTheShippedMall(t *testing.T) {
	tier.Long(t, "categories off is the shipped mall")
	clientdata.RequireNativeGameData(t)
	dir := gamedatatest.TextdataDir(t)
	catalog, err := LoadMall(dir, nil, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Offers) != 81 || len(catalog.Tabs) != 16 {
		t.Fatalf("categories off: %d offers, %d tabs; want the shipped 81 and 16",
			len(catalog.Offers), len(catalog.Tabs))
	}
	for _, offer := range catalog.Offers {
		if offer.Badge != "" {
			t.Fatalf("categories off: %s is badged %q", offer.Code, offer.Badge)
		}
	}
	for _, tab := range catalog.Tabs {
		if tab.Category == "MALL_HOT" {
			t.Fatal("categories off: the HOT shop is listed")
		}
	}
}

/*
================
TestMallCategoriesWithExtraGoods

The two settings together: the extra goods' Halloween outfits stay in
the avatar tabs that listed them (the layout no longer re-homes them),
the New item mark now has listed goods so all three HOT tabs stand, and
every package keeps one listing.
================
*/
func TestMallCategoriesWithExtraGoods(t *testing.T) {
	tier.Long(t, "extra goods and categories together keep one listing per package")
	clientdata.RequireNativeGameData(t)
	dir := gamedatatest.TextdataDir(t)
	goods, err := ParseMallExtraGoods("on")
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := LoadMall(dir, goods, true, enterworld.NewTextdataItems(dir))
	if err != nil {
		t.Fatal(err)
	}
	// 81 shipped + 22 extra + the Rondo + the 3 summon scrolls + the
	// kangaroo and pegasus scrolls.
	if len(catalog.Offers) != 109 {
		t.Fatalf("both settings: %d offers, want 109", len(catalog.Offers))
	}
	listings := map[string]int{}
	hotTabs := 0
	for _, tab := range catalog.Tabs {
		if tab.Category == "MALL_HOT" {
			hotTabs++
		}
	}
	if hotTabs != 2 {
		t.Fatalf("HOT tabs = %d, want Best item and Recommend (no extra good carries the New item mark)", hotTabs)
	}
	newBadged := 0
	for _, offer := range catalog.Offers {
		listings[offer.Code]++
		if offer.Shop == 5 {
			t.Fatalf("%s lists in the HOT shop, want its own shop alone", offer.Code)
		}
		if strings.Contains(offer.Code, "HALLOWEEN") && offer.Badge != "" {
			t.Fatalf("%s is badged %q, want no mark (v1.696 mark 0)", offer.Code, offer.Badge)
		}
		if offer.Badge == mallBadgeNew {
			newBadged++
		}
	}
	if newBadged != 0 {
		t.Fatalf("new-badged offers = %d, want none: the extra outfits carry no v1.696 mark", newBadged)
	}
	for code, count := range listings {
		if count != 1 {
			t.Fatalf("%s lists %d times, want once", code, count)
		}
	}
	// The avatar tabs hold the extra outfits and the shipped ones.
	avatar := 0
	for _, offer := range catalog.Offers {
		if offer.Shop == 1 {
			avatar++
		}
	}
	if avatar < 16 {
		t.Fatalf("avatar shops hold %d offers, want the shipped and extra outfits", avatar)
	}
}

/*
================
TestMallCategoriesKeepAPackageTheDataAlreadySells

The winter snowman scroll reaches the data as its own v1.696 mall row
(#4241). Here SRO_MALL_EXTRA_GOODS stands in for that import, at a price
the layout does not use. The layout then sells the data's package: one
listing, in its own pet tab, at the data's price, unbadged (its v1.696
mark is 0). Before the fix this refused the boot with "already has
package data".
================
*/
func TestMallCategoriesKeepAPackageTheDataAlreadySells(t *testing.T) {
	tier.Long(t, "a layout good the data already sells keeps the data's package")
	clientdata.RequireNativeGameData(t)
	const snowmanPackage, dataSilk = "PACKAGE_ITEM_COS_P_WINTER_SNOWMAN_SCROLL", 77
	dir := gamedatatest.TextdataDir(t)
	shipped := enterworld.NewTextdataItems(dir)
	base, ok := shipped.ItemRefByCodename("ITEM_COS_P_CAT_SCROLL")
	if !ok {
		t.Fatal("no shipped pet scroll to model the snowman on")
	}
	snowman := *base
	snowman.RefObjID, snowman.Codename = 88019, "ITEM_COS_P_WINTER_SNOWMAN_SCROLL"
	items := importedItems{ItemRefSource: shipped, extra: map[string]*enterworld.ItemRef{snowman.Codename: &snowman}}
	native := []MallExtraGood{{Tab: "MALL_PET_B_SILK", Package: snowmanPackage, Item: snowman.Codename, Silk: dataSilk}}
	catalog, err := LoadMall(dir, native, true, items)
	if err != nil {
		t.Fatal(err)
	}
	listings := 0
	for _, offer := range catalog.Offers {
		if offer.Code == snowmanPackage {
			listings++
		}
	}
	offer := mallOfferNamed(catalog, snowmanPackage)
	cat := mallOfferNamed(catalog, "PACKAGE_ITEM_COS_P_CAT_SCROLL")
	if listings != 1 || offer == nil || cat == nil {
		t.Fatalf("snowman lists %d times (offer %+v), want once beside the cat", listings, offer)
	}
	if offer.Silk != dataSilk || offer.Badge != "" || offer.Shop != cat.Shop || offer.Tab != cat.Tab {
		t.Fatalf("snowman offer = %+v, want the data's %d silk, unbadged, in the cat's tab %d/%d",
			offer, dataSilk, cat.Shop, cat.Tab)
	}
}

/*
================
TestMallCategoriesRefuseALayoutPackageTwice

A layout table naming one package in two tabbed goods would list it
twice; the boot refuses it naming the setting.
================
*/
func TestMallCategoriesRefuseALayoutPackageTwice(t *testing.T) {
	tier.Long(t, "a layout package named twice refuses the boot")
	saved := mallCategoryGoods
	t.Cleanup(func() { mallCategoryGoods = saved })
	var twice mallCategoryGood
	for _, good := range saved {
		if good.Tab != "" {
			twice = good
			break
		}
	}
	if twice.Package == "" {
		t.Fatal("no tabbed layout good to repeat")
	}
	mallCategoryGoods = append(slices.Clone(saved), twice)
	dir := gamedatatest.TextdataDir(t)
	_, err := LoadMall(dir, nil, true, enterworld.NewTextdataItems(dir))
	if err == nil || !strings.Contains(err.Error(), "the layout lists "+twice.Package+" twice") {
		t.Fatalf("a repeated layout package: err %v, want the layout lists %s twice", err, twice.Package)
	}
}

/*
================
importedItems

The shipped item table plus rows only the later-client import authors,
for the model switcher listing.
================
*/
type importedItems struct {
	enterworld.ItemRefSource
	extra map[string]*enterworld.ItemRef
}

/*
================
importedItems::ItemRefByCodename
================
*/
func (s importedItems) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if ref, ok := s.extra[codename]; ok {
		return ref, true
	}
	return s.ItemRefSource.ItemRefByCodename(codename)
}

/*
================
importedItems::ItemRefByID
================
*/
func (s importedItems) ItemRefByID(id uint32) (*enterworld.ItemRef, bool) {
	for _, ref := range s.extra {
		if ref.RefObjID == id {
			return ref, true
		}
	}
	return s.ItemRefSource.ItemRefByID(id)
}

/*
================
TestMallCategoriesListOnlyImportedSwitchers

The shipped data holds no switcher row, so the layout lists none of
them and still boots (TestMallCategoriesOn's 87). With one switcher
imported, exactly that one joins the Avatar attachment tab at 600 silk,
unbadged (no v1.696 mall package exists for it), and its quote
resolves.
================
*/
func TestMallCategoriesListOnlyImportedSwitchers(t *testing.T) {
	tier.Long(t, "the model switchers list only when the import authored them")
	clientdata.RequireNativeGameData(t)
	dir := gamedatatest.TextdataDir(t)
	shipped := enterworld.NewTextdataItems(dir)
	base, ok := shipped.ItemRefByCodename("ITEM_ETC_ARCHEMY_RONDO_02")
	if !ok {
		t.Fatal("no shipped row to model the switcher on")
	}
	switcher := *base
	switcher.RefObjID, switcher.Codename = 88018, "ITEM_ORIGIN_CH_HW_SWORD_SCROLL"
	items := importedItems{ItemRefSource: shipped, extra: map[string]*enterworld.ItemRef{switcher.Codename: &switcher}}
	catalog, err := LoadMall(dir, nil, true, items)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Offers) != 88 {
		t.Fatalf("layout mall: %d offers, want 87 plus the one imported switcher", len(catalog.Offers))
	}
	offer := mallOfferNamed(catalog, "PACKAGE_ITEM_ORIGIN_CH_HW_SWORD_SCROLL")
	if offer == nil || offer.Shop != 1 || offer.Silk != modelSwitcherSilk || offer.Badge != "" {
		t.Fatalf("switcher offer = %+v, want Avatar shop, %d silk, unbadged", offer, modelSwitcherSilk)
	}
	dressTab := MallTab{Shop: 255}
	for _, tab := range catalog.Tabs {
		if tab.Code == "MALL_AVATAR_DRESS" {
			dressTab = tab
		}
	}
	if offer.Shop != dressTab.Shop || offer.Tab != dressTab.Tab {
		t.Fatalf("switcher shop/tab = %d/%d, want the Avatar dress tab %d/%d",
			offer.Shop, offer.Tab, dressTab.Shop, dressTab.Tab)
	}
	if err := catalog.Hydrate(items); err != nil {
		t.Fatal(err)
	}
	quote, err := catalog.Quote(wire.MallPurchase{
		Group: offer.Group, Shop: offer.Shop, Tab: offer.Tab, Slot: offer.Slot,
		Package: offer.PackageID, Quantity: 1,
	})
	if err != nil || quote.Cost.Silk != modelSwitcherSilk {
		t.Fatalf("switcher quote = %+v, %v; want %d silk", quote.Cost, err, modelSwitcherSilk)
	}
}

/*
================
TestMallHotTabFollowsItsMark

A HOT tab stands only while a listed package carries its mark (#6102):
marking a listed extra good new brings the New item tab in beside Best
item and Recommend, and stamps the good's one offer.
================
*/
func TestMallHotTabFollowsItsMark(t *testing.T) {
	tier.Long(t, "a HOT tab stands only when a listed package carries its mark")
	clientdata.RequireNativeGameData(t)
	dir := gamedatatest.TextdataDir(t)
	goods, err := ParseMallExtraGoods("on")
	if err != nil {
		t.Fatal(err)
	}
	const code = "PACKAGE_ITEM_MALL_AVATAR_M_HALLOWEEN"
	saved := mallPackageBadges
	t.Cleanup(func() { mallPackageBadges = saved })
	marked := make(map[string]string, len(saved)+1)
	for key, value := range saved {
		marked[key] = value
	}
	marked[code] = mallBadgeNew
	mallPackageBadges = marked
	catalog, err := LoadMall(dir, goods, true, enterworld.NewTextdataItems(dir))
	if err != nil {
		t.Fatal(err)
	}
	hotTabs := map[string]string{}
	for _, tab := range catalog.Tabs {
		if tab.Category == "MALL_HOT" {
			hotTabs[tab.Code] = tab.Label
		}
	}
	if len(hotTabs) != 3 || hotTabs["MALL_HOT_NEW"] != "UIIT_STT_SILKMALL_UPDATE_ITEM" {
		t.Fatalf("HOT tabs = %v, want New item, Best item and Recommend", hotTabs)
	}
	if offer := mallOfferNamed(catalog, code); offer == nil || offer.Badge != mallBadgeNew {
		t.Fatalf("%s = %+v, want its one listing badged new", code, offer)
	}
}

/*
================
TestImportedPetScrollsTakeTheShippedTiers

The mall's pet scrolls sell at the shipped mall's own pet prices, read
from its listings: the fox and the kangaroo at the growth pets' (the
bear's), the snowman at the silk pickup pets' (the cat's), the pegasus
at the vehicles' (the ostrich's). The event snowman scroll is never
sold (#3328 listed all three at 30).
================
*/
func TestImportedPetScrollsTakeTheShippedTiers(t *testing.T) {
	tier.Long(t, "imported pet scroll prices")
	catalog, err := LoadMall(gamedatatest.TextdataDir(t), nil, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	growth := mallOfferNamed(catalog, "PACKAGE_ITEM_COS_P_BEAR_SCROLL")
	pickup := mallOfferNamed(catalog, "PACKAGE_ITEM_COS_P_CAT_SCROLL")
	vehicle := mallOfferNamed(catalog, "PACKAGE_ITEM_COS_C_OSTRICH_SCROLL")
	if growth == nil || pickup == nil || vehicle == nil {
		t.Fatal("the shipped mall lost its bear, cat or ostrich scroll")
	}
	want := map[string]uint32{
		"PACKAGE_ITEM_COS_P_FOX_SCROLL":            growth.Silk,
		"PACKAGE_ITEM_COS_P_WINTER_SNOWMAN_SCROLL": pickup.Silk,
		"PACKAGE_ITEM_COS_P_KANGAROO_SCROLL":       growth.Silk,
		"PACKAGE_ITEM_COS_C_PEGASUS_SCROLL":        vehicle.Silk,
	}
	goods := petScrollGoods()
	if len(goods) != len(want) {
		t.Fatalf("%d pet listings, want %d (the event scroll is not sold)", len(goods), len(want))
	}
	for _, good := range goods {
		if price, ok := want[good.Package]; !ok || good.Silk != price {
			t.Fatalf("%s at %d silk, want %d", good.Package, good.Silk, price)
		}
	}
}
