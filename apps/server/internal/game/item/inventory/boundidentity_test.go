/*
===========================================================================

boundidentity_test.go - a bound stack merges only with a bound stack

Port-only (issue #1980): a merge keeps the destination row and rewrites
only its count, so bound quantity poured into an unbound row would come
out tradeable, and unbound quantity poured into a bound row would come
out locked. Every lane that pours counts - pickup grant, bag transfer,
whole-container transfer, storage eligibility - shares the inventory
stack identity; each is exercised here in both directions. A move the
client would merge but a mark keeps apart is refused (#6120).

===========================================================================
*/
package inventory

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

// boundTestCap is the fixture potion cap (itemdata MaxStack 50).
const boundTestCap = 50

/*
================
boundPotion

The stock HP potion as an inventory row, bound or not.
================
*/
func boundPotion(slot uint8, bound bool, quantity uint16) Item {
	return Item{
		Slot: slot, RefObjID: 3630, TypeFlags: wire.PackTypeFlags(3, 3, 1, 1),
		Quantity: quantity, ForgeBound: bound, RecordID: 1,
	}
}

/*
================
TestBoundPickupMergesOnlyWithBound

The laundering probe of the #2775 review, pinned at the grant: an
unbound x10 bag row plus a bound x25 ground pickup must stay two rows.
================
*/
func TestBoundPickupMergesOnlyWithBound(t *testing.T) {
	for _, tc := range []struct {
		bagBound, grantBound, merged bool
	}{
		{false, false, true},
		{true, true, true},
		{false, true, false},
		{true, false, false},
	} {
		inv := New([]Item{boundPotion(13, tc.bagBound, 10)}, domain.DefaultInventorySize)
		grant, fault := inv.GrantStack(boundPotion(0, tc.grantBound, 25), boundTestCap)
		if fault != nil {
			t.Fatal(fault)
		}
		if grant.Merged != tc.merged {
			t.Fatalf("bag bound=%v, pickup bound=%v: merged=%v, want %v",
				tc.bagBound, tc.grantBound, grant.Merged, tc.merged)
		}
		row, _ := inv.At(13)
		if tc.merged {
			if row.Quantity != 35 || row.ForgeBound != tc.bagBound || inv.Len() != 1 {
				t.Fatalf("bag bound=%v, pickup bound=%v: rows %+v",
					tc.bagBound, tc.grantBound, inv.Items())
			}
			continue
		}
		landed, _ := inv.At(grant.DestSlot)
		if row.Quantity != 10 || row.ForgeBound != tc.bagBound ||
			landed.Quantity != 25 || landed.ForgeBound != tc.grantBound || inv.Len() != 2 {
			t.Fatalf("bag bound=%v, pickup bound=%v poured across the mark: %+v",
				tc.bagBound, tc.grantBound, inv.Items())
		}
	}
}

/*
================
TestBoundBagTransferMergesOnlyWithBound

The manual bag merge (CPSMission_MergeOrSwapItems): a mixed pair is
refused with the cannot-combine notice and both rows stay as they were
(#6120). A swap would keep each mark, but the client, which sees no
mark, merges the pair on a success answer.
================
*/
func TestBoundBagTransferMergesOnlyWithBound(t *testing.T) {
	for _, tc := range []struct {
		destBound, sourceBound, merged bool
	}{
		{false, false, true},
		{true, true, true},
		{false, true, false},
		{true, false, false},
	} {
		inv := New([]Item{
			boundPotion(13, tc.destBound, 10),
			boundPotion(14, tc.sourceBound, 25),
		}, domain.DefaultInventorySize)
		_, fault := inv.Transfer(14, 13, 25, boundTestCap)
		dest, _ := inv.At(13)
		if tc.merged {
			if fault != nil || dest.Quantity != 35 || dest.ForgeBound != tc.destBound || inv.Len() != 1 {
				t.Fatalf("dest bound=%v, source bound=%v: fault %v, rows %+v",
					tc.destBound, tc.sourceBound, fault, inv.Items())
			}
			continue
		}
		source, _ := inv.At(14)
		if fault == nil || fault.Code != wire.ErrCodeCannotBeMerged {
			t.Fatalf("dest bound=%v, source bound=%v: fault %v, want cannot-combine", tc.destBound, tc.sourceBound, fault)
		}
		if dest.Quantity != 10 || dest.ForgeBound != tc.destBound ||
			source.Quantity != 25 || source.ForgeBound != tc.sourceBound || inv.Len() != 2 {
			t.Fatalf("dest bound=%v, source bound=%v moved on a refusal: %+v",
				tc.destBound, tc.sourceBound, inv.Items())
		}
	}
}

