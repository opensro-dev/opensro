/*
===========================================================================

mallcatalog.go - authored v1.150 mall shop addresses and package prices

The GROUP_MALL mapping owns shop indices. Tab order comes from reference data,
not category names, UI ordering or a flattened merchant catalogue.

===========================================================================
*/

package commerce

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/nasrun"
)

const mallGroupCode = "GROUP_MALL"

/*
================
MallAddress

Client 7058E0 resolves these indices; the reference server validates the
registered shop before dispatching its ordinary package purchase machinery.
================
*/
type MallAddress struct {
	Group uint16 `json:"group"`
	Shop  uint8  `json:"shop"`
	Tab   uint8  `json:"tab"`
	Slot  uint8  `json:"slot"`
}

/*
================
MallTab
================
*/
type MallTab struct {
	Shop     uint8  `json:"shop"`
	Tab      uint8  `json:"tab"`
	Category string `json:"category"`
	Label    string `json:"label"`
	Code     string `json:"-"`
}

/*
================
MallPackage

Currency bits 2, 4 and 16 are Silk, Gift Silk and optional points respectively
(client 6BD020 / 6BFD00). Zero amounts still preserve currency eligibility.
================
*/
type MallPackage struct {
	StyleBound   bool      `json:"styleBound,omitempty"`
	Travel       bool      `json:"-"`
	CurrencyMask uint8     `json:"currencyMask"`
	Contents     []Content `json:"-"`
	ItemIDs      []uint32  `json:"itemIds"`
	MallAddress
	PurchaseLimit uint16 `json:"purchaseLimit"`
	PackageID     uint32 `json:"packageId"`
	Name          string `json:"name"`
	Description   string `json:"description"`
	Icon          string `json:"icon"`
	Silk          uint32 `json:"silk"`
	GiftSilk      uint32 `json:"giftSilk"`
	AllowsPoints  bool   `json:"allowsPoints"`
	// Badge is the later client's N/H/R mark on the goods (issue
	// #3257): "new", "hot" or "recommended", stamped by the categories
	// layout (mallcategories.go); "" - and no JSON field - otherwise.
	Badge string `json:"badge,omitempty"`
	// Gender is the package's wearer sex for the renewal mall's filter
	// (issue #4480, port-only): "male" or "female" when a content item's
	// own ReqGender says so, read in Hydrate from the item reference,
	// never from a package or item name; "" - and no JSON field - for
	// ungendered packages. A client predating the field ignores it.
	Gender string `json:"gender,omitempty"`
	// Count is how many of its one item the package delivers when that
	// is more than one (the "_11" packs, eleven scrolls; set in Hydrate
	// by packageCount, the grant's own rule). The client puts it in the
	// goods' title, so a single and its pack never look the same; 0
	// - and no JSON field - for a single or a bundle of several items.
	Count uint16 `json:"count,omitempty"`
	// RentDays is how many days a rental package lends its item (the
	// later mall's _1D, _7D and _28D packages, issue #4240; set in
	// Hydrate by packageRentDays). Port-only: the client puts it in
	// the goods' title, so a dress sold for good and for 1, 7 or 28
	// days at four prices never looks like four copies of one good;
	// 0 - and no JSON field - for anything sold to keep.
	RentDays uint16 `json:"rentDays,omitempty"`
	// PetScroll is the codename of the attack-pet or Fellow summon scroll
	// the package delivers (#6613, port-only; set in Hydrate by
	// packagePetScroll). The mall's offers carry no item reference, so the
	// client reads the pet's skill tree from it; "" - and no JSON field -
	// for every other package. A client predating the field ignores it.
	PetScroll string `json:"petScroll,omitempty"`
	// HonorPrice and GoldPrice price a package the shard took off the
	// silk mall for the Honor Shop and lists again at the Honor Shop's
	// price (port-only, custom, owner 2026-12-11, mallhonor.go):
	// Activity Honor and gold, with no silk, gift silk or points. Both
	// 0 - and no JSON field - for every silk package.
	AvailableAt   int64  `json:"availableAt,omitempty"`
	StarterSilk   bool   `json:"starterSilk,omitempty"`
	PremiumFamily bool   `json:"premiumFamily,omitempty"`
	EarnedDays    uint8  `json:"earnedDays,omitempty"`
	SecondHonor   uint64 `json:"secondHonor,omitempty"`
	AccountSupply bool   `json:"accountSupply,omitempty"`
	AccountBound  bool   `json:"accountBound,omitempty"` // account-bound, whatever paid (mallsilkpets.go)
	Prestige      bool   `json:"prestige,omitempty"`
	HonorPrice    uint64 `json:"honor,omitempty"`
	GoldPrice     uint64 `json:"gold,omitempty"`
	// Worth is the Silk a buyer does not pay for a good its account may take
	// once for nothing (port-only, action/itemmall_free.go); Silk is then 0.
	Worth    uint32     `json:"worth,omitempty"`
	Repriced bool       `json:"-"` // the operator's own price (malloverrides.go)
	Code     string     `json:"-"`
	Scraps   [][]string `json:"-"`
}

