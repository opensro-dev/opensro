/*
===========================================================================

paidsilk_test.go - free Silk moves once, paid Silk never

===========================================================================
*/
package store

import (
	"errors"
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

const (
	freeStarter = 300
	freeEarned  = 50
	freeBonus   = 20
	freeBankCap = 1000
	paidAmount  = 500
)

/*
================
splitWallet

An account holding all three balances.
================
*/
func splitWallet(t *testing.T, s *Store, account string) {
	t.Helper()
	if _, err := s.GrantBetaSilkStarter(account, freeStarter); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.CreditBetaSilk(account, freeEarned, freeBankCap, 0); err != nil {
		t.Fatal(err)
	}
	rewardReferral(t, s, account)
}

/*
================
rewardReferral
================
*/
func rewardReferral(t *testing.T, s *Store, account string) {
	t.Helper()
	tx, err := s.beginTxLocked()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback() }()
	if err := creditGiftSilkTx(tx, account, freeBonus, 1); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

/*
================
requireBalance
================
*/
func requireBalance(t *testing.T, s *Store, account string, want domain.MallBalance) {
	t.Helper()
	if got, err := readMallBalance(s.syncDBLocked(), account); err != nil || got != want {
		t.Fatalf("%s holds %+v, %v; want %+v", account, got, err, want)
	}
}

/*
================
startPaid
================
*/
func startPaid(t *testing.T, s *Store, wantWallets int, wantMoved int64) {
	t.Helper()
	if wallets, moved, err := s.UsePaidSilk(true); err != nil || wallets != wantWallets || moved != wantMoved {
		t.Fatalf("moved %d in %d wallets, %v; want %d in %d", moved, wallets, err, wantMoved, wantWallets)
	}
}

/*
================
TestPaidSilkStandsApart

All three balances become Bonus Silk, every later gift too, and only an
outside credit is Silk. A restart moves nothing, paid Silk least of all.
================
*/
func TestPaidSilkStandsApart(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	splitWallet(t, s, "a")
	requireBalance(t, s, "a", domain.MallBalance{Silk: freeStarter, EarnedSilk: freeEarned, GiftSilk: freeBonus})
	free := uint32(freeStarter + freeEarned + freeBonus)
	startPaid(t, s, 1, freeStarter+freeEarned)
	requireBalance(t, s, "a", domain.MallBalance{GiftSilk: free})
	if _, _, err := s.ApplyWalletCredit(domain.WalletCredit{ID: 1, AccountID: "a", Silk: paidAmount}); err != nil {
		t.Fatal(err)
	}
	if _, credited, err := s.CreditBetaSilk("a", freeEarned, freeBankCap, 0); err != nil || !credited {
		t.Fatalf("hourly credit: %v, %v", credited, err)
	}
	rewardReferral(t, s, "a")
	if balance, err := s.GrantSilk("a", freeBonus); err != nil || balance.Silk != paidAmount {
		t.Fatalf("staff grant: %+v, %v", balance, err)
	}
	if granted, err := s.GrantBetaSilkStarter("new", freeStarter); err != nil || !granted {
		t.Fatalf("starter: %v, %v", granted, err)
	}
	requireBalance(t, s, "new", domain.MallBalance{GiftSilk: freeStarter})
	free += freeEarned + freeBonus + freeBonus
	requireBalance(t, s, "a", domain.MallBalance{Silk: paidAmount, GiftSilk: free})
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	if _, _, err := reopened.UsePaidSilk(false); !errors.Is(err, errPaidSilkOff) {
		t.Fatalf("turned off after the start: %v", err)
	}
	startPaid(t, reopened, 0, 0)
	requireBalance(t, reopened, "a", domain.MallBalance{Silk: paidAmount, GiftSilk: free})
}

/*
================
TestReferralPaysBonusSilkOnly
================
*/
func TestReferralPaysBonusSilkOnly(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	defer s.Close()
	startPaid(t, s, 0, 0)
	code, err := s.ReferralCode("inviter")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.LinkReferral("friend", code, false); err != nil {
		t.Fatal(err)
	}
	playReferee(t, s, "friend", 30)
	if paid, err := s.QualifyReferral("friend", 30, testReferralRewards); !paid || err != nil {
		t.Fatalf("not paid at the level: %v, %v", paid, err)
	}
	requireBalance(t, s, "inviter", domain.MallBalance{GiftSilk: testReferralRewards.ReferrerSilk})
	requireBalance(t, s, "friend", domain.MallBalance{GiftSilk: testReferralRewards.RefereeSilk})
}

/*
================
TestPaidSilkCapCountsBonusSilkOnly

Paid Silk never stops the hourly Silk, and the cap still holds.
================
*/
func TestPaidSilkCapCountsBonusSilkOnly(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	startPaid(t, s, 0, 0)
	if _, _, err := s.ApplyWalletCredit(domain.WalletCredit{ID: 1, AccountID: "a", Silk: 2 * freeBankCap}); err != nil {
		t.Fatal(err)
	}
	if _, credited, err := s.CreditBetaSilk("a", 2*freeBankCap, freeBankCap, 0); err != nil || !credited {
		t.Fatalf("under the cap: %v, %v", credited, err)
	}
	if _, credited, err := s.CreditBetaSilk("a", freeEarned, freeBankCap, 0); err != nil || credited {
		t.Fatalf("at the cap: %v, %v", credited, err)
	}
	requireBalance(t, s, "a", domain.MallBalance{Silk: 2 * freeBankCap, GiftSilk: freeBankCap})
}

/*
================
TestPaidSilkRefusesAnUnsafeStart

A wallet that would overflow, or Silk paid for before the start: nothing
moves for anybody.
================
*/
func TestPaidSilkRefusesAnUnsafeStart(t *testing.T) {
	t.Parallel()
	for name, spoil := range map[string]func(*Store) error{
		"overfull": func(s *Store) error {
			_, err := s.syncDBLocked().Exec("UPDATE mall_accounts SET silk = ? WHERE account_id = 'b'", int64(math.MaxUint32))
			return err
		},
		"already paid": func(s *Store) error {
			_, _, err := s.ApplyWalletCredit(domain.WalletCredit{ID: 1, AccountID: "b", Silk: paidAmount})
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			s := openTest(t, t.TempDir(), newTestClock())
			splitWallet(t, s, "a")
			splitWallet(t, s, "b")
			if err := spoil(s); err != nil {
				t.Fatal(err)
			}
			if _, _, err := s.UsePaidSilk(true); err == nil {
				t.Fatal("an unsafe start went through")
			}
			requireBalance(t, s, "a", domain.MallBalance{Silk: freeStarter, EarnedSilk: freeEarned, GiftSilk: freeBonus})
		})
	}
}