/*
================
TestEarnedScrollStacksRefuseToCombine

The report behind #6120: Reverse Return Scrolls bought with earned Silk
and bought otherwise. Dropping the 9 onto the 12 must change nothing,
or the client shows 21 in one slot while the server keeps 9 and 12.
================
*/
func TestEarnedScrollStacksRefuseToCombine(t *testing.T) {
	scroll := func(slot uint8, earned bool, quantity uint16) Item {
		return Item{
			Slot: slot, RefObjID: 3795, Codename: "ITEM_MALL_REVERSE_RETURN_SCROLL",
			TypeFlags: wire.PackTypeFlags(3, 3, 3, 3), Quantity: quantity, EarnedBought: earned, RecordID: 1,
		}
	}
	inv := New([]Item{scroll(13, false, 12), scroll(14, true, 9)}, domain.DefaultInventorySize)
	_, fault := inv.Transfer(14, 13, 9, boundTestCap)
	if fault == nil || fault.Code != wire.ErrCodeCannotBeMerged {
		t.Fatalf("fault %v, want cannot-combine", fault)
	}
	kept, _ := inv.At(13)
	moved, _ := inv.At(14)
	if kept.Quantity != 12 || kept.EarnedBought || moved.Quantity != 9 || !moved.EarnedBought {
		t.Fatalf("rows changed on a refusal: %+v", inv.Items())
	}
}

/*
================
TestBoundContainerTransferRefusesMixedPairs

The whole-container transfer: a mixed stacked pair is refused like the
bag merge (#6120). Two singles at cap one still swap rows, since the
client's native arm only exchanges their counts and shows the same.
================
*/
func TestBoundContainerTransferRefusesMixedPairs(t *testing.T) {
	bag := New([]Item{boundPotion(13, true, 10)}, domain.DefaultInventorySize)
	pet, fault := NewContainer([]Item{boundPotion(0, false, 10)}, 10)
	if fault != nil {
		t.Fatal(fault)
	}
	fault = bag.TransferWholeTo(pet, 13, 0, boundTestCap)
	if fault == nil || fault.Code != wire.ErrCodeCannotBeMerged {
		t.Fatalf("stacked mixed transfer: fault %v, want cannot-combine", fault)
	}
	inBag, _ := bag.At(13)
	inPet, _ := pet.At(0)
	if inBag.Quantity != 10 || !inBag.ForgeBound || inPet.Quantity != 10 || inPet.ForgeBound {
		t.Fatalf("stacked transfer moved on a refusal: bag %+v pet %+v", inBag, inPet)
	}

	single := New([]Item{boundPotion(13, true, 1)}, domain.DefaultInventorySize)
	pouch, fault := NewContainer([]Item{boundPotion(0, false, 1)}, 10)
	if fault != nil {
		t.Fatal(fault)
	}
	if fault := single.TransferWholeTo(pouch, 13, 0, 1); fault != nil {
		t.Fatal(fault)
	}
	inBag, _ = single.At(13)
	inPet, _ = pouch.At(0)
	if inBag.Quantity != 1 || inBag.ForgeBound || inPet.Quantity != 1 || !inPet.ForgeBound {
		t.Fatalf("singleton transfer crossed the mark: bag %+v pet %+v", inBag, inPet)
	}

	merged := New([]Item{boundPotion(13, true, 10)}, domain.DefaultInventorySize)
	kin, fault := NewContainer([]Item{boundPotion(0, true, 10)}, 10)
	if fault != nil {
		t.Fatal(fault)
	}
	if fault := merged.TransferWholeTo(kin, 13, 0, boundTestCap); fault != nil {
		t.Fatal(fault)
	}
	row, _ := kin.At(0)
	if row.Quantity != 20 || !row.ForgeBound || merged.Len() != 0 {
		t.Fatalf("bound stacks did not merge across containers: %+v", kin.Items())
	}
}