/*
================
MallCatalog
================
*/
type MallCatalog struct {
	Tabs   []MallTab
	Offers []MallPackage

	// rents is the built tree's refrentitem (the listed goods' terms,
	// written by scripts/content/later_mall_goods.py): how long a delivered
	// rental lasts. No table in the tree: no rentals.
	rents rentTerms
}

// rentTerms is refrentitem by code: the terms that rent for a period of
// minutes, the item each period rents, and the terms that rent over a
// fixed begin/end window (no mall good names those; only periods are
// sold, issue #4240).
/*
================
rentTerms
================
*/
type rentTerms struct {
	periods map[string]uint32
	items   map[string]uint32
	windows map[string]bool
}

// rentTermColumns is a refrentitem row's code and period cells: the
// code, the rented item's RefObjID, and RentTime in minutes (0 with a
// fixed window in the begin/end cells instead).
const (
	rentTermCode    = 1
	rentTermItem    = 2
	rentTermMinutes = 9
)

/*
================
parseRentTerms

Malformed rows are skipped, never priced: a scrap naming such a term
then fails hydration as a term without a row, which names the data.
================
*/
func parseRentTerms(rows [][]string) rentTerms {
	terms := rentTerms{periods: map[string]uint32{}, items: map[string]uint32{}, windows: map[string]bool{}}
	for _, row := range rows {
		if len(row) <= rentTermMinutes || row[rentTermCode] == "" {
			continue
		}
		minutes, err := strconv.ParseUint(row[rentTermMinutes], 10, 32)
		if err != nil {
			continue
		}
		if minutes == 0 {
			terms.windows[row[rentTermCode]] = true
			continue
		}
		item, err := strconv.ParseUint(row[rentTermItem], 10, 32)
		if err != nil {
			continue
		}
		terms.periods[row[rentTermCode]] = uint32(minutes)
		terms.items[row[rentTermCode]] = uint32(item)
	}
	return terms
}

/*
================
mallTable
================
*/
func mallTable(dir, name string) ([][]string, error) {
	path := filepath.Join(dir, name+".txt")
	info, err := os.Stat(path)
	if err != nil {
		return nil, fmt.Errorf("mall: %s: %w", name, err)
	}
	rows := enterworld.ReadTextdataFile(path)
	if rows == nil && info.Size() > 2 {
		return nil, fmt.Errorf("mall: cannot decode %s", name)
	}
	return rows, nil
}

