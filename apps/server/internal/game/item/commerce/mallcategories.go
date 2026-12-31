/*
===========================================================================

mallcategories.go - the later client's Item Mall categories (SRO_MALL_CATEGORIES)

The v1.696 mall's own layout (owner ask 2026-11-12, issue #3257;
native standing since #3916 - the earlier "port-only" note measured
against v1.150 alone). The later mall's left rail - Expendables,
Avatar, Pet, Premium, Alchemy and the HOT shop - with sub-category
tabs (HOT: New item, Best item, Recommend; Premium: Premium,
Awakening Item, Others when the v1.696 Nasrun tabs are carried,
otherwise Premium, Others; Alchemy: Astral, Immortal, Others), item
search and the N/H/R goods badges. v1.150's mall has no HOT shop, one
Premium tab and two Alchemy tabs, so the category structure is
authored here as the shipped data would carry it, exactly like
SRO_MALL_EXTRA_GOODS authors its rows (mallextra.go). The layout
stands by default; an operator's "off" adds no category rows or
badges and keeps the shipped catalogue. The separately gated Nasrun
shelves and authored jewel still apply.

The HOT shop's lists are the native client's own (issue #6102, v1.696
client CIFNewItemMallShopSlot fill 0x7de360, sub-tab builder 0x7da6d0):
a package joins a HOT list by the flag word in refpackageitem column 4
(client row parser 0xc212d0, read as word [obj+0x28]) - bit 1 New item, bit 2
Best item, bit 4 Sale item, bit 8 Recommend, bit 16 quantity-limited
and bit 32 period-limited (16 and 32 share the Limited Sales list);
the lists filter the catalogue and add no listing of their own, and a
list with no goods shows no tab. The shipped v1.150 refpackageitem
rows all carry 0, and the v1.696 data sets bit 1 on 39 packages, bit 2
on 8, bit 8 on 8 and bit 32 on 83 (never 4 or 16). mallPackageBadges
below holds the marks of the marked packages the shipped catalogue
lists: "new" (bit 1), "hot" (bit 2, the client's H mark of the Best
item goods) and "recommended" (bit 8). The HOT tabs (mallHotTabBadge)
and dropEmptyLayoutTabs read them, so the visible lists are New item,
Best item and Recommend, in the native mask order, with the native
English captions in the client.

The layout below is the whole authored structure. The HOT shop is
appended after the five shipped shops, so every shipped shop, tab and
slot address keeps its number and prices and purchases resolve as
before. One package keeps one listing, so the basket and the purchase
quote see each package once; a badge stamps that listing. The
Destruction Rondo is listed by this layout
(PACKAGE_ITEM_MALL_ARCHEMY_RONDO_02 for ITEM_ETC_ARCHEMY_RONDO_02,
which the alchemy Dissolve already honours) at the alchemy stones'
5-silk tier. Prices are the packages' own authored ones.

The gears magic stones were dropped from the listing (owner decision
2026-11-28, #3257): the v1.696 client has no shop, package or price
row for them. The import keeps their item rows so stones already
bought stay valid on the alchemy path. Premium uses the carried v1.696
tabs or adds only Others, with no Gears tab. Layout tabs stand only
when goods land in them, or for a HOT tab when its badge has a listed
good (dropEmptyLayoutTabs). The sixteen weapon model switchers are
port-only: no v1.696 mall table has an ITEM_ORIGIN_* package, so they
list in the Avatar shop's attachment tab at 600 silk; their use is
action/modelswitcher.go. Their rows ride the optional later-client
import, so a catalogue built without it lists none of them rather
than refusing the boot (Imported below). The summon scrolls stand in
the carried Nasrun Others tab, or the layout's Others tab without it:
the three shipped ITEM_ETC_E050729_SUMMON*_SCROLL rows no native family
serves, priced 30 silk (1 and 5 people use) and 60 (2 people use);
they summon strong monsters (#4030), and their use is
action/summonscroll.go, behind this same setting.

The carried Devil's Spirit mall rows follow SRO_NASRUN independently
of this layout. With this layout on, addNasrunMallRows adds the
authored jewel offer unless SRO_NASRUN_UNIQUE_DROPS is on; that rule
also hides Awakening Item. The Joon and Firespirits summon scrolls
have no row in any source this build reads and wait for one; no rows
are invented.

===========================================================================
*/
package commerce

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/enterworld"
)

