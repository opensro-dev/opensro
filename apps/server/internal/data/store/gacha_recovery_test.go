/*
===========================================================================
gacha_recovery_test.go - exercise older prizes through a real store
===========================================================================
*/
package store

import (
	"errors"
	"opensro.online/server/internal/domain"
	"testing"
)

const oldSeal = "ITEM_EVENT_EU_M_CLOTHES_09_FA_C_RARE"

type recoveryCase struct {
	name   string
	stored bool
	moves  []int
	want   int
}

/*
================
knownSeal
================
*/
func knownSeal(row domain.InventoryRow) bool { return row.Codename == oldSeal }

/*
================
TestGachaRecovery
================
*/
func TestGachaRecovery(t *testing.T) {
	for _, tc := range []recoveryCase{
		{"equipped", false, []int{1}, 1},
		{"storage", true, []int{1, -1}, 1},
		{"returned", false, []int{1, -1, 1}, 1},
		{"ambiguous", true, []int{2, -1}, 0},
		{"bulk replacement", false, []int{1}, 0},
		{"buyer", false, []int{1}, 0},
		{"forge", false, []int{1}, 0},
		{"duplicate", false, []int{1}, 0},
		{"no proof", false, nil, 0},
		{"missing move", true, []int{1}, 0},
		{"impossible", false, []int{1, 1, -1}, 0},
		{"changed hands", false, []int{1, -1, 1, -1, 1}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			checkRecovery(t, tc)
		})
	}
}

/*
================
checkRecovery
================
*/
func checkRecovery(t *testing.T, tc recoveryCase) {
	t.Helper()
	dir := t.TempDir()
	s, clock, seller, _ := marketFixtureIn(t, dir)
	_, err := s.TransactStorage(seller, func(c *domain.Character, room *domain.AccountStorage) error {
		row := room.Rows[0]
		row.Codename = oldSeal
		row.StackCount = 1
		row.Plus = 7
		row.AccountSupply = tc.name == "buyer"
		row.CharacterBound = row.AccountSupply
		row.ForgeBound = tc.name == "forge"
		if tc.stored {
			room.Rows[0] = row
		} else {
			room.Rows = nil
			if tc.name == "duplicate" {
				room.Rows = []domain.InventoryRow{row}
			}
			c.MissionInventory = []domain.InventoryRow{row}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	db := s.syncDBLocked()
	if _, err := db.Exec("DELETE FROM item_ledger WHERE item=?", oldSeal); err != nil {
		t.Fatal(err)
	}
	if tc.name == "bulk replacement" {
		_, err = db.Exec("INSERT INTO item_ledger_char_hours(hour_ms,char_id,door,item,total,n) VALUES(0,?,?,?,0,2)", seller.ID, "pickup-item", oldSeal)
		if err != nil {
			t.Fatal(err)
		}
	}
	for i, delta := range tc.moves {
		door := "storage-transfer"
		if i == 0 {
			door = "gacha-exchange"
		}
		if i == 3 {
			door = "market-list"
		}
		if _, err := db.Exec("INSERT INTO item_ledger(at_ms,division,char_id,door,item,count) VALUES(?,?,?,?,?,?)", i, testDivision, seller.ID, door, oldSeal, delta); err != nil {
			t.Fatal(err)
		}
	}
	if tc.want == 1 {
		s.FailCommits(errors.New("disk full"))
		_, failure := s.RecoverGachaSeals(testDivision, knownSeal)
		s.FailCommits(nil)
		if failure == nil {
			t.Fatal("failed commit succeeded")
		}
		room, err := s.readAccountStorage(db, marketSeller)
		if err != nil {
			t.Fatal(err)
		}
		if tc.stored && room.Rows[0].RewardSale || !tc.stored && seller.MissionInventory[0].RewardSale {
			t.Fatal("uncommitted right visible")
		}
	}
	got, err := s.RecoverGachaSeals(testDivision, knownSeal)
	if err != nil || got.Granted != tc.want {
		t.Fatalf("recovery %+v %v", got, err)
	}
	if tc.want == 1 && tc.stored {
		room, err := s.readAccountStorage(db, marketSeller)
		if err != nil || !room.Rows[0].RewardSale || room.Rows[0].WarehouseOwner != domain.WarehouseOwnerKey(testDivision, seller.ID) {
			t.Fatalf("owner %+v %v", room, err)
		}
	}
	if !tc.stored {
		row := seller.MissionInventory[0]
		if row.RewardSale != (tc.want == 1) || row.CharacterBound != (row.RewardSale || row.AccountSupply) || row.Plus != 7 {
			t.Fatalf("unexpected flags %+v", row)
		}
	}
	s.Close()
	s = openTest(t, dir, clock)
	defer s.Close()
	if got, err = s.RecoverGachaSeals(testDivision, knownSeal); err != nil || !got.AlreadyApplied {
		t.Fatalf("replayed %+v %v", got, err)
	}
}

/*
================
TestRewardOfferAccountLock

Both buyer paths must charge once, take the same fee and consume the mark.
================
*/
func TestRewardOfferAccountLock(t *testing.T) {
	s, buyer, l := rewardListing(t)
	offer, err := s.MarketMakeOffer(domain.MarketOfferRequest{ListingID: l.ID, BuyerAccount: marketBuyer, Buyer: buyer, Price: 800, To: domain.MarketToWarehouse, Rules: testOfferRules})
	if err != nil {
		t.Fatal(err)
	}
	req := domain.MarketAcceptRequest{Admit: admitAll, OfferID: offer.ID, SellerAccount: marketSeller, Buyer: buyer, BagSlot: -1, Rules: testOfferRules}
	before := *buyer.Gold
	sale, _, err := s.MarketAcceptOffer(req)
	if err != nil || sale.Fee != 8 || *buyer.Gold != before-800 {
		t.Fatalf("settlement %+v %v", sale, err)
	}
	if _, _, err = s.MarketAcceptOffer(req); err == nil || *buyer.Gold != before-800 {
		t.Fatal("duplicate offer payment")
	}
	room, err := s.readAccountStorage(s.syncDBLocked(), marketBuyer)
	if err != nil || len(room.Rows) != 1 {
		t.Fatalf("buyer room %+v %v", room, err)
	}
	item := room.Rows[0]
	if !item.CharacterBound || !item.AccountSupply || item.RewardSale || item.WarehouseOwner != "" {
		t.Fatalf("unexpected lock %+v", item)
	}
}

/*
================
TestGachaHistoryOutageLeavesNoReceipt

A broken analytics table can delay a repair but must never consume the
receipt or turn a real snapshot persistence failure into a warning.
================
*/
func TestGachaHistoryOutageLeavesNoReceipt(t *testing.T) {
	s, _, _, _ := marketFixture(t)
	db := s.syncDBLocked()
	if _, err := db.Exec("ALTER TABLE item_ledger_char_hours RENAME TO unavailable_hours"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RecoverGachaSeals(testDivision, knownSeal); !errors.Is(err, ErrGachaHistory) {
		t.Fatalf("expected history refusal, got %v", err)
	}
	if _, err := db.Exec("ALTER TABLE unavailable_hours RENAME TO item_ledger_char_hours"); err != nil {
		t.Fatal(err)
	}
	if result, err := s.RecoverGachaSeals(testDivision, knownSeal); err != nil || result.AlreadyApplied {
		t.Fatalf("history retry %+v %v", result, err)
	}
}
