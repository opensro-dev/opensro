/*
===========================================================================

spend_test.go - paying with an item takes the bag's stacks, lowest first

===========================================================================
*/
package inventory

import (
	"testing"

	"opensro.online/server/internal/domain"
)

const spendTestCoin = "ITEM_ETC_ARENA_COIN"

/*
================
spendTestInventory

A bag with coin stacks at slots 20 (5), 14 (3) and 30 (40), a worn row
of the same codename in socket 2 that must never pay, and another item.
================
*/
func spendTestInventory() *Inventory {
	return New([]Item{
		{Slot: 2, Codename: spendTestCoin, Quantity: 99},
		{Slot: 20, Codename: spendTestCoin, Quantity: 5},
		{Slot: 14, Codename: spendTestCoin, Quantity: 3},
		{Slot: 30, Codename: spendTestCoin, Quantity: 40},
		{Slot: 15, Codename: "ITEM_ETC_HP_POTION_01", Quantity: 10},
	}, domain.DefaultInventorySize)
}

/*
================
TestBagCountSumsOnlyBagStacks
================
*/
func TestBagCountSumsOnlyBagStacks(t *testing.T) {
	if got := spendTestInventory().BagCount(spendTestCoin); got != 48 {
		t.Fatalf("BagCount = %d, want 48 (the worn row does not pay)", got)
	}
}

/*
================
TestSpendFromBagTakesTheLowestSlotsFirst
================
*/
func TestSpendFromBagTakesTheLowestSlotsFirst(t *testing.T) {
	inv := spendTestInventory()
	touched, ok := inv.SpendFromBag(spendTestCoin, 10)
	if !ok {
		t.Fatal("spend of 10 from 48 refused")
	}
	if len(touched) != 3 || touched[0] != 14 || touched[1] != 20 || touched[2] != 30 {
		t.Fatalf("touched %v, want [14 20 30]", touched)
	}
	if _, held := inv.At(14); held {
		t.Error("slot 14 emptied by the spend still holds a row")
	}
	if _, held := inv.At(20); held {
		t.Error("slot 20 emptied by the spend still holds a row")
	}
	if item, _ := inv.At(30); item.Quantity != 38 {
		t.Errorf("slot 30 holds %d, want 38", item.Quantity)
	}
	if item, _ := inv.At(2); item.Quantity != 99 {
		t.Errorf("the worn row changed to %d", item.Quantity)
	}
	if got := inv.BagCount(spendTestCoin); got != 38 {
		t.Errorf("BagCount after = %d, want 38", got)
	}
}

/*
================
TestSpendFromBagRefusesShortAndChangesNothing
================
*/
func TestSpendFromBagRefusesShortAndChangesNothing(t *testing.T) {
	inv := spendTestInventory()
	if _, ok := inv.SpendFromBag(spendTestCoin, 49); ok {
		t.Fatal("spend of 49 from 48 admitted")
	}
	if got := inv.BagCount(spendTestCoin); got != 48 {
		t.Errorf("a refused spend changed the bag: %d coins", got)
	}
	if inv.Len() != 5 {
		t.Errorf("a refused spend changed the rows: %d", inv.Len())
	}
}