// EnvMallCategories names the setting: "off" keeps the v1.150 mall's
// catalogue (its goods still list under the five category codes the
// two rails share; the native HOT and bundle tabs list nothing in the
// later rail); "on" and unset author the later mall's categories (the
// v1.696 mall's own rail, HOT shop included - #3916), so the switch is
// an operator opt-out, not a feature gate.
const EnvMallCategories = "SRO_MALL_CATEGORIES"

// The badges a catalogue row may carry (client contracts/item-mall.ts).
const (
	mallBadgeNew         = "new"
	mallBadgeHot         = "hot"
	mallBadgeRecommended = "recommended"
)

/*
================
mallCategoryTab

One authored tab of the layout: its shop, code and the label the
shipped string table already holds. Premium always reads these labels;
HOT and Alchemy may use the later names from mallTabCaptionLater.
================
*/
type mallCategoryTab struct {
	Shop  string
	Code  string
	Group string
	Label string
}

/*
================
mallCategoryGood

One authored listing: a package placed in a tab, badged when the HOT
shop or the new stock calls for it. Item and Silk author a package
the shipped data lacks (authorMallPackage).
================
*/
type mallCategoryGood struct {
	Tab     string
	Package string
	Item    string
	Silk    uint32
	Badge   string
	// Imported marks an Item that only the optional later-client
	// import authors: without its row the listing is skipped, not
	// refused, so a build without the archive boots the rest.
	Imported bool
}

// ModelSwitcherItems are the sixteen weapon model switchers the later
// mall sells (issue #3257): six Chinese and ten European weapon and
// shield types. action/modelswitcher.go serves their use.
var ModelSwitcherItems = []string{
	"ITEM_ORIGIN_CH_HW_SWORD_SCROLL", "ITEM_ORIGIN_CH_HW_BLADE_SCROLL",
	"ITEM_ORIGIN_CH_HW_TBLADE_SCROLL", "ITEM_ORIGIN_CH_HW_SPEAR_SCROLL",
	"ITEM_ORIGIN_CH_HW_BOW_SCROLL", "ITEM_ORIGIN_CH_HW_SHIELD_SCROLL",
	"ITEM_ORIGIN_EU_HW_DAGGER_SCROLL", "ITEM_ORIGIN_EU_HW_SWORD_SCROLL",
	"ITEM_ORIGIN_EU_HW_TSWORD_SCROLL", "ITEM_ORIGIN_EU_HW_AXE_SCROLL",
	"ITEM_ORIGIN_EU_HW_CROSSBOW_SCROLL", "ITEM_ORIGIN_EU_HW_DARKSTAFF_SCROLL",
	"ITEM_ORIGIN_EU_HW_TSTAFF_SCROLL", "ITEM_ORIGIN_EU_HW_HARP_SCROLL",
	"ITEM_ORIGIN_EU_HW_STAFF_SCROLL", "ITEM_ORIGIN_EU_HW_SHIELD_SCROLL",
}

// modelSwitcherSilk is the later mall's price of every switcher.
const modelSwitcherSilk = 600

