/*
===========================================================================

enraged_reservation_test.go - pickups of a drop reserved to a rank

A rank's drops (grounditem.Reservation) are taken by its beneficiaries
only: a member of the owner's party who is not one is refused, a
beneficiary outside it is not. The share mode frozen at the kill
decides the rotation and the gold split, over the beneficiaries only.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// reservedTestOwner is the rank's representative, a party member
	// the fixtures do not build.
	reservedTestOwner = 100099
	// reservedTestWindow is the event's reservation.
	reservedTestWindow = 120 * time.Second
)

/*
================
reservedGoldAt

A gold heap at character's feet, shown as owner's and reserved to
members.
================
*/
func reservedGoldAt(rt *Runtime, clock *fakeClock, character *enterworld.Character, owner uint32, r *grounditem.Reservation) grounditem.Item {
	spawn := simulation.SeedWorldState(character).Spawn
	drop := PlanGoldDrop(GoldHeapRef{RefObjID: 62, Codename: "ITEM_ETC_GOLD_02", Tid1: 3, Tid2: 3, Tid3: 5, Tid4: 2},
		101, spawn, "enraged", clock.Now())
	drop.OwnerJID, drop.OwnerUntil, drop.Reserved = owner, clock.Now().Add(reservedTestWindow), r
	return rt.Ground.Add(testDivision, drop)
}

/*
================
TestReservedDropRefusesAPartyMemberWhoIsNoBeneficiary

Invited after the kill into the owner's item-share party: refused until
the reservation ends.
================
*/
func TestReservedDropRefusesAPartyMemberWhoIsNoBeneficiary(t *testing.T) {
	character := testCharacter()
	rt, clock := newTestRuntime(character, testItems())
	rt.CanPickupOwnedDrop = itemSharePartyWith(t, character, reservedTestOwner).CanPickupOwnedDrop
	drop := reservedGoldAt(rt, clock, character, reservedTestOwner, grounditem.NewReservation([]uint32{reservedTestOwner}, true))
	result := rt.HandleTargetInteract(testDivision, character, wire.TargetInteract{Gid: drop.Gid}.Encode())
	if want := wire.EncodeItemMoveError(wire.ErrCodeLockedByOther); len(result.Frames) == 0 || !bytes.Equal(result.Frames[0].Payload, want) {
		t.Fatalf("a party member who is no beneficiary took the drop: %+v", result.Frames)
	}
	if rt.cosPickupTargetRetired(testDivision, character, simulation.SeedWorldState(character).Spawn, drop) == false {
		t.Fatal("a pet of a non-beneficiary may fetch the drop")
	}
	rt.TickHook()(clock.At(reservedTestWindow).UnixMilli())
	result = rt.HandleTargetInteract(testDivision, character, wire.TargetInteract{Gid: drop.Gid}.Encode())
	assertOpcodes(t, result.Frames, wire.OpPickupAnim,
		wire.OpItemMoveResponse, wire.OpPointsUpdate, wire.OpObjectDespawn, wire.OpActionState)
}

/*
================
TestReservedDropServesABeneficiaryOutsideTheParty

A beneficiary who left the party (no party at all now) still takes the
rank's drop, and its pet may fetch it.
================
*/
func TestReservedDropServesABeneficiaryOutsideTheParty(t *testing.T) {
	character := testCharacter()
	rt, clock := newTestRuntime(character, testItems())
	self := enterworld.ObjectIDForCharacter(character)
	drop := reservedGoldAt(rt, clock, character, reservedTestOwner, grounditem.NewReservation([]uint32{reservedTestOwner, self}, true))
	if rt.cosPickupTargetRetired(testDivision, character, simulation.SeedWorldState(character).Spawn, drop) {
		t.Fatal("a beneficiary's pet may not fetch the drop")
	}
	result := rt.HandleTargetInteract(testDivision, character, wire.TargetInteract{Gid: drop.Gid}.Encode())
	assertOpcodes(t, result.Frames, wire.OpPickupAnim,
		wire.OpItemMoveResponse, wire.OpPointsUpdate, wire.OpObjectDespawn, wire.OpActionState)
}

