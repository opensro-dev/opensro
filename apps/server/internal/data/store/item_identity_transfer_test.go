/*
===========================================================================

item_identity_transfer_test.go - a persistent item identity follows its
item through the store's transfer doors (F10)

The item's RecordID (itemrecords.go) must stay with the physical item:
into and out of the account warehouse, into a market listing, through a
sale into the buyer's bag, through a take-back, and across a reopen.

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/domain"
)

// transferIdentity is the identity the test gives the sword.
const transferIdentity = domain.ItemRecordBase + 41

/*
================
stampWarehouseSword

Gives the sword the market fixture parked in the seller's warehouse its
identity, through the warehouse door.
================
*/
func stampWarehouseSword(t *testing.T, s *Store, seller *domain.Character) {
	t.Helper()
	if _, err := s.TransactStorage(seller, func(_ *domain.Character, storage *domain.AccountStorage) error {
		storage.Rows[0].RecordID = transferIdentity
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestItemIdentityFollowsTheMarketSale
================
*/
func TestItemIdentityFollowsTheMarketSale(t *testing.T) {
	dir := t.TempDir()
	s, _, seller, buyer := marketFixtureIn(t, dir)
	stampWarehouseSword(t, s, seller)
	listing := listSword(t, s, domain.MarketGold, 1000)
	if listing.Item.RecordID != transferIdentity {
		t.Fatalf("listed item identity = %d", listing.Item.RecordID)
	}
	buy := domain.MarketBuyRequest{Admit: admitAll, ListingID: listing.ID, Version: listing.Version, BuyerAccount: marketBuyer,
		Payer: buyer, To: domain.MarketToBag, BagSlot: 13, Receiver: buyer, Rules: testMarketRules}
	if _, err := s.MarketBuy(buy); err != nil {
		t.Fatal(err)
	}
	if got := identityOf(buyer.MissionInventory, marketSword); got != transferIdentity {
		t.Fatalf("bought sword identity = %d, want %d", got, transferIdentity)
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	for _, c := range reopened.Characters().CharactersForDivision(testDivision) {
		if c.Name == buyer.Name && identityOf(c.MissionInventory, marketSword) != transferIdentity {
			t.Fatal("the bought sword lost its identity over a reopen")
		}
	}
}

/*
================
TestItemIdentityFollowsTheTakeBack
================
*/
func TestItemIdentityFollowsTheTakeBack(t *testing.T) {
	s, _, seller, _ := marketFixture(t)
	stampWarehouseSword(t, s, seller)
	listing := listSword(t, s, domain.MarketSilk, 500)
	if _, err := s.MarketReclaim(domain.MarketReclaimRequest{ListingID: listing.ID, Account: marketSeller, To: domain.MarketToBag, BagSlot: 13, Receiver: seller}); err != nil {
		t.Fatal(err)
	}
	if got := identityOf(seller.MissionInventory, marketSword); got != transferIdentity {
		t.Fatalf("taken-back sword identity = %d", got)
	}
}

/*
================
identityOf
================
*/
func identityOf(rows []domain.InventoryRow, codename string) uint64 {
	for _, row := range rows {
		if row.Codename == codename {
			return row.RecordID
		}
	}
	return 0
}