/*
================
TestPaidSilkShutsOlderBinariesOut

After the start the stamp lies past any older binary's read window, and
stays there through an ordinary commit; before it, nothing changed.
================
*/
func TestPaidSilkShutsOlderBinariesOut(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	stamp := func(s *Store) int {
		got, err := readMetaInt(s.syncDBLocked(), metaKeyLayoutVersion, 0)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	if _, _, err := s.UsePaidSilk(false); err != nil || stamp(s) != CurrentLayoutVersion {
		t.Fatalf("off: stamp %d, %v", stamp(s), err)
	}
	startPaid(t, s, 0, 0)
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	startPaid(t, reopened, 0, 0)
	if got := stamp(reopened); got != layoutFence+CurrentLayoutVersion || got <= CurrentLayoutVersion+StoreReadHeadroom {
		t.Fatalf("on: stamp %d", got)
	}
	// A later layout is stamped on its own side of the fence.
	if err := stampLayoutTx(reopened.syncDBLocked(), CurrentLayoutVersion+1); err != nil || stamp(reopened) != layoutFence+CurrentLayoutVersion+1 {
		t.Fatalf("next layout: stamp %d, %v", stamp(reopened), err)
	}
}

/*
================
TestStarterSilkAfterAnOutsideCredit

Buying before ever playing does not cost the starter Silk, which still comes
once.
================
*/
func TestStarterSilkAfterAnOutsideCredit(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	startPaid(t, s, 0, 0)
	for id := int64(1); id <= 2; id++ {
		if _, _, err := s.ApplyWalletCredit(domain.WalletCredit{ID: id, AccountID: "a", Silk: paidAmount}); err != nil {
			t.Fatal(err)
		}
	}
	for i, want := range []bool{true, false} {
		if granted, err := s.GrantBetaSilkStarter("a", freeStarter); err != nil || granted != want {
			t.Fatalf("entry %d: %v, %v", i, granted, err)
		}
	}
	requireBalance(t, s, "a", domain.MallBalance{Silk: 2 * paidAmount, GiftSilk: freeStarter})
	if _, _, err := s.ApplyWalletCredit(domain.WalletCredit{ID: 3, AccountID: "a", Silk: paidAmount}); err != nil {
		t.Fatal(err)
	}
	if granted, err := s.GrantBetaSilkStarter("a", freeStarter); err != nil || granted {
		t.Fatalf("a later credit owed it again: %v, %v", granted, err)
	}
}

/*
================
TestPaidSilkHistoryNamesTheGood

What was spent before the first start reads as Bonus Silk; afterwards each
purchase is recorded with its good, both together or neither.
================
*/
func TestPaidSilkHistoryNamesTheGood(t *testing.T) {
	t.Parallel()
	clock := newTestClock()
	s := openTest(t, t.TempDir(), clock)
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "a", c); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GrantSilk("a", freeStarter); err != nil {
		t.Fatal(err)
	}
	keep := func(rows []domain.InventoryRow, _ bool) ([]domain.InventoryRow, error) { return rows, nil }
	good := domain.MallGood{Name: "SN_GOOD", Quantity: 2}
	buy := func(cost domain.MallBalance) {
		t.Helper()
		cost.Good = good
		clock.Advance(time.Second)
		if _, err := s.PurchaseMall(c, cost, keep); err != nil {
			t.Fatal(err)
		}
	}
	buy(domain.MallBalance{Silk: 1})
	clock.Advance(time.Second)
	startPaid(t, s, 1, freeStarter-1)
	if _, _, err := s.ApplyWalletCredit(domain.WalletCredit{ID: 1, AccountID: "a", Silk: paidAmount}); err != nil {
		t.Fatal(err)
	}
	buy(domain.MallBalance{Silk: 3})
	buy(domain.MallBalance{GiftSilk: 4})
	rows, total, err := s.SilkHistory(c, 1, 10)
	if err != nil || total != 8 || len(rows) != 3 {
		t.Fatalf("%+v, %d, %v", rows, total, err)
	}
	for i, want := range []domain.SilkHistoryRow{{Charged: 4, GiftSilk: 4, Good: good}, {Charged: 3, Good: good}, {Charged: 1, GiftSilk: 1}} {
		want.AtMs = rows[i].AtMs
		if rows[i] != want {
			t.Errorf("row %d: %+v, want %+v", i, rows[i], want)
		}
	}
	received, _, err := s.SilkReceived(c, 1, 10)
	if err != nil || len(received) != 2 || received[0].GiftSilk != 0 || received[1].GiftSilk != freeStarter {
		t.Fatalf("%+v, %v", received, err)
	}
}