/*
================
LoadMall

Prices are resolved by package codename; the wire package ID is checked again
at purchase time to reject stale slot mappings. All active mall rows must have
a package and a price, so a partial catalogue cannot silently ship. extra
lists further packages (SRO_MALL_EXTRA_GOODS, mallextra.go); nil is the
shipped mall. categories authors the later client's category layout
(SRO_MALL_CATEGORIES, mallcategories.go) on top of it; false keeps the carried
layout. The Nasrun switches gate their shelves and authored jewel independently
of categories. refs names the items an authored package sells.
================
*/
func LoadMall(dir string, extra []MallExtraGood, categories bool, refs enterworld.ItemRefSource) (*MallCatalog, error) {
	tables := map[string][][]string{}
	for _, name := range []string{
		"refshopgroup", "refmappingshopgroup", "refmappingshopwithtab", "refshoptab",
		"refshopgoods", "refpackageitem", "refpricepolicyofitem", "refscrapofpackageitem",
		"refconditiontosellpackageitem", "refrewardpolicytosellpackageitem",
	} {
		rows, err := mallTable(dir, name)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			if len(row) > 0 && row[0] == "1" {
				tables[name] = append(tables[name], row)
			}
		}
	}
	if err := addMallExtraRows(tables, extra, refs); err != nil {
		return nil, err
	}
	dropNasrunMallTables(tables)
	if err := addNasrunMallRows(tables, categories, refs); err != nil {
		return nil, err
	}
	var badges map[string]string
	if categories {
		var err error
		badges, err = addMallCategoryRows(tables, refs)
		if err != nil {
			return nil, err
		}
	}
	// refrentitem is the one optional mall table: the native tree has
	// none, and only the later goods' terms are written into it.
	if _, err := os.Stat(filepath.Join(dir, "refrentitem.txt")); err == nil {
		rows, err := mallTable(dir, "refrentitem")
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			if len(row) > 0 && row[0] == "1" {
				tables["refrentitem"] = append(tables["refrentitem"], row)
			}
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	catalog, err := buildMallCatalog(tables)
	if err != nil {
		return nil, err
	}
	catalog.rents = parseRentTerms(tables["refrentitem"])
	// One package keeps one listing (addMallCategoryRows), so a
	// package's badge stamps its only offer.
	for index := range catalog.Offers {
		catalog.Offers[index].Badge = badges[catalog.Offers[index].Code]
	}
	return catalog, nil
}

/*
================
dropNasrunMallTables

The carried later-client shelves require SRO_NASRUN at runtime.
Port-only, not native (#4360): the unique-only rule additionally hides
Awakening Item, before tab indices and slots are assigned. Others stays
for extension gear and the layout's summon scrolls.
================
*/
func dropNasrunMallTables(tables map[string][][]string) {
	enabled := nasrun.Enabled(os.Getenv(nasrun.Env))
	uniqueDrops := nasrun.UniqueDropsEnabled(os.Getenv)
	drop := map[string]bool{
		"MALL_PREMIUM_NASRUN":     !enabled || uniqueDrops,
		"MALL_PREMIUM_NASRUN_ETC": !enabled,
	}
	goods := tables["refshopgoods"][:0]
	for _, row := range tables["refshopgoods"] {
		if len(row) > 2 && drop[row[2]] {
			continue
		}
		goods = append(goods, row)
	}
	tables["refshopgoods"] = goods
	tabs := tables["refshoptab"][:0]
	for _, row := range tables["refshoptab"] {
		if len(row) > 3 && drop[row[3]] {
			continue
		}
		tabs = append(tabs, row)
	}
	tables["refshoptab"] = tabs
}

/*
================
buildMallCatalog

Reject ambiguous shop/tab mappings before publishing addresses. A missing
reference must never shift the indices of the remaining purchase targets.
================
*/
func buildMallCatalog(tables map[string][][]string) (*MallCatalog, error) {
	var group uint64
	for _, row := range tables["refshopgroup"] {
		if len(row) >= 4 && row[3] == mallGroupCode {
			value, err := strconv.ParseUint(row[2], 10, 16)
			if err != nil || value == 0 || group != 0 {
				return nil, fmt.Errorf("mall: invalid or repeated GROUP_MALL")
			}
			group = value
		}
	}
	if group == 0 {
		return nil, fmt.Errorf("mall: missing GROUP_MALL")
	}
	catalog := &MallCatalog{}
	shops := []string{}
	seenShops := map[string]bool{}
	for _, row := range tables["refmappingshopgroup"] {
		if len(row) >= 4 && row[2] == mallGroupCode {
			if row[3] == "" || seenShops[row[3]] {
				return nil, fmt.Errorf("mall: invalid or repeated shop mapping")
			}
			seenShops[row[3]] = true
			shops = append(shops, row[3])
		}
	}
	if len(shops) == 0 || len(shops) > 256 {
		return nil, fmt.Errorf("mall: invalid shop count")
	}
	for index, shop := range shops {
		tabIndex := 0
		seenGroups := map[string]bool{}
		seenTabs := map[string]bool{}
		for _, mapping := range tables["refmappingshopwithtab"] {
			if len(mapping) < 4 || mapping[2] != shop {
				continue
			}
			if mapping[3] == "" || seenGroups[mapping[3]] {
				return nil, fmt.Errorf("mall: invalid or repeated tab group for %s", shop)
			}
			seenGroups[mapping[3]] = true
			previous := tabIndex
			for _, row := range tables["refshoptab"] {
				if len(row) < 6 || row[4] != mapping[3] {
					continue
				}
				if row[3] == "" || seenTabs[row[3]] {
					return nil, fmt.Errorf("mall: invalid or repeated tab for %s", shop)
				}
				seenTabs[row[3]] = true
				if tabIndex > 255 {
					return nil, fmt.Errorf("mall: too many tabs for %s", shop)
				}
				catalog.Tabs = append(catalog.Tabs, MallTab{Shop: uint8(index), Tab: uint8(tabIndex), Category: shop, Label: row[5], Code: row[3]})
				tabIndex++
			}
			if tabIndex == previous {
				return nil, fmt.Errorf("mall: unresolved tab group for %s", shop)
			}
		}
		if tabIndex == 0 {
			return nil, fmt.Errorf("mall: shop without tabs: %s", shop)
		}
	}
	for _, tab := range catalog.Tabs {
		seen := map[uint8]bool{}
		for _, row := range tables["refshopgoods"] {
			if len(row) < 5 || row[2] != tab.Code {
				continue
			}
			slot, err := strconv.ParseUint(row[4], 10, 8)
			if err != nil || seen[uint8(slot)] {
				return nil, fmt.Errorf("mall: invalid or repeated slot in %s", tab.Code)
			}
			seen[uint8(slot)] = true
			offer, err := mallPackage(tables, row[3])
			if err != nil {
				return nil, err
			}
			offer.MallAddress = MallAddress{Group: uint16(group), Shop: tab.Shop, Tab: tab.Tab, Slot: uint8(slot)}
			catalog.Offers = append(catalog.Offers, offer)
		}
	}
	return catalog, nil
}