/*
================
TestReservedRotationWalksTheBeneficiaries

Share on at the kill: the rotation walks the beneficiaries; a party
member who is not one never receives; share off: the picker keeps it.
================
*/
func TestReservedRotationWalksTheBeneficiaries(t *testing.T) {
	rt, _, picker, peer, _ := sharedPickupFixture(t)
	both := []uint32{enterworld.ObjectIDForCharacter(picker), enterworld.ObjectIDForCharacter(peer)}
	potion := grounditem.Item{Codename: "ITEM_ETC_HP_POTION_01", TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 1,
		OwnerJID: both[0], Reserved: grounditem.NewReservation(both, true)}
	got := map[string]int{}
	for range 4 {
		got[rt.partyPickupRecipient(testDivision, picker, potion, rt.Now().UnixMilli()).Name]++
	}
	if got[picker.Name] != 2 || got[peer.Name] != 2 {
		t.Fatalf("rotation over both = %v, want 2 each", got)
	}
	for _, r := range []*grounditem.Reservation{grounditem.NewReservation(both[:1], true), grounditem.NewReservation(both, false)} {
		potion.Reserved = r
		for range 4 {
			if who := rt.partyPickupRecipient(testDivision, picker, potion, rt.Now().UnixMilli()); who != picker {
				t.Fatalf("reservation %v handed the drop to %s", r.Members(), who.Name)
			}
		}
	}
}

/*
================
TestReservedGoldSplitsAmongTheBeneficiaries

Share on: the heap splits among the beneficiaries in range; a party
member who is not one takes nothing; share off: the picker keeps it.
================
*/
func TestReservedGoldSplitsAmongTheBeneficiaries(t *testing.T) {
	rt, _, picker, peer, _ := sharedPickupFixture(t)
	both := []uint32{enterworld.ObjectIDForCharacter(picker), enterworld.ObjectIDForCharacter(peer)}
	heap := grounditem.Item{GoldAmount: 101, OwnerJID: both[0], Reserved: grounditem.NewReservation(both, true)}
	shares := rt.pickupGoldShares(testDivision, picker, heap, rt.Now().UnixMilli())
	if len(shares) != 2 || shares[0].amount+shares[1].amount != 101 {
		t.Fatalf("split = %+v, want the picker and the peer", shares)
	}
	for _, r := range []*grounditem.Reservation{grounditem.NewReservation(both[:1], true), grounditem.NewReservation(both, false)} {
		heap.Reserved = r
		if shares := rt.pickupGoldShares(testDivision, picker, heap, rt.Now().UnixMilli()); shares != nil {
			t.Fatalf("reservation %v split %+v", r.Members(), shares)
		}
	}
	heap.Reserved = nil
	if shares := rt.pickupGoldShares(testDivision, picker, heap, rt.Now().UnixMilli()); len(shares) != 2 {
		t.Fatalf("an ordinary heap's native split = %+v", shares)
	}
}

/*
================
TestReservedDropBootstrapsOwnerlessForABeneficiary

A beneficiary entering the world meets the rank's drop without its
owner; a stranger meets it reserved.
================
*/
func TestReservedDropBootstrapsOwnerlessForABeneficiary(t *testing.T) {
	h := newPublicationHarness(t, false, 1)
	at := simulation.SeedWorldState(h.character).Spawn
	entry := &enterworld.LocalPlayerEntry{}
	entry.StartProfile.RegionID, entry.StartProfile.X, entry.StartProfile.Z = int64(at.RegionID), at.X, at.Z
	self := enterworld.ObjectIDForCharacter(h.character)
	for _, c := range []struct {
		members []uint32
		owned   bool
	}{{[]uint32{reservedTestOwner, self}, false}, {[]uint32{reservedTestOwner}, true}} {
		drop := reservedGoldAt(h.rt, h.clock, h.character, reservedTestOwner, grounditem.NewReservation(c.members, true))
		rows := h.rt.GroundObjectRows(testDivision, h.character, entry)
		h.rt.Ground.Remove(testDivision, drop.Gid)
		if len(rows) != 1 {
			t.Fatalf("%d rows", len(rows))
		}
		row, err := wire.DecodeGroundItemRow(rows[0].Payload, drop.TypeFlags, false)
		if err != nil {
			t.Fatal(err)
		}
		if owned := row.HasOwner != 0; owned != c.owned {
			t.Fatalf("members %v: row owned %v, want %v", c.members, owned, c.owned)
		}
	}
}