var mallCategoryTabs = []mallCategoryTab{
	// The HOT shop, appended after the shipped shops (shop index 5).
	// Its tabs hold no listings: each one filters the catalogue by
	// the package mark mallHotTabBadge names (native mask order).
	{Shop: "MALL_HOT", Code: "MALL_HOT_NEW", Group: "MALL_HOT_GROUP1", Label: "UIIT_STT_SILKMALL_UPDATE_ITEM"},
	{Shop: "MALL_HOT", Code: "MALL_HOT_BEST", Group: "MALL_HOT_GROUP1", Label: "UIIT_STT_SILKMALL_BESTSELLER_ITEM"},
	{Shop: "MALL_HOT", Code: "MALL_HOT_RECOMMEND", Group: "MALL_HOT_GROUP1", Label: "UILM_STT_DIVISION_RECOMMENDATION"},
	// Premium gains Others only when the carried Nasrun Others tab is absent.
	{Shop: "MALL_PREMIUM", Code: "MALL_PREMIUM_OTHERS", Group: "MALL_PREMIUM_GROUP1", Label: "UIIT_STT_SILKMALL_ETC"},
	// Alchemy gains Others after Astral and Athanasia (Immortal).
	{Shop: "MALL_ARCHEMY", Code: "MALL_ARCHEMY_OTHERS", Group: "MALL_ARCHEMY_GROUP1", Label: "UIIT_STT_SILKMALL_ETC"},
}

// mallCategoryGoods holds the layout's authored listings: the rows
// below plus the model switcher and pet scroll listings.
var mallCategoryGoods = slices.Concat(mallLayoutGoods, modelSwitcherGoods(), petScrollGoods())

/*
================
mallPackageBadges

The native package marks of the packages the shipped catalogue lists
(issue #6102): v1.696 refpackageitem column 4, bit 1 "new" (N), bit 2
"hot" (H, the Best item goods), bit 8 "recommended" (R). The mark
stamps a listed package's one offer; an unlisted package has none. The
v1.696 data also sets bit 32 (period-limited) on 83 packages and bit 1
and 8 on further packages the shipped v1.150 tree does not carry.
================
*/
var mallPackageBadges = map[string]string{
	// New item (bit 1): the 27 avatar goods in the shipped tree.
	"PACKAGE_ITEM_MALL_AVATAR_M_ARABIANDRESS":          mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_ARABIANDRESS_ATTACH":   mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_ARABIANDRESS_HAT":      mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_ARABIANDRESS":          mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_ARABIANDRESS_ATTACH":   mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_ARABIANDRESS_HAT":      mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_EARTHSPIRIT":           mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_EARTHSPIRIT_ATTACH":    mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_EARTHSPIRIT_HAT":       mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_EARTHSPIRIT":           mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_EARTHSPIRIT_ATTACH":    mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_EARTHSPIRIT_HAT":       mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_NEWDEVIL":              mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_NEWDEVIL_HAT":          mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_NEWDEVIL":              mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_NEWDEVIL_HAT":          mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_PIRATECREW_2":          mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_PIRATECREW_HAT_2":      mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_PIRATECREW_2":          mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_PIRATECREW_HAT_2":      mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_SAINTWARRIOR":          mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_SAINTWARRIOR_ATTACH":   mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_M_SAINTWARRIOR_HAT":      mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_SAINTWARRIOR":          mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_SAINTWARRIOR_ATTACH":   mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_SAINTWARRIOR_HAT":      mallBadgeNew,
	"PACKAGE_ITEM_MALL_AVATAR_W_HALLOWEENDRESS_ATTACH": mallBadgeNew,
	// Best item (bit 2).
	"PACKAGE_ITEM_MALL_GACHA_CARD":                mallBadgeHot,
	"PACKAGE_ITEM_MALL_REVERSE_RETURN_SCROLL":     mallBadgeHot,
	"PACKAGE_ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME":   mallBadgeHot,
	"PACKAGE_ITEM_MALL_PREMIUM_GLOBAL_SILVERTIME": mallBadgeHot,
	// Recommend (bit 8).
	"PACKAGE_ITEM_COS_P_EXTENSION":                   mallBadgeRecommended,
	"PACKAGE_ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS": mallBadgeRecommended,
	"PACKAGE_ITEM_MALL_AVATAR_M_NASRUN":              mallBadgeRecommended,
	"PACKAGE_ITEM_MALL_AVATAR_W_NASRUN":              mallBadgeRecommended,
}

