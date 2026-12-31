/*
===========================================================================

market_reward_test.go - transfer, rollback and return of paid rewards

===========================================================================
*/
package store

import (
	"errors"
	"opensro.online/server/internal/domain"
	"testing"
)

/*
================
rewardListing
================
*/
func rewardListing(t *testing.T) (*Store, *domain.Character, domain.MarketListing) {
	t.Helper()
	s, _, seller, buyer := marketFixture(t)
	_, err := s.TransactStorage(seller, func(c *domain.Character, room *domain.AccountStorage) error {
		row := room.Rows[0]
		row.Slot = 13
		row.RewardSale = true
		row.CharacterBound = true
		c.MissionInventory = []domain.InventoryRow{row}
		room.Rows = nil
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	q := domain.MarketListRequest{Division: testDivision, Account: marketSeller, Character: seller, Slot: 13, Currency: domain.MarketSilk, Price: 1000, Admit: admitAll, Rules: testMarketRules}
	if _, err := s.MarketList(q); !errors.Is(err, domain.ErrMarketNotTradeable) {
		t.Fatalf("silk listing %v", err)
	}
	q.Currency = domain.MarketGold
	listing, err := s.MarketList(q)
	if err != nil {
		t.Fatal(err)
	}
	return s, buyer, listing
}

/*
================
TestRewardSaleCommitsOnce
================
*/
func TestRewardSaleCommitsOnce(t *testing.T) {
	s, buyer, l := rewardListing(t)
	q := domain.MarketBuyRequest{Admit: admitAll, ListingID: l.ID, Version: l.Version, BuyerAccount: marketBuyer, Payer: buyer, Rules: testMarketRules}
	s.FailCommits(errors.New("disk failure"))
	gold := *buyer.Gold
	if _, err := s.MarketBuy(q); err == nil || *buyer.Gold != gold {
		t.Fatal("failed settlement charged buyer")
	}
	s.FailCommits(nil)
	if _, err := s.MarketBuy(q); err != nil {
		t.Fatal(err)
	}
	if _, err := s.MarketBuy(q); err == nil {
		t.Fatal("duplicate sale")
	}
	room, err := s.readAccountStorage(s.syncDBLocked(), marketBuyer)
	if err != nil || len(room.Rows) != 1 {
		t.Fatalf("buyer room: %+v %v", room, err)
	}
	row := room.Rows[0]
	if !row.CharacterBound || !row.AccountSupply || row.RewardSale || row.WarehouseOwner != "" || marketRewardTerms(row, domain.MarketGold, buyer.ID) {
		t.Fatalf("buyer lock: %+v", row)
	}
}

/*
================
TestRewardSaleCancelRestoresSellerLock
================
*/
func TestRewardSaleCancelRestoresSellerLock(t *testing.T) {
	s, _, l := rewardListing(t)
	if _, err := s.MarketCancel(marketSeller, l.ID); err != nil {
		t.Fatal(err)
	}
	room, err := s.readAccountStorage(s.syncDBLocked(), marketSeller)
	if err != nil || len(room.Rows) != 1 {
		t.Fatal("missing return")
	}
	row := room.Rows[0]
	if !row.RewardSale || row.WarehouseOwner != domain.WarehouseOwnerKey(testDivision, l.SellerChar) {
		t.Fatalf("return %+v", row)
	}
}
