/*
===========================================================================

service_test.go - the website market's rules: warehouse-only listing,
offline-only gold buys, and the search's filters, order and pages

===========================================================================
*/
package market

import (
	"errors"
	"fmt"
	"slices"
	"testing"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
fakeServiceStore
================
*/
type fakeServiceStore struct {
	open    []domain.MarketListing
	listed  []domain.MarketListRequest
	bought  []domain.MarketBuyRequest
	byID    map[int64]domain.MarketListing
	storage domain.AccountStorage
	// enteredDuringBuy marks characters whose entry lands after the
	// session list was read: the list says offline, the admission gate
	// says online.
	enteredDuringBuy map[int64]bool
	reclaimed        []domain.MarketReclaimRequest
	offered          []domain.MarketOfferRequest
	accepted         []domain.MarketAcceptRequest
	offers           map[int64]domain.MarketOffer
	// The account page's lists (MarketAccountListings, MarketPurchases,
	// MarketOffers).
	accountListings     []domain.MarketListing
	purchases           []domain.MarketSale
	offersIn, offersOut []domain.MarketOffer
	answered            int
}

func (f *fakeServiceStore) MarketReclaim(req domain.MarketReclaimRequest) (domain.MarketListing, error) {
	f.reclaimed = append(f.reclaimed, req)
	return domain.MarketListing{}, nil
}

func (f *fakeServiceStore) MarketMakeOffer(req domain.MarketOfferRequest) (domain.MarketOffer, error) {
	f.offered = append(f.offered, req)
	return domain.MarketOffer{ID: 9, ListingID: req.ListingID, Price: req.Price, To: req.To, BuyerName: req.Buyer.Name}, nil
}

func (f *fakeServiceStore) MarketAcceptOffer(req domain.MarketAcceptRequest) (domain.MarketSale, domain.MarketOffer, error) {
	f.accepted = append(f.accepted, req)
	return domain.MarketSale{ListingID: 1}, domain.MarketOffer{}, nil
}

func (f *fakeServiceStore) MarketRejectOffer(string, int64) (domain.MarketOffer, error) {
	f.answered++
	return domain.MarketOffer{ListingID: 1}, nil
}

func (f *fakeServiceStore) MarketWithdrawOffer(string, int64) (domain.MarketOffer, error) {
	f.answered++
	return domain.MarketOffer{ListingID: 1}, nil
}

func (f *fakeServiceStore) MarketOffers(string, int) ([]domain.MarketOffer, []domain.MarketOffer, error) {
	return f.offersIn, f.offersOut, nil
}

func (f *fakeServiceStore) MarketOfferByID(id int64) (domain.MarketOffer, error) {
	if offer, ok := f.offers[id]; ok {
		return offer, nil
	}
	return domain.MarketOffer{}, domain.ErrMarketOfferGone
}

func (f *fakeServiceStore) MarketOwedCharacters() (map[int64]bool, error) { return nil, nil }

func (f *fakeServiceStore) MarketClaimProceeds(*domain.Character) ([]domain.MarketSale, error) {
	return nil, nil
}

func (f *fakeServiceStore) MarketList(req domain.MarketListRequest) (domain.MarketListing, error) {
	f.listed = append(f.listed, req)
	for _, row := range f.storage.Rows {
		if row.Slot == req.Slot {
			if err := req.Admit(row); err != nil {
				return domain.MarketListing{}, err
			}
			return domain.MarketListing{ID: 1, Item: row, Currency: req.Currency, Price: req.Price}, nil
		}
	}
	return domain.MarketListing{}, domain.ErrMarketNoItem
}

func (f *fakeServiceStore) MarketBuy(req domain.MarketBuyRequest) (domain.MarketSale, error) {
	f.bought = append(f.bought, req)
	return domain.MarketSale{ListingID: req.ListingID}, nil
}

func (f *fakeServiceStore) MarketCancel(string, int64) (domain.MarketListing, error) {
	return domain.MarketListing{}, nil
}

func (f *fakeServiceStore) MarketTakeBack(string, int64) (domain.MarketListing, error) {
	return domain.MarketListing{}, nil
}

func (f *fakeServiceStore) MarketListingByID(id int64) (domain.MarketListing, error) {
	if listing, ok := f.byID[id]; ok {
		return listing, nil
	}
	return domain.MarketListing{}, domain.ErrMarketNotFound
}

func (f *fakeServiceStore) MarketOpenListings(q domain.MarketQuery) ([]domain.MarketListing, error) {
	out := []domain.MarketListing{}
	for _, listing := range f.open {
		if q.Currency == "" || listing.Currency == q.Currency {
			out = append(out, listing)
		}
	}
	return out, nil
}

func (f *fakeServiceStore) MarketAccountListings(string, int) ([]domain.MarketListing, error) {
	return f.accountListings, nil
}

func (f *fakeServiceStore) MarketPurchases(string, int) ([]domain.MarketSale, error) {
	return f.purchases, nil
}

func (f *fakeServiceStore) MarketWarehouse(string) (domain.AccountStorage, error) {
	return f.storage, nil
}

func (f *fakeServiceStore) MarketWallet(string) (domain.MallBalance, error) {
	return domain.MallBalance{Silk: 40}, nil
}

/*
================
judgesTheTradeRule

A sale door hands the store the listing's own trade rule (#4491): it
refuses a row the exchange would and admits one it would pass, so a
listing admitted before the rule tightened is judged again at the sale.
================
*/
func judgesTheTradeRule(t *testing.T, door string, admit func(domain.InventoryRow) error) {
	t.Helper()
	if admit == nil {
		t.Fatalf("%s hands the store no trade rule", door)
	}
	if err := admit(domain.InventoryRow{Codename: "ITEM_CH_SWORD_01_A", ForgeBound: true}); !errors.Is(err, domain.ErrMarketNotTradeable) {
		t.Fatalf("%s admits a bound row: %v", door, err)
	}
	if err := admit(domain.InventoryRow{Codename: "ITEM_CH_SWORD_01_A"}); err != nil {
		t.Fatalf("%s refuses a tradeable row: %v", door, err)
	}
}

/*
================
testService

Two items: a degree-1 sword (weapon) and an HP potion (consumable). The
account "alpha" has Kekw (online) and Lulu (offline).
================
*/
func testService(store *fakeServiceStore) *Service {
	kekw := &domain.Character{ID: 1, AccountID: "alpha", Name: "Kekw"}
	lulu := &domain.Character{ID: 2, AccountID: "alpha", Name: "Lulu"}
	return &Service{
		Store:    store,
		Division: "global-official",
		Item: func(codename string) (ItemInfo, bool) {
			switch codename {
			case "ITEM_CH_SWORD_01_A":
				return ItemInfo{Name: "Iron Sword", TypeIDs: [4]int64{3, 1, 6, 2}, Degree: 1}, true
			case "ITEM_ETC_HP_POTION_01":
				return ItemInfo{Name: "HP Recovery Herb", TypeIDs: [4]int64{3, 3, 1, 1}}, true
			}
			return ItemInfo{}, false
		},
		Tradeable:  func(row domain.InventoryRow) bool { return !row.ForgeBound },
		Characters: func(string) []*domain.Character { return []*domain.Character{kekw, lulu} },
		Online:     func(id int64) bool { return id == kekw.ID },
		WhileOffline: func(c *domain.Character, write func() error) (bool, error) {
			if c.ID == kekw.ID || store.enteredDuringBuy[c.ID] {
				return true, nil
			}
			return false, write()
		},
	}
}

/*
================
TestCategoryFollowsTheTypeIDs
================
*/
func TestCategoryFollowsTheTypeIDs(t *testing.T) {
	for types, want := range map[[4]int64]string{
		{3, 1, 6, 2}:  "weapon",
		{3, 1, 4, 1}:  "shield",
		{3, 1, 10, 1}: "armor",
		{3, 1, 1, 1}:  "armor",
		{3, 1, 5, 1}:  "accessory",
		{3, 1, 14, 1}: "avatar",
		{3, 1, 12, 1}: "accessory",
		{3, 1, 13, 1}: "avatar",
		{3, 2, 1, 1}:  "pet",
		{3, 2, 3, 1}:  "other",
		{3, 3, 1, 1}:  "consumable",
		{3, 1, 7, 1}:  "other",
		{1, 1, 1, 1}:  "other",
	} {
		if got := Category(types); got != want {
			t.Errorf("Category(%v) = %q, want %q", types, got, want)
		}
	}
	for _, category := range (&Service{}).Categories() {
		if category.Slug == "" || category.Name == "" {
			t.Fatalf("a blank category %+v", category)
		}
	}
}

/*
================
TestSearchFiltersOrdersAndPages
================
*/
func TestSearchFiltersOrdersAndPages(t *testing.T) {
	store := &fakeServiceStore{}
	for i := int64(1); i <= 20; i++ {
		codename := "ITEM_CH_SWORD_01_A"
		if i%2 == 0 {
			codename = "ITEM_ETC_HP_POTION_01"
		}
		store.open = append(store.open, domain.MarketListing{ID: i, Item: domain.InventoryRow{Codename: codename},
			Currency: domain.MarketGold, Price: 100 - i, ListedMs: i, ExpiresMs: 1000 - i})
	}
	s := testService(store)

	page, _ := s.Search(publicstats.MarketSearch{Sort: publicstats.MarketSortNewest, Page: 1})
	if page.Total != 20 || page.Pages != 2 || len(page.Listings) != 15 || page.Listings[0].ID != 20 {
		t.Fatalf("first page = %d of %d, %d rows, first %d", page.Page, page.Pages, len(page.Listings), page.Listings[0].ID)
	}
	second, _ := s.Search(publicstats.MarketSearch{Sort: publicstats.MarketSortNewest, Page: 2})
	if len(second.Listings) != 5 {
		t.Fatalf("second page has %d rows, want 5", len(second.Listings))
	}
	beyond, _ := s.Search(publicstats.MarketSearch{Sort: publicstats.MarketSortNewest, Page: 9})
	if len(beyond.Listings) != 0 {
		t.Fatalf("a page past the end has %d rows", len(beyond.Listings))
	}
	weapons, _ := s.Search(publicstats.MarketSearch{Category: "weapon", Degree: 1, Sort: publicstats.MarketSortPriceAsc, Page: 1})
	if weapons.Total != 10 || weapons.Listings[0].Item.Name != "Iron Sword" || weapons.Listings[0].ID != 19 {
		t.Fatalf("weapons = %d, first %+v", weapons.Total, weapons.Listings[0])
	}
	herbs, _ := s.Search(publicstats.MarketSearch{Q: "herb", Sort: publicstats.MarketSortEnding, Page: 1})
	if herbs.Total != 10 || herbs.Listings[0].ID != 20 {
		t.Fatalf("herb search = %d, first %d", herbs.Total, herbs.Listings[0].ID)
	}
	none, _ := s.Search(publicstats.MarketSearch{Category: "weapon", Degree: 2, Sort: publicstats.MarketSortNewest, Page: 1})
	if none.Total != 0 || none.Pages != 0 {
		t.Fatalf("no match = %+v", none)
	}
}

/*
================
TestSearchFiltersRaceAndRarity

A Chinese sword, a sealed European sword and a herb either race uses:
the race filter keeps the race's items and the shared herb; the rarity
filter splits sealed from normal and one seal tier from another; the
armour filter keeps one body armour type (a Moon-sealed CH protector);
the weapon filter keeps one weapon type (a CH sword, not an EU one). Sealed
pet gear is found by its seal and under Pets, not Consumables.
================
*/
func TestSearchFiltersRaceAndRarity(t *testing.T) {
	for types, want := range map[[4]int64]string{{3, 1, 1, 1}: "garment", {3, 1, 3, 1}: "armor", {3, 1, 9, 1}: "robe",
		{3, 1, 10, 1}: "light", {3, 1, 11, 1}: "heavy", {3, 1, 6, 2}: "", {3, 1, 4, 1}: ""} {
		if got := ArmorType(types); got != want {
			t.Errorf("ArmorType(%v) = %q, want %q", types, got, want)
		}
	}
	for types, want := range map[[4]int64]string{{3, 1, 6, 2}: "sword", {3, 1, 6, 5}: "glaive", {3, 1, 6, 15}: "light-staff",
		{3, 1, 6, 99}: "", {3, 1, 4, 2}: "", {3, 3, 6, 2}: ""} {
		if got := WeaponType(types); got != want {
			t.Errorf("WeaponType(%v) = %q, want %q", types, got, want)
		}
	}
	store := &fakeServiceStore{}
	for i, codename := range []string{"ITEM_CH_SWORD_01_A", "ITEM_EU_SWORD_01_A_RARE", "ITEM_ETC_HP_POTION_01",
		"ITEM_CH_M_LIGHT_01_BA_B_RARE", "ITEM_COS_PET_CHARM_10_SUN"} {
		store.open = append(store.open, domain.MarketListing{ID: int64(i + 1), Item: domain.InventoryRow{Codename: codename},
			Currency: domain.MarketGold, Price: 10, ListedMs: int64(i)})
	}
	s := testService(store)
	item := s.Item
	s.Item = func(codename string) (ItemInfo, bool) {
		switch codename {
		case "ITEM_CH_SWORD_01_A":
			return ItemInfo{Name: "Iron Sword", TypeIDs: [4]int64{3, 1, 6, 2}, Degree: 1, Race: publicstats.MarketRaceChinese}, true
		case "ITEM_EU_SWORD_01_A_RARE":
			return ItemInfo{Name: "Sword (Seal of Star)", TypeIDs: [4]int64{3, 1, 6, 7}, Degree: 1,
				Race: publicstats.MarketRaceEuropean, Sealed: true, Seal: publicstats.MarketRarityStar}, true
		case "ITEM_CH_M_LIGHT_01_BA_B_RARE":
			return ItemInfo{Name: "Protector (Seal of Moon)", TypeIDs: [4]int64{3, 1, 2, 1}, Degree: 1,
				Race: publicstats.MarketRaceChinese, Sealed: true, Seal: publicstats.MarketRarityMoon}, true
		case "ITEM_COS_PET_CHARM_10_SUN":
			return ItemInfo{Name: "Charm (Seal of Sun)", TypeIDs: [4]int64{3, 3, 1, 1}, Degree: 10,
				Sealed: true, Seal: publicstats.MarketRaritySun, PetGear: true}, true
		}
		return item(codename)
	}
	ids := func(q publicstats.MarketSearch) []int64 {
		q.Page = 1
		page, err := s.Search(q)
		if err != nil {
			t.Fatal(err)
		}
		out := []int64{}
		for _, listing := range page.Listings {
			out = append(out, listing.ID)
		}
		return out
	}
	for _, c := range []struct {
		q    publicstats.MarketSearch
		want []int64
	}{
		{publicstats.MarketSearch{Race: publicstats.MarketRaceChinese}, []int64{5, 4, 3, 1}},
		{publicstats.MarketSearch{Race: publicstats.MarketRaceEuropean}, []int64{5, 3, 2}},
		{publicstats.MarketSearch{Rarity: publicstats.MarketRaritySealed}, []int64{5, 4, 2}},
		{publicstats.MarketSearch{Rarity: publicstats.MarketRarityNormal}, []int64{3, 1}},
		{publicstats.MarketSearch{Rarity: publicstats.MarketRarityStar}, []int64{2}},
		{publicstats.MarketSearch{Rarity: publicstats.MarketRarityMoon}, []int64{4}},
		{publicstats.MarketSearch{Rarity: publicstats.MarketRaritySun}, []int64{5}},
		{publicstats.MarketSearch{Category: petCategory, Rarity: publicstats.MarketRaritySun}, []int64{5}},
		{publicstats.MarketSearch{Category: "consumable"}, []int64{3}},
		{publicstats.MarketSearch{Armor: publicstats.MarketArmorProtector}, []int64{4}},
		{publicstats.MarketSearch{Armor: publicstats.MarketArmorRobe}, []int64{}},
		{publicstats.MarketSearch{Weapon: "sword"}, []int64{1}},
		{publicstats.MarketSearch{Weapon: "one-handed-sword"}, []int64{2}},
		{publicstats.MarketSearch{Weapon: "bow"}, []int64{}},
		{publicstats.MarketSearch{Race: publicstats.MarketRaceEuropean, Rarity: publicstats.MarketRarityMoon}, []int64{}},
	} {
		if got := ids(c.q); !slices.Equal(got, c.want) {
			t.Errorf("search %+v = %v, want %v", c.q, got, c.want)
		}
	}
	for _, bad := range []publicstats.MarketSearch{{Race: "kr"}, {Rarity: "unique"}, {Armor: "plate"}, {Weapon: "whip"}} {
		if publicstats.MarketFilterValid(bad) {
			t.Errorf("filter %+v accepted", bad)
		}
	}
}

/*
================
TestListIsFromTheWarehouseAndAppliesTheTradeRule
================
*/
func TestListIsFromTheWarehouseAndAppliesTheTradeRule(t *testing.T) {
	store := &fakeServiceStore{storage: domain.AccountStorage{Capacity: 150, Rows: []domain.InventoryRow{
		{Slot: 0, Codename: "ITEM_CH_SWORD_01_A"}, {Slot: 1, Codename: "ITEM_CH_SWORD_01_A", ForgeBound: true}}}}
	s := testService(store)
	slot := int64(0)
	if _, err := s.List("alpha", publicstats.MarketListBody{Slot: &slot, Currency: domain.MarketGold, Price: 10}); err != nil {
		t.Fatal(err)
	}
	if request := store.listed[0]; request.Character != nil || request.Account != "alpha" || request.Rules != Rules() {
		t.Fatalf("list request = %+v", request)
	}
	bound := int64(1)
	if _, err := s.List("alpha", publicstats.MarketListBody{Slot: &bound, Currency: domain.MarketGold, Price: 10}); !errors.Is(err, domain.ErrMarketNotTradeable) {
		t.Fatalf("a bound item listed: %v", err)
	}
	account, err := s.Account("alpha")
	if err != nil || len(account.Warehouse) != 2 || !account.Warehouse[0].Tradeable || account.Warehouse[1].Tradeable {
		t.Fatalf("account warehouse = %+v, %v", account.Warehouse, err)
	}
	if len(account.Characters) != 2 || !account.Characters[0].Online || account.Characters[1].Online || account.Silk != 40 {
		t.Fatalf("account characters = %+v, silk %d", account.Characters, account.Silk)
	}
}

/*
================
TestGoldBuyNeedsAnOfflineCharacterOfTheAccount
================
*/
func TestGoldBuyNeedsAnOfflineCharacterOfTheAccount(t *testing.T) {
	store := &fakeServiceStore{byID: map[int64]domain.MarketListing{
		1: {ID: 1, Division: "global-official", Currency: domain.MarketGold},
		2: {ID: 2, Division: "global-official", Currency: domain.MarketSilk},
		3: {ID: 3, Division: "another-shard", Currency: domain.MarketSilk},
	}}
	s := testService(store)
	for name, want := range map[string]error{"Kekw": publicstats.ErrMarketOnline, "Nobody": publicstats.ErrNotOwned, "": publicstats.ErrNotOwned} {
		if _, err := s.Buy("alpha", publicstats.MarketBuyBody{Listing: 1, Version: 1, Character: name}); !errors.Is(err, want) {
			t.Errorf("gold buy paid by %q: %v, want %v", name, err, want)
		}
	}
	if len(store.bought) != 0 {
		t.Fatalf("a refused buy reached the store: %+v", store.bought)
	}
	if _, err := s.Buy("alpha", publicstats.MarketBuyBody{Listing: 1, Version: 1, Character: "lulu"}); err != nil {
		t.Fatal(err)
	}
	if payer := store.bought[0].Payer; payer == nil || payer.Name != "Lulu" {
		t.Fatalf("payer = %+v", payer)
	}
	judgesTheTradeRule(t, "the website buy", store.bought[0].Admit)
	if _, err := s.Buy("alpha", publicstats.MarketBuyBody{Listing: 2, Version: 1}); err != nil || store.bought[1].Payer != nil {
		t.Fatalf("a Silk buy = %v, payer %+v", err, store.bought[1].Payer)
	}
	if _, err := s.Buy("alpha", publicstats.MarketBuyBody{Listing: 3, Version: 1}); !errors.Is(err, domain.ErrMarketNotFound) {
		t.Fatalf("another shard's listing: %v", err)
	}

	// Lulu enters between the session list and the buy: the list still
	// says offline, but the admission gate refuses, and nothing is paid.
	store.enteredDuringBuy = map[int64]bool{2: true}
	bought := len(store.bought)
	if _, err := s.Buy("alpha", publicstats.MarketBuyBody{Listing: 1, Version: 1, Character: "Lulu"}); !errors.Is(err, publicstats.ErrMarketOnline) {
		t.Fatalf("a buy paid by a character entering the world: %v", err)
	}
	if len(store.bought) != bought {
		t.Fatal("a buy refused at the gate reached the store")
	}
}

/*
================
TestGameDoorsActForTheOnlineCharacter

The in-game doors are the website's mirror: a listing names the
character and so comes from its bag, and a gold buy is paid by that
character although it is online (the action lane owns it), never
through the offline gate. A Silk buy names no payer; another shard's
listing is not found.
================
*/
func TestGameDoorsActForTheOnlineCharacter(t *testing.T) {
	store := &fakeServiceStore{byID: map[int64]domain.MarketListing{
		1: {ID: 1, Division: "global-official", Currency: domain.MarketGold},
		2: {ID: 2, Division: "global-official", Currency: domain.MarketSilk},
		3: {ID: 3, Division: "another-shard", Currency: domain.MarketGold},
	}, storage: domain.AccountStorage{Rows: []domain.InventoryRow{
		{Slot: 13, Codename: "ITEM_CH_SWORD_01_A"},
		{Slot: 14, Codename: "ITEM_CH_SWORD_01_A", ForgeBound: true},
	}}}
	s := testService(store)
	kekw := &domain.Character{ID: 1, AccountID: "alpha", Name: "Kekw"}

	if _, err := s.GameList(kekw, 13, domain.MarketGold, 500, true); err != nil {
		t.Fatal(err)
	}
	if req := store.listed[0]; req.Character != kekw || req.Account != "alpha" || req.Slot != 13 || req.Price != 500 ||
		!req.Anonymous {
		t.Fatalf("a game listing = %+v", req)
	}
	if _, err := s.GameList(kekw, 14, domain.MarketGold, 500, false); !errors.Is(err, domain.ErrMarketNotTradeable) {
		t.Fatalf("a forge-bound listing: %v", err)
	}
	store.storage.Rows = append(store.storage.Rows, domain.InventoryRow{
		Slot: 15, Codename: "ITEM_PRE_MALL_MAGIC_CUBE_WEAPON_10",
		TypeFlags: wire.PackTypeFlags(3, 2, 3, 1), Data: 3,
	}, domain.InventoryRow{
		Slot: 16, Codename: "ITEM_PRE_MALL_MAGIC_CUBE_WEAPON_10",
		TypeFlags: wire.PackTypeFlags(3, 2, 3, 1), Data: 0,
	})
	if _, err := s.GameList(kekw, 15, domain.MarketGold, 500, false); !errors.Is(err, domain.ErrMarketMagicCube) {
		t.Fatalf("a non-empty Magic Cube listed: %v", err)
	}
	if _, err := s.GameList(kekw, 16, domain.MarketGold, 500, false); err != nil {
		t.Fatalf("an empty Magic Cube refused: %v", err)
	}

	if _, err := s.GameBuy(kekw, 1, 4, domain.MarketToBag, 20); err != nil {
		t.Fatal(err)
	}
	if req := store.bought[0]; req.Payer != kekw || req.BuyerAccount != "alpha" || req.Version != 4 ||
		req.To != domain.MarketToBag || req.Receiver != kekw || req.BagSlot != 20 {
		t.Fatalf("a game gold buy = %+v", req)
	}
	if _, err := s.GameBuy(kekw, 2, 1, domain.MarketToWarehouse, -1); err != nil || store.bought[1].Payer != nil ||
		store.bought[1].Receiver != nil {
		t.Fatalf("a game Silk buy = %v, %+v", err, store.bought[1])
	}
	judgesTheTradeRule(t, "the game buy", store.bought[0].Admit)
	if _, err := s.GameBuy(kekw, 3, 1, domain.MarketToWarehouse, -1); !errors.Is(err, domain.ErrMarketNotFound) || len(store.bought) != 2 {
		t.Fatalf("another shard's listing: %v", err)
	}
}

/*
================
TestGamePageIsTheCharacters

Two characters of one account: each sees in the game only its own
listings, the offers on them and its own offers and buys, plus what the
account shares (warehouse listings and website buys, character 0), and
neither can take back, accept, reject or withdraw the other's. The
website page keeps the whole account.
================
*/
func TestGamePageIsTheCharacters(t *testing.T) {
	const division = "global-official"
	listing := func(id, char int64) domain.MarketListing {
		return domain.MarketListing{ID: id, Division: division, SellerAccount: "alpha", SellerChar: char,
			Currency: domain.MarketGold, State: domain.MarketHeld}
	}
	store := &fakeServiceStore{
		byID:            map[int64]domain.MarketListing{1: listing(1, 1), 2: listing(2, 2), 3: listing(3, 0)},
		accountListings: []domain.MarketListing{listing(1, 1), listing(2, 2), listing(3, 0)},
		purchases:       []domain.MarketSale{{ListingID: 7, BuyerChar: 1}, {ListingID: 8, BuyerChar: 2}, {ListingID: 9}},
		offersIn: []domain.MarketOffer{{ID: 10, ListingID: 1, BuyerChar: 5}, {ID: 11, ListingID: 2, BuyerChar: 5},
			{ID: 12, ListingID: 3, BuyerChar: 5}},
		offersOut: []domain.MarketOffer{{ID: 20, ListingID: 30, BuyerChar: 1}, {ID: 21, ListingID: 30, BuyerChar: 2}},
	}
	store.byID[30] = domain.MarketListing{ID: 30, Division: division, SellerAccount: "beta", SellerChar: 5}
	store.offers = map[int64]domain.MarketOffer{}
	for _, offer := range append(append([]domain.MarketOffer{}, store.offersIn...), store.offersOut...) {
		store.offers[offer.ID] = offer
	}
	s := testService(store)
	first := &domain.Character{ID: 1, AccountID: "alpha", Name: "First"}
	second := &domain.Character{ID: 2, AccountID: "alpha", Name: "Second"}

	page, err := s.GameAccount(first)
	if err != nil {
		t.Fatal(err)
	}
	ids := func(n int, id func(int) int64) []int64 {
		out := []int64{}
		for i := 0; i < n; i++ {
			out = append(out, id(i))
		}
		return out
	}
	if got := ids(len(page.Listings), func(i int) int64 { return page.Listings[i].ID }); fmt.Sprint(got) != "[1 3]" {
		t.Fatalf("first's listings = %v, want its own and the warehouse one", got)
	}
	// The cap is the account's (store countActiveListings): the page
	// counts second's held listing too, or the window shows 2 of 3 while
	// the store already counts 3 (BR-261214-1429-0202).
	if page.ActiveListings != 3 {
		t.Fatalf("first's page counts %d active listings, want the account's 3", page.ActiveListings)
	}
	if got := ids(len(page.Purchases), func(i int) int64 { return page.Purchases[i].ListingID }); fmt.Sprint(got) != "[7 9]" {
		t.Fatalf("first's buys = %v", got)
	}
	if got := ids(len(page.OffersIn), func(i int) int64 { return page.OffersIn[i].ID }); fmt.Sprint(got) != "[10 12]" {
		t.Fatalf("offers on first's listings = %v", got)
	}
	if got := ids(len(page.OffersOut), func(i int) int64 { return page.OffersOut[i].ID }); fmt.Sprint(got) != "[20]" {
		t.Fatalf("first's offers = %v", got)
	}
	whole, err := s.Account("alpha")
	if err != nil || len(whole.Listings) != 3 || len(whole.OffersOut) != 2 {
		t.Fatalf("the website page = %d listings, %d offers, %v", len(whole.Listings), len(whole.OffersOut), err)
	}

	if err := s.GameReclaim(second, 1, domain.MarketToBag, 20); !errors.Is(err, domain.ErrMarketNotFound) {
		t.Fatalf("second takes back first's listing: %v", err)
	}
	if err := s.GameReclaim(second, 3, domain.MarketToWarehouse, -1); err != nil {
		t.Fatalf("second takes back the warehouse listing: %v", err)
	}
	if len(store.reclaimed) != 1 || store.reclaimed[0].ListingID != 3 {
		t.Fatalf("reclaims = %+v", store.reclaimed)
	}
	if _, err := s.GameAccept(second, 10, first, 20); !errors.Is(err, domain.ErrMarketOfferGone) || len(store.accepted) != 0 {
		t.Fatalf("second accepts an offer on first's listing: %v", err)
	}
	if _, err := s.GameAccept(first, 10, second, 20); err != nil || len(store.accepted) != 1 {
		t.Fatalf("first accepts an offer on its own listing: %v, %+v", err, store.accepted)
	}
	judgesTheTradeRule(t, "the game accept", store.accepted[0].Admit)
	if _, err := s.GameReject(second, 10); !errors.Is(err, domain.ErrMarketOfferGone) {
		t.Fatalf("second rejects an offer on first's listing: %v", err)
	}
	if _, err := s.GameWithdraw(second, 20); !errors.Is(err, domain.ErrMarketOfferGone) {
		t.Fatalf("second withdraws first's offer: %v", err)
	}
	if store.answered != 0 {
		t.Fatalf("%d refused answers reached the store", store.answered)
	}
	if _, err := s.GameReject(first, 10); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GameWithdraw(first, 20); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestGameAccountBoundsMineRowsToTheWireLimit

#4111: an account with 20 open listings and 60 sold ones got a mine
answer over the window's row limit, the decoder refused it and the
session ended. The game page now hands over at most WireRowLimit rows
per list - the active rows first, then the newest history - while the
website page keeps the whole account.
================
*/
func TestGameAccountBoundsMineRowsToTheWireLimit(t *testing.T) {
	const division = "global-official"
	listing := func(id int64, state string) domain.MarketListing {
		return domain.MarketListing{ID: id, Division: division, SellerAccount: "alpha", SellerChar: 1,
			Currency: domain.MarketGold, State: state, ListedMs: id}
	}
	// The store's shape, newest first: the newest history ahead of the
	// older open rows, as a long-lived account's union reads.
	rows := []domain.MarketListing{}
	for id := int64(80); id >= 71; id-- {
		rows = append(rows, listing(id, domain.MarketSold))
	}
	for id := int64(20); id >= 1; id-- {
		rows = append(rows, listing(id, domain.MarketOpen))
	}
	for id := int64(70); id >= 21; id-- {
		rows = append(rows, listing(id, domain.MarketSold))
	}
	store := &fakeServiceStore{accountListings: rows,
		byID: map[int64]domain.MarketListing{30: {ID: 30, Division: division, SellerAccount: "beta", SellerChar: 5}}}
	for id := int64(63); id >= 59; id-- {
		store.offersOut = append(store.offersOut, domain.MarketOffer{ID: id, ListingID: 30, BuyerChar: 1, State: domain.MarketOfferOpen})
	}
	for id := int64(58); id >= 1; id-- {
		store.offersOut = append(store.offersOut, domain.MarketOffer{ID: id, ListingID: 30, BuyerChar: 1, State: domain.MarketOfferRejected})
	}
	for id := int64(60); id >= 1; id-- {
		store.purchases = append(store.purchases, domain.MarketSale{ListingID: id, BuyerChar: 1})
	}
	s := testService(store)
	first := &domain.Character{ID: 1, AccountID: "alpha", Name: "First"}

	page, err := s.GameAccount(first)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Listings) != WireRowLimit {
		t.Fatalf("listings = %d, want the wire limit %d", len(page.Listings), WireRowLimit)
	}
	for i := 0; i < 20; i++ {
		if page.Listings[i].State != domain.MarketOpen {
			t.Fatalf("listing %d state = %q, want the open rows first", i, page.Listings[i].State)
		}
	}
	if page.Listings[20].ID != 80 || page.Listings[49].ID != 51 {
		t.Fatalf("history kept = ids %d..%d, want the newest 80..51", page.Listings[20].ID, page.Listings[49].ID)
	}
	if len(page.OffersOut) != WireRowLimit {
		t.Fatalf("offers out = %d rows, want the wire limit %d", len(page.OffersOut), WireRowLimit)
	}
	for i := 0; i < 5; i++ {
		if page.OffersOut[i].State != domain.MarketOfferOpen {
			t.Fatalf("offer %d state = %q, want the open rows first", i, page.OffersOut[i].State)
		}
	}
	if page.OffersOut[5].ID != 58 {
		t.Fatalf("offer history starts at id %d, want the newest 58", page.OffersOut[5].ID)
	}
	if len(page.Purchases) != WireRowLimit || page.Purchases[49].ListingID != 11 {
		t.Fatalf("purchases = %d rows ending at %d, want %d ending at 11",
			len(page.Purchases), page.Purchases[len(page.Purchases)-1].ListingID, WireRowLimit)
	}
	whole, err := s.Account("alpha")
	if err != nil || len(whole.Listings) != len(rows) {
		t.Fatalf("the website page = %d listings, %v; want all %d", len(whole.Listings), err, len(rows))
	}
}

/*
================
TestSellerIsNamedUnlessAnonymous

Every viewer sees a named seller's name and no anonymous one's; the
seller's own page shows its name with the choice.
================
*/
func TestSellerIsNamedUnlessAnonymous(t *testing.T) {
	store := &fakeServiceStore{open: []domain.MarketListing{
		{ID: 1, Division: "global-official", Currency: domain.MarketGold, SellerName: "Kekw",
			Item: domain.InventoryRow{Codename: "ITEM_CH_SWORD_01_A"}},
		{ID: 2, Division: "global-official", Currency: domain.MarketGold, SellerName: "Lulu", Anonymous: true,
			Item: domain.InventoryRow{Codename: "ITEM_CH_SWORD_01_A"}},
	}}
	s := testService(store)
	page, err := s.Search(publicstats.MarketSearch{Page: 1})
	if err != nil {
		t.Fatal(err)
	}
	sellers := map[int64]string{}
	for _, view := range page.Listings {
		sellers[view.ID] = view.Seller
		if view.Anonymous {
			t.Fatalf("a search shows the anonymous choice: %+v", view)
		}
	}
	if sellers[1] != "Kekw" || sellers[2] != "" {
		t.Fatalf("sellers = %v", sellers)
	}
	own := s.ownListingView(store.open[1])
	name, anonymous := own.Seller, own.Anonymous
	if name != "Lulu" || !anonymous {
		t.Fatalf("own seller = %q %v", name, anonymous)
	}
}

/*
================
TestWebsiteOffersNeedAnOfflineCharacter

A website offer and a website accept write a character's record only
through the offline gate: an online offering character refuses both,
and an offline one is judged with its free bag slot.
================
*/
func TestWebsiteOffersNeedAnOfflineCharacter(t *testing.T) {
	store := &fakeServiceStore{byID: map[int64]domain.MarketListing{
		1: {ID: 1, Division: "global-official", Currency: domain.MarketGold, Price: 900},
	}, offers: map[int64]domain.MarketOffer{
		5: {ID: 5, ListingID: 1, BuyerAccount: "alpha", BuyerChar: 1},
		6: {ID: 6, ListingID: 1, BuyerAccount: "alpha", BuyerChar: 2},
	}}
	s := testService(store)
	s.FreeBagSlot = func(c *domain.Character) int64 { return 40 + c.ID }

	if _, err := s.MakeOffer("alpha", publicstats.MarketOfferBody{Listing: 1, Price: 500, Character: "Kekw"}); !errors.Is(err, publicstats.ErrMarketOnline) {
		t.Fatalf("an online character's website offer: %v", err)
	}
	if _, err := s.MakeOffer("alpha", publicstats.MarketOfferBody{Listing: 1, Price: 500, Character: "Nobody"}); !errors.Is(err, publicstats.ErrNotOwned) {
		t.Fatalf("an offer for another account's character: %v", err)
	}
	if _, err := s.MakeOffer("alpha", publicstats.MarketOfferBody{Listing: 1, Price: 500, Character: "Lulu"}); err != nil ||
		len(store.offered) != 1 || store.offered[0].To != domain.MarketToWarehouse || store.offered[0].Buyer.Name != "Lulu" {
		t.Fatalf("an offline offer = %v, %+v", err, store.offered)
	}
	if _, err := s.AcceptOffer("beta", 5); !errors.Is(err, publicstats.ErrMarketOnline) || len(store.accepted) != 0 {
		t.Fatalf("accepting an online buyer's offer from the website: %v", err)
	}
	if _, err := s.AcceptOffer("beta", 6); err != nil || len(store.accepted) != 1 || store.accepted[0].BagSlot != 42 ||
		store.accepted[0].Buyer.Name != "Lulu" || store.accepted[0].SellerAccount != "beta" {
		t.Fatalf("an offline buyer's accept = %v, %+v", err, store.accepted)
	}
	judgesTheTradeRule(t, "the website accept", store.accepted[0].Admit)
}