// mallHotTabBadge names the badge a HOT shop tab filters by.
var mallHotTabBadge = map[string]string{
	"MALL_HOT_NEW":       mallBadgeNew,
	"MALL_HOT_BEST":      mallBadgeHot,
	"MALL_HOT_RECOMMEND": mallBadgeRecommended,
}

var mallLayoutGoods = []mallCategoryGood{
	// The summon scrolls (issue #3257): shipped items no native
	// family serves, monster summons for 1, 2 and 5 people (#4030):
	// 30 silk, 60 for the 2 people scroll, 30 for 5. They share the
	// carried Nasrun Others tab when present. Their use is
	// action/summonscroll.go behind this same setting.
	{Tab: "MALL_PREMIUM_OTHERS", Package: "PACKAGE_ITEM_ETC_E050729_SUMMON_SCROLL",
		Item: "ITEM_ETC_E050729_SUMMON_SCROLL", Silk: 30},
	{Tab: "MALL_PREMIUM_OTHERS", Package: "PACKAGE_ITEM_ETC_E050729_SUMMON_ONE_SCROLL",
		Item: "ITEM_ETC_E050729_SUMMON_ONE_SCROLL", Silk: 30},
	{Tab: "MALL_PREMIUM_OTHERS", Package: "PACKAGE_ITEM_ETC_E050729_SUMMON_TWO_SCROLL",
		Item: "ITEM_ETC_E050729_SUMMON_TWO_SCROLL", Silk: 60},
	// The Destruction Rondo, first listed by this layout (issue #3257
	// line 2): the item ships in v1.150 and Dissolve honours it; only a
	// mall package was missing. 5 silk, the astral stones' tier.
	{Tab: "MALL_ARCHEMY_OTHERS", Package: "PACKAGE_ITEM_MALL_ARCHEMY_RONDO_02",
		Item: "ITEM_ETC_ARCHEMY_RONDO_02", Silk: 5},
}

/*
================
modelSwitcherGoods

One Avatar > Dress listing per switcher, each its own authored
package, PACKAGE_ plus the item codename. Port-only: the v1.696 mall
tables carry no ITEM_ORIGIN_* package, so the goods have no native
HOT tab or mark, and v1.150's avatar shop has no attachment tab.
================
*/
func modelSwitcherGoods() []mallCategoryGood {
	goods := make([]mallCategoryGood, 0, len(ModelSwitcherItems))
	for _, item := range ModelSwitcherItems {
		goods = append(goods, mallCategoryGood{Tab: "MALL_AVATAR_DRESS", Package: "PACKAGE_" + item,
			Item: item, Silk: modelSwitcherSilk, Imported: true})
	}
	return goods
}

// PetScrollItems are the summon scrolls of the pet kinds the mall
// sells: the fox, an attack (growth) pet, and the winter snowman, a
// pickup pet with an event copy of its scroll, both imported from the
// later sources (#3328: scripts/content/pet_import.py), plus the kangaroo, a
// growth pet, and the pegasus, a vehicle, whose rows the native tree
// already carries (#4240 part 3). Each names its kind in itemdata
// column 119, so the persistent summoner serves it once its rows are
// in the tree.
var PetScrollItems = []string{
	"ITEM_COS_P_FOX_SCROLL",
	"ITEM_COS_P_WINTER_SNOWMAN_SCROLL",
	"ITEM_COS_P_WINTER_SNOWMAN_EVENT_SCROLL",
	"ITEM_COS_P_KANGAROO_SCROLL",
	"ITEM_COS_C_PEGASUS_SCROLL",
}

// The shipped mall's pet tiers: every growth (attack) pet scroll is
// 130 silk (bear, kangaroo, penguin, raven), every silk pickup pet 88
// (cat, brownie, pink pig, rabbit) and every vehicle scroll 1
// (scarabaeus, tiger, ostrich). The v1.696 client sells its winter
// snowman at the same 88 and its whole vehicle tab at the same 1; its
// fox has no real price (a 9999999 placeholder), so the fox takes its
// kind's tier, while its kangaroo is a real 130 and its pegasus a
// real 1.
const (
	growthPetScrollSilk  = 130
	pickupPetScrollSilk  = 88
	vehiclePetScrollSilk = 1
)

