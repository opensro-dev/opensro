/*
===========================================================================

mallfreegoods_test.go - a free good is taken once per account, and for good

===========================================================================
*/
package store

import (
	"errors"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestMallFreeGoodOncePerAccount
================
*/
func TestMallFreeGoodOncePerAccount(t *testing.T) {
	t.Parallel()

	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	first, second := seededCharacter(), seededCharacter()
	second.Name = "MallSibling"
	for _, character := range []*domain.Character{first, second} {
		if err := s.CreateCharacter(testDivision, "mall-account", character); err != nil {
			t.Fatal(err)
		}
	}
	cost := domain.MallBalance{FreeGood: "PACKAGE_X"}
	grant := func(rows []domain.InventoryRow, _ bool) ([]domain.InventoryRow, error) {
		rows[0].StackCount++
		return rows, nil
	}
	s.FailCommits(errors.New("disk failure"))
	if _, err := s.PurchaseMall(first, cost, grant); err == nil {
		t.Fatal("accepted a failed commit")
	}
	s.FailCommits(nil)
	if _, err := s.PurchaseMall(first, cost, grant); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PurchaseMall(second, cost, grant); err == nil || second.MissionInventory[0].StackCount != 1 {
		t.Fatalf("the account took it twice: %v", err)
	}
	s.Close()
	reopened := openTest(t, dir, clock)
	taken, err := reopened.MallFreeGoodsTaken(reopened.Characters().CharactersForDivision(testDivision)[0])
	if err != nil || len(taken) != 1 || !taken["PACKAGE_X"] {
		t.Fatalf("after a restart: %v, %v", taken, err)
	}
}