/*
================
earnedPotion

The stock HP potion as an inventory row, earned-marked or not (#4133).
================
*/
func earnedPotion(slot uint8, earned bool, quantity uint16) Item {
	return Item{
		Slot: slot, RefObjID: 3630, TypeFlags: wire.PackTypeFlags(3, 3, 1, 1),
		Quantity: quantity, EarnedBought: earned, RecordID: 1,
	}
}

/*
================
TestEarnedPickupMergesOnlyWithEarned

The earned mark rides the same identity as the seal: earned quantity
poured into an unmarked row would come out untradable, and unmarked
quantity poured into an earned row would come out tradable. Neither
pour may happen.
================
*/
func TestEarnedPickupMergesOnlyWithEarned(t *testing.T) {
	for _, tc := range []struct {
		bagEarned, grantEarned, merged bool
	}{
		{false, false, true},
		{true, true, true},
		{false, true, false},
		{true, false, false},
	} {
		inv := New([]Item{earnedPotion(13, tc.bagEarned, 10)}, domain.DefaultInventorySize)
		grant, fault := inv.GrantStack(earnedPotion(0, tc.grantEarned, 25), boundTestCap)
		if fault != nil {
			t.Fatal(fault)
		}
		if grant.Merged != tc.merged {
			t.Fatalf("bag earned=%v, pickup earned=%v: merged=%v, want %v",
				tc.bagEarned, tc.grantEarned, grant.Merged, tc.merged)
		}
		row, _ := inv.At(13)
		if tc.merged {
			if row.Quantity != 35 || row.EarnedBought != tc.bagEarned || inv.Len() != 1 {
				t.Fatalf("bag earned=%v, pickup earned=%v: rows %+v",
					tc.bagEarned, tc.grantEarned, inv.Items())
			}
			continue
		}
		landed, _ := inv.At(grant.DestSlot)
		if row.Quantity != 10 || row.EarnedBought != tc.bagEarned ||
			landed.Quantity != 25 || landed.EarnedBought != tc.grantEarned || inv.Len() != 2 {
			t.Fatalf("bag earned=%v, pickup earned=%v poured across the mark: %+v",
				tc.bagEarned, tc.grantEarned, inv.Items())
		}
	}
}

/*
================
TestBoundStorageEligibilitySplitsByBound
================
*/
func TestBoundStorageEligibilitySplitsByBound(t *testing.T) {
	for _, tc := range []struct {
		targetBound, incomingBound bool
		want                       int32
	}{
		{false, false, 5},
		{true, true, 5},
		{false, true, 0},
		{true, false, 0},
	} {
		inv := New([]Item{boundPotion(13, tc.targetBound, 10)}, domain.DefaultInventorySize)
		incoming := boundPotion(0, tc.incomingBound, 5)
		if got := inv.GetSplitEligibility(13, &incoming, boundTestCap); got != tc.want {
			t.Fatalf("target bound=%v, incoming bound=%v: eligibility %d, want %d",
				tc.targetBound, tc.incomingBound, got, tc.want)
		}
	}
}

/*
================
TestCharacterBoundStacksMergeOnlyWithBound

Port-only, custom (wave 1): the character-bound mark is stack identity
like the forge seal, so an unbound grant never pours into a bound row
nor a bound one into an unbound row.
================
*/
func TestCharacterBoundStacksMergeOnlyWithBound(t *testing.T) {
	for _, tc := range []struct {
		bagBound, grantBound, merged bool
	}{
		{false, false, true},
		{true, true, true},
		{false, true, false},
		{true, false, false},
	} {
		bag, grant := boundPotion(13, false, 10), boundPotion(0, false, 25)
		bag.CharacterBound, grant.CharacterBound = tc.bagBound, tc.grantBound
		inv := New([]Item{bag}, domain.DefaultInventorySize)
		landed, fault := inv.GrantStack(grant, boundTestCap)
		if fault != nil {
			t.Fatal(fault)
		}
		if landed.Merged != tc.merged {
			t.Fatalf("bag bound=%v, grant bound=%v: merged=%v, want %v", tc.bagBound, tc.grantBound, landed.Merged, tc.merged)
		}
	}
}