/*
================
petScrollGoods

One Pet-shop listing per pet scroll the later mall sells, in the tabs
the shipped mall keeps for its own kinds and at their tier: growth
pets in MALL_PET_A_GROWTH, the silk pickup pets in MALL_PET_B_SILK,
vehicles in MALL_PET_C_VEHICLE. The event copy of the snowman scroll
has no mall row in the v1.696 client, so it is not listed. The
kangaroo's and the pegasus's packages already stand in the tree's own
data (at these same prices), so the layout only lists them; the rows
stand only when the item is in the tree (Imported), so a build
without the fox's and snowman's later source lists neither of those
and still boots.
================
*/
func petScrollGoods() []mallCategoryGood {
	return []mallCategoryGood{
		{Tab: "MALL_PET_A_GROWTH", Package: "PACKAGE_ITEM_COS_P_FOX_SCROLL",
			Item: "ITEM_COS_P_FOX_SCROLL", Silk: growthPetScrollSilk, Imported: true},
		{Tab: "MALL_PET_B_SILK", Package: "PACKAGE_ITEM_COS_P_WINTER_SNOWMAN_SCROLL",
			Item: "ITEM_COS_P_WINTER_SNOWMAN_SCROLL", Silk: pickupPetScrollSilk, Imported: true},
		{Tab: "MALL_PET_A_GROWTH", Package: "PACKAGE_ITEM_COS_P_KANGAROO_SCROLL",
			Item: "ITEM_COS_P_KANGAROO_SCROLL", Silk: growthPetScrollSilk, Imported: true},
		{Tab: "MALL_PET_C_VEHICLE", Package: "PACKAGE_ITEM_COS_C_PEGASUS_SCROLL",
			Item: "ITEM_COS_C_PEGASUS_SCROLL", Silk: vehiclePetScrollSilk, Imported: true},
	}
}

/*
================
MallCategoriesFromEnv

The later categories are the mall's standing layout (#3916): "on" and
unset author them; only an explicit "off" keeps the shipped mall.
================
*/
func MallCategoriesFromEnv() (bool, error) {
	return switchFromEnv(EnvMallCategories, true)
}