/*
================
mallPackage
================
*/
func mallPackage(tables map[string][][]string, code string) (MallPackage, error) {
	offer := MallPackage{Code: code}
	// The v1.150 mall has no conditional or reward policies. Fail publication
	// if future data adds one, rather than selling it without its restrictions.
	for _, name := range []string{"refconditiontosellpackageitem", "refrewardpolicytosellpackageitem"} {
		for _, row := range tables[name] {
			if len(row) > 2 && row[2] == code {
				return offer, fmt.Errorf("mall: unsupported %s policy for %s", name, code)
			}
		}
	}
	for _, row := range tables["refpackageitem"] {
		if len(row) < 9 || row[3] != code {
			continue
		}
		id, err := strconv.ParseUint(row[2], 10, 32)
		if err != nil || id == 0 || offer.PackageID != 0 {
			return offer, fmt.Errorf("mall: invalid or repeated package %s", code)
		}
		offer.PackageID = uint32(id)
		offer.Name, offer.Description, offer.Icon = row[6], row[7], row[8]
	}
	seen := map[uint64]bool{}
	for _, row := range tables["refpricepolicyofitem"] {
		if len(row) < 5 || row[2] != code {
			continue
		}
		currency, currencyError := strconv.ParseUint(row[3], 10, 8)
		if currencyError == nil && npcShopDevice(currency) {
			// The gold shop's price of a package both list (catalog.go).
			continue
		}
		amount, amountError := strconv.ParseUint(row[4], 10, 32)
		if currencyError != nil || amountError != nil || seen[currency] {
			return offer, fmt.Errorf("mall: invalid or repeated price for %s", code)
		}
		seen[currency] = true
		offer.CurrencyMask |= uint8(currency)
		switch currency {
		case 2:
			offer.Silk = uint32(amount)
		case 4:
			offer.GiftSilk = uint32(amount)
		case 16:
			// v1.150 uses this row as eligibility for a player-selected
			// contribution. An authored fixed charge needs its own rule.
			if amount != 0 {
				return offer, fmt.Errorf("mall: unsupported fixed point charge for %s", code)
			}
			offer.AllowsPoints = true
		default:
			return offer, fmt.Errorf("mall: unexpected currency %d for %s", currency, code)
		}
	}
	for _, row := range tables["refscrapofpackageitem"] {
		if len(row) >= 20 && row[2] == code {
			offer.Scraps = append(offer.Scraps, append([]string(nil), row...))
		}
	}
	if offer.PackageID == 0 || len(seen) == 0 || len(offer.Scraps) == 0 {
		return offer, fmt.Errorf("mall: incomplete package %s", code)
	}
	return offer, nil
}
