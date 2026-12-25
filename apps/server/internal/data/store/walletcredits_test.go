/*
===========================================================================

walletcredits_test.go - an outside credit pays once, across restarts too

===========================================================================
*/
package store

import (
	"errors"
	"math"
	"testing"

	"opensro.online/server/internal/domain"
)

const (
	creditAccount = "credit-account"
	creditFirst   = 7
	creditSecond  = 10
	creditSilk    = 1000
)

/*
================
applyCredit
================
*/
func applyCredit(t *testing.T, s *Store, id int64, silk uint32) (domain.WalletCreditOutcome, uint32) {
	t.Helper()
	outcome, balance, err := s.ApplyWalletCredit(domain.WalletCredit{ID: id, AccountID: creditAccount, Silk: silk})
	if err != nil {
		t.Fatal(err)
	}
	return outcome, balance.Silk
}

/*
================
requireWallet

The account's Silk and the last credit, as a fresh read shows them.
================
*/
func requireWallet(t *testing.T, s *Store, silk uint32, last int64) {
	t.Helper()
	balance, err := s.GrantSilk(creditAccount, 0)
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.LastWalletCredit()
	if err != nil {
		t.Fatal(err)
	}
	if balance.Silk != silk || balance.EarnedSilk != 0 || got != last {
		t.Fatalf("silk %d (earned %d), last credit %d; want %d, 0, %d", balance.Silk, balance.EarnedSilk, got, silk, last)
	}
}

/*
================
TestWalletCreditPaysOnce

IDs may skip. A repeated or older one moves nothing, also after the store
was closed and opened again.
================
*/
func TestWalletCreditPaysOnce(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	requireWallet(t, s, 0, 0)
	if outcome, silk := applyCredit(t, s, creditFirst, creditSilk); outcome != domain.WalletCreditPaid || silk != creditSilk {
		t.Fatalf("first credit: %v, %d silk", outcome, silk)
	}
	s.Close()
	s = openTest(t, dir, clock)
	for _, id := range []int64{creditFirst, creditFirst - 1} {
		if outcome, _ := applyCredit(t, s, id, creditSilk); outcome != domain.WalletCreditKnown {
			t.Fatalf("credit %d again: %v", id, outcome)
		}
	}
	requireWallet(t, s, creditSilk, creditFirst)
	applyCredit(t, s, creditSecond, creditSilk)
	requireWallet(t, s, 2*creditSilk, creditSecond)
}

/*
================
TestWalletCreditAFullWalletRefuses

It is recorded unpaid and does not hold up the next credit.
================
*/
func TestWalletCreditAFullWalletRefuses(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	applyCredit(t, s, creditFirst, creditSilk)
	if outcome, _ := applyCredit(t, s, creditFirst+1, math.MaxUint32); outcome != domain.WalletCreditRefused {
		t.Fatalf("overflow: %v", outcome)
	}
	// A faulty credit is recorded too, whatever of it could be read.
	outcome, _, err := s.ApplyWalletCredit(domain.WalletCredit{ID: creditSecond - 1, Fault: "no account"})
	if err != nil || outcome != domain.WalletCreditRefused {
		t.Fatalf("faulty credit: %v, %v", outcome, err)
	}
	applyCredit(t, s, creditSecond, creditSilk)
	requireWallet(t, s, 2*creditSilk, creditSecond)
	var paid int
	var reasons int
	if err := s.syncDBLocked().QueryRow("SELECT COUNT(*) FROM wallet_credits WHERE paid = 0 AND reason <> ''").Scan(&reasons); err != nil || reasons != 2 {
		t.Fatalf("%d reasons recorded, %v", reasons, err)
	}
	if err := s.syncDBLocked().QueryRow("SELECT paid FROM wallet_credits WHERE credit_id = ?", creditFirst+1).Scan(&paid); err != nil || paid != 0 {
		t.Fatalf("refused credit: paid %d, %v", paid, err)
	}
}

/*
================
TestWalletCreditNeedsAnIDAnAccountAndSilk
================
*/
func TestWalletCreditNeedsAnIDAnAccountAndSilk(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	for _, bad := range []domain.WalletCredit{
		{ID: 0, AccountID: creditAccount, Silk: creditSilk},
		{ID: creditFirst, Silk: creditSilk},
		{ID: creditFirst, AccountID: creditAccount},
	} {
		if _, _, err := s.ApplyWalletCredit(bad); err == nil {
			t.Fatalf("%+v was accepted", bad)
		}
	}
	requireWallet(t, s, 0, 0)
}

/*
================
TestGoldOnlyMarketMakesNoSilkDeal

No listing, sale, offer or accepted offer in Silk; the seller of a Silk
listing from before takes it back, and gold trades on.
================
*/
func TestGoldOnlyMarketMakesNoSilkDeal(t *testing.T) {
	t.Parallel()
	const price, offered = 100, 90
	s, _, seller, buyer := marketFixture(t)
	both := testMarketRules
	both.OfferCap = 1
	goldOnly := both
	goldOnly.GoldOnly = true
	if _, err := s.GrantSilk(marketBuyer, price); err != nil {
		t.Fatal(err)
	}
	listing := listSword(t, s, domain.MarketSilk, price)
	offer, err := s.MarketMakeOffer(domain.MarketOfferRequest{ListingID: listing.ID, BuyerAccount: marketBuyer, Buyer: buyer,
		Price: offered, To: domain.MarketToWarehouse, Rules: both})
	if err != nil {
		t.Fatal(err)
	}
	_, _, accepted := s.MarketAcceptOffer(domain.MarketAcceptRequest{OfferID: offer.ID, SellerAccount: marketSeller, Buyer: buyer,
		BagSlot: -1, Admit: admitAll, Rules: goldOnly})
	_, bought := s.MarketBuy(domain.MarketBuyRequest{ListingID: listing.ID, Version: listing.Version, BuyerAccount: marketBuyer,
		To: domain.MarketToWarehouse, Admit: admitAll, Rules: goldOnly})
	if _, err := s.MarketWithdrawOffer(marketBuyer, offer.ID); err != nil {
		t.Fatal(err)
	}
	_, offeredAgain := s.MarketMakeOffer(domain.MarketOfferRequest{ListingID: listing.ID, BuyerAccount: marketBuyer, Buyer: buyer,
		Price: offered, To: domain.MarketToWarehouse, Rules: goldOnly})
	if _, err := s.MarketCancel(marketSeller, listing.ID); err != nil {
		t.Fatalf("the seller could not take the listing back: %v", err)
	}
	relist := domain.MarketListRequest{Division: testDivision, Account: marketSeller, Slot: 0, Currency: domain.MarketSilk,
		Price: price, Admit: admitAll, Rules: goldOnly}
	_, listed := s.MarketList(relist)
	for door, err := range map[string]error{"accept": accepted, "buy": bought, "offer": offeredAgain, "list": listed} {
		if !errors.Is(err, domain.ErrMarketGoldOnly) {
			t.Errorf("%s: %v, want %v", door, err, domain.ErrMarketGoldOnly)
		}
	}
	if n := swordCount(t, s, seller, buyer); n != 1 {
		t.Fatalf("%d swords", n)
	}
	relist.Currency = domain.MarketGold
	if _, err := s.MarketList(relist); err != nil {
		t.Fatalf("gold listing: %v", err)
	}
}