/*
================
addMallCategoryRows

Writes the layout's shops, tabs and listings into the reference tables
as the shipped data would carry them, after SRO_MALL_EXTRA_GOODS wrote
its rows: a layout package already listed in a mall tab gives up that
listing to its layout tab (the Halloween outfits leave the avatar
tabs), so no package is ever listed twice. Badge-only goods (the
Recommended picks) must already be listed; they gain no row. Returns
each authored package's badge for LoadMall to stamp on its one offer.
A layout package whose data is missing refuses the boot naming the
setting, like a bad extra-goods entry. Premium's fallback Others tab
and its goods resolve through resolveMallCategoryTab, so carried
v1.696 tabs never gain a second Others tab. Optional badge-only goods
are skipped when their imported item or existing listing is absent.

A good the layout would author (Item set) whose package the data
already carries is sold as the data has it: the layout writes no second
package and keeps the data's price, and only lists it in its layout tab
with its badge. Since #4241 the build imports the v1.696 mall row for
the winter snowman scroll (MALL_PET_B_SILK, 88 silk, the layout's own
tab and price), and authoring it again refused the GameWorld boot
("already has package data"). A later native row wins over the
layout's stand-in. The data's own mall listing was removed with the
others above, so the layout's row is its one listing. The layout
naming one package in two tabbed goods is still refused.
================
*/
func addMallCategoryRows(tables map[string][][]string, refs enterworld.ItemRefSource) (map[string]string, error) {
	shops := map[string]bool{}
	for _, row := range tables["refmappingshopgroup"] {
		if len(row) >= 4 && row[2] == mallGroupCode {
			shops[row[3]] = true
		}
	}
	tabs := map[string]bool{}
	for _, row := range tables["refshoptab"] {
		if len(row) >= 4 {
			tabs[row[3]] = true
		}
	}
	authored := map[string]bool{}
	nextPackageID := uint64(0)
	for _, row := range tables["refpackageitem"] {
		if len(row) >= 4 {
			authored[row[3]] = true
		}
		if len(row) >= 3 {
			if id, err := strconv.ParseUint(row[2], 10, 32); err == nil && id >= nextPackageID {
				nextPackageID = id + 1
			}
		}
	}
	// The listings the layout owns: each layout package's mall listing
	// is removed before its own row is written.
	mallTabs := map[string]bool{}
	for code := range tabs {
		if strings.HasPrefix(code, "MALL_") {
			mallTabs[code] = true
		}
	}
	layoutGoods := styleCategories(mallCategoryGoods)
	for _, good := range layoutGoods {
		if good.Tab == "" {
			continue
		}
		kept := tables["refshopgoods"][:0]
		for _, row := range tables["refshopgoods"] {
			if len(row) >= 4 && row[3] == good.Package && mallTabs[row[2]] {
				continue
			}
			kept = append(kept, row)
		}
		tables["refshopgoods"] = kept
	}
	// The new shops and their tab groups, appended in row order so the
	// shipped shop indices stand. The HOT shop is new; the Premium and
	// Alchemy tab rows join their shipped shop's group.
	newShop := map[string]bool{}
	for _, tab := range mallCategoryTabs {
		if resolveMallCategoryTab(tab.Code, tabs) != tab.Code {
			continue
		}
		if !shops[tab.Shop] && !newShop[tab.Shop] {
			tables["refmappingshopgroup"] = append(tables["refmappingshopgroup"],
				[]string{"1", "11", mallGroupCode, tab.Shop})
			tables["refmappingshopwithtab"] = append(tables["refmappingshopwithtab"],
				[]string{"1", "11", tab.Shop, tab.Group})
			newShop[tab.Shop] = true
		}
		if tabs[tab.Code] {
			return nil, fmt.Errorf("%s: the shipped mall already has tab %s", EnvMallCategories, tab.Code)
		}
		tabs[tab.Code] = true
		tables["refshoptab"] = append(tables["refshoptab"],
			[]string{"1", "11", "0", tab.Code, tab.Group, tab.Label})
	}
	next := map[string]int{}
	listed := map[string]bool{}
	for _, row := range tables["refshopgoods"] {
		if len(row) < 5 || !tabs[row[2]] {
			continue
		}
		listed[row[3]] = true
		if slot, err := strconv.Atoi(row[4]); err == nil && slot+1 > next[row[2]] {
			next[row[2]] = slot + 1
		}
	}
	badges := map[string]string{}
	laidOut := map[string]bool{}
	for _, good := range layoutGoods {
		good.Tab = resolveMallCategoryTab(good.Tab, tabs)
		if good.Tab != "" {
			if laidOut[good.Package] {
				return nil, fmt.Errorf("%s: the layout lists %s twice", EnvMallCategories, good.Package)
			}
			laidOut[good.Package] = true
		}
		if good.Imported && !itemRefPresent(refs, good.Item) {
			continue
		}
		if good.Imported && good.Tab == "" && !listed[good.Package] {
			continue
		}
		if good.Tab == "" {
			if !listed[good.Package] {
				return nil, fmt.Errorf("%s: %s is not listed in the mall", EnvMallCategories, good.Package)
			}
			continue
		}
		if good.Item != "" && !authored[good.Package] {
			entry := MallExtraGood{Tab: good.Tab, Package: good.Package, Item: good.Item, Silk: good.Silk}
			if err := authorMallPackage(tables, entry, refs, uint32(nextPackageID)); err != nil {
				return nil, err
			}
			authored[good.Package] = true
			nextPackageID++
		} else if !authored[good.Package] {
			return nil, fmt.Errorf("%s: %s has no package data", EnvMallCategories, good.Package)
		}
		tables["refshopgoods"] = append(tables["refshopgoods"],
			[]string{"1", "11", good.Tab, good.Package, strconv.Itoa(next[good.Tab])})
		next[good.Tab]++
		listed[good.Package] = true
	}
	// Badges are the native package marks (mallPackageBadges), stamped
	// only on packages the final catalogue lists.
	listedNow := map[string]bool{}
	for _, row := range tables["refshopgoods"] {
		if len(row) >= 4 {
			listedNow[row[3]] = true
		}
	}
	marked := map[string]bool{}
	for code, badge := range mallPackageBadges {
		if listedNow[code] {
			badges[code] = badge
			marked[badge] = true
		}
	}
	badgeTabs := map[string]bool{}
	for _, tab := range mallCategoryTabs {
		if badge := mallHotTabBadge[tab.Code]; badge != "" && marked[badge] {
			badgeTabs[tab.Code] = true
		}
	}
	dropEmptyLayoutTabs(tables, newShop, badgeTabs)
	return badges, nil
}

