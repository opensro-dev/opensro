/*
===========================================================================

malllimit_test.go - per-character purchase receipts in shared storage

===========================================================================
*/
package store

import (
	"errors"
	"opensro.online/server/internal/domain"
	"testing"
	"time"
)

/*
================
TestMallLimitByCharacterAtomicAndEarnedOnly
================
*/
func TestMallLimitByCharacterAtomicAndEarnedOnly(t *testing.T) {
	clock := newTestClock()
	dir := t.TempDir()
	s := openTest(t, dir, clock)
	a, b := seededCharacter(), seededCharacter()
	b.Name = "Sibling"
	for _, c := range []*domain.Character{a, b} {
		if err := s.CreateCharacter(testDivision, "acct", c); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.syncDBLocked().Exec("INSERT INTO mall_accounts VALUES ('acct',1000,0,0)"); err != nil {
		t.Fatal(err)
	}
	cost := domain.MallBalance{Silk: 50, Limit: domain.MallLimit{Key: "clock", Days: 28}}
	grant := func(rows []domain.InventoryRow, earned bool) ([]domain.InventoryRow, error) {
		if !earned {
			t.Fatal("granted fallback")
		}
		return rows, nil
	}
	if _, err := s.PurchaseMall(a, cost, grant); err == nil {
		t.Fatal("spent grants")
	}
	if _, err := s.syncDBLocked().Exec("INSERT INTO mall_earned_silk VALUES ('acct',150)"); err != nil {
		t.Fatal(err)
	}
	// An old account receipt has no buyer ID. It cannot be assigned
	// to either sibling, and must not strand both of them.
	if _, err := s.TransactStorage(a, func(_ *domain.Character, room *domain.AccountStorage) error {
		room.MallRenewals = map[string]int64{cost.Limit.Key: s.now().Unix() + 86400}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	s.FailCommits(errors.New("disk"))
	if _, err := s.PurchaseMall(a, cost, grant); err == nil {
		t.Fatal("commit passed")
	}
	s.FailCommits(nil)
	if bal, err := s.PurchaseMall(a, cost, grant); err != nil || bal.EarnedSilk != 100 || bal.Silk != 1000 {
		t.Fatal(bal, err)
	}
	if bal, err := s.PurchaseMall(b, cost, grant); err != nil || bal.EarnedSilk != 50 {
		t.Fatal("sibling blocked", bal, err)
	}
	clock.Advance(28*24*time.Hour - time.Second)
	var wait domain.MallWait
	for _, buyer := range []*domain.Character{a, b} {
		if _, err := s.PurchaseMall(buyer, cost, grant); !errors.As(err, &wait) || wait.Minutes != 1 {
			t.Fatal("timer failed", buyer.ID, err)
		}
	}
	clock.Advance(time.Second)
	if bal, err := s.PurchaseMall(b, cost, grant); err != nil || bal.EarnedSilk != 0 {
		t.Fatal(bal, err)
	}

}

/*
================
TestMonkeyStarterWalletAndReceipt
================
*/
func TestMonkeyStarterWalletAndReceipt(t *testing.T) {
	clock := newTestClock()
	s := openTest(t, t.TempDir(), clock)
	buyer := seededCharacter()
	if err := s.CreateCharacter(testDivision, "acct", buyer); err != nil {
		t.Fatal(err)
	}
	if _, err := s.syncDBLocked().Exec("INSERT INTO mall_accounts VALUES ('acct',700,100,100)"); err != nil {
		t.Fatal(err)
	}
	grant := func(rows []domain.InventoryRow, earned bool) ([]domain.InventoryRow, error) {
		if earned {
			t.Fatal("starter purchase marked earned-only")
		}
		return rows, nil
	}
	cost := domain.MallBalance{Silk: 100, Limit: domain.MallLimit{Key: domain.BasicPickupScroll, Days: 28}}
	for _, other := range []string{"ITEM_COS_P_EXTENSION", "ITEM_COS_P_SNOWMAN_SCROLL"} {
		check := cost
		check.Limit.Key = other
		if _, err := s.PurchaseMall(buyer, check, grant); err == nil {
			t.Fatal("regular Silk accepted for", other)
		}
	}
	if b, err := s.PurchaseMall(buyer, cost, grant); err != nil || b.Silk != 600 || b.EarnedSilk != 0 {
		t.Fatal(b, err)
	}
	var wait domain.MallWait
	if _, err := s.PurchaseMall(buyer, cost, grant); !errors.As(err, &wait) {
		t.Fatal("missing purchase timer", err)
	}
	clock.Advance(28 * 24 * time.Hour)
	if _, err := s.syncDBLocked().Exec("INSERT INTO mall_earned_silk VALUES ('acct',40)"); err != nil {
		t.Fatal(err)
	}
	if b, err := s.PurchaseMall(buyer, cost, grant); err != nil || b.Silk != 540 || b.EarnedSilk != 0 {
		t.Fatal(b, err)
	}
}