/*
================
dropEmptyLayoutTabs

Takes back every layout tab no good landed in, and every shop the layout
added whose tabs all went with them (#4846). Imported goods are gated,
so a tab can end with nothing to sell: a build without the later-client
import can empty a layout shelf. The v1.150 mall makes one tab button
per tab row and never counts the goods
(client CIFItemMallShop_CreateTabs 0x6c76f0, its count read by
client ItemMallShopData_GetTabList 0x817630), so the shipped data,
which has no empty tab, is the only thing that kept the native mall
from showing one. The layout is ours,
so it writes no empty tab. Shipped tabs and shops are never touched,
and every shipped address keeps its number, since only appended rows
can go.
================
*/
func dropEmptyLayoutTabs(tables map[string][][]string, newShop map[string]bool, badgeTabs map[string]bool) {
	filled := map[string]bool{}
	for _, row := range tables["refshopgoods"] {
		if len(row) > 2 {
			filled[row[2]] = true
		}
	}
	for code := range badgeTabs {
		filled[code] = true
	}
	empty := map[string]bool{}
	kept := map[string]bool{}
	for _, tab := range mallCategoryTabs {
		if filled[tab.Code] {
			kept[tab.Shop] = true
		} else {
			empty[tab.Code] = true
		}
	}
	tabs := tables["refshoptab"][:0]
	for _, row := range tables["refshoptab"] {
		if len(row) > 3 && empty[row[3]] {
			continue
		}
		tabs = append(tabs, row)
	}
	tables["refshoptab"] = tabs
	for shop := range newShop {
		if kept[shop] {
			continue
		}
		groups := tables["refmappingshopgroup"][:0]
		for _, row := range tables["refmappingshopgroup"] {
			if len(row) >= 4 && row[2] == mallGroupCode && row[3] == shop {
				continue
			}
			groups = append(groups, row)
		}
		tables["refmappingshopgroup"] = groups
		withTab := tables["refmappingshopwithtab"][:0]
		for _, row := range tables["refmappingshopwithtab"] {
			if len(row) >= 4 && row[2] == shop {
				continue
			}
			withTab = append(withTab, row)
		}
		tables["refmappingshopwithtab"] = withTab
	}
}

/*
================
resolveMallCategoryTab

Premium shares the carried v1.696 Others tab when present. The same
rule skips the fallback tab row and directs its summon scrolls there.
================
*/
func resolveMallCategoryTab(code string, tabs map[string]bool) string {
	if code == "MALL_PREMIUM_OTHERS" && tabs["MALL_PREMIUM_NASRUN_ETC"] {
		return "MALL_PREMIUM_NASRUN_ETC"
	}
	return code
}

/*
================
itemRefPresent

Whether the item table holds this codename: the gate an Imported
good lists behind, so a catalogue built without the later-client
import skips its listing instead of refusing the boot.
================
*/
func itemRefPresent(refs enterworld.ItemRefSource, codename string) bool {
	if refs == nil {
		return false
	}
	ref, ok := refs.ItemRefByCodename(codename)
	return ok && ref != nil
}
