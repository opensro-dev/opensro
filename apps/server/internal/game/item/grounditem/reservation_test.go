/*
===========================================================================

reservation_test.go - a drop reserved to a list of characters

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards): a
rank's drops are its beneficiaries' for the reservation. Only they may
take them, the rotation walks only them with its own cursor, and the
release makes the drop public like any other.

===========================================================================
*/
package grounditem

import (
	"testing"
	"time"
)

/*
================
TestReservationAllowsOnlyItsMembers
================
*/
func TestReservationAllowsOnlyItsMembers(t *testing.T) {
	r := NewReservation([]uint32{7, 8, 9}, true)
	for _, gid := range []uint32{7, 8, 9} {
		if !r.Allows(gid) {
			t.Fatalf("member %d refused", gid)
		}
	}
	if r.Allows(10) || r.Allows(0) {
		t.Fatal("a stranger was allowed")
	}
	var none *Reservation
	if none.Allows(7) {
		t.Fatal("no reservation allowed a member")
	}
}

/*
================
TestReservationRotatesOverEligibleMembers

The cursor is the reservation's own: it skips who the caller refuses
and resumes after the last one served; no eligible member answers
false.
================
*/
func TestReservationRotatesOverEligibleMembers(t *testing.T) {
	r := NewReservation([]uint32{7, 8, 9}, true)
	away := map[uint32]bool{8: true}
	eligible := func(gid uint32) bool { return !away[gid] }
	var got []uint32
	for range 4 {
		gid, ok := r.Next(eligible)
		if !ok {
			t.Fatal("no member served")
		}
		got = append(got, gid)
	}
	if got[0] != 7 || got[1] != 9 || got[2] != 7 || got[3] != 9 {
		t.Fatalf("rotation = %v, want 7 9 7 9", got)
	}
	if _, ok := r.Next(func(uint32) bool { return false }); ok {
		t.Fatal("a refused rotation served")
	}
}

/*
================
TestReleaseMakesAReservedDropPublic
================
*/
func TestReleaseMakesAReservedDropPublic(t *testing.T) {
	registry := NewRegistry()
	dropped := time.Unix(10_000, 0)
	item := registry.Add("1", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: dropped, OwnerUntil: dropped.Add(2 * time.Minute),
		Reserved: NewReservation([]uint32{7, 8}, false)})
	if len(registry.ReleaseExpiredOwners("1", dropped.Add(OwnerLifetime), OwnerLifetime)) != 0 {
		t.Fatal("the reservation ended at the native 30 s")
	}
	if len(registry.ReleaseExpiredOwners("1", dropped.Add(2*time.Minute), OwnerLifetime)) != 1 {
		t.Fatal("the reservation did not end at its instant")
	}
	got, _ := registry.Get("1", item.Gid)
	if got.OwnerJID != 0 || got.Reserved != nil {
		t.Fatalf("released drop = %+v, want public", got)
	}
}

/*
================
TestReservedDropIsShownOwnerlessToItsBeneficiaries

The representative and every other viewer see the owner; another
beneficiary sees no owner, so its client offers the pickup.
================
*/
func TestReservedDropIsShownOwnerlessToItsBeneficiaries(t *testing.T) {
	item := Item{Gid: 1, OwnerJID: 7, Reserved: NewReservation([]uint32{7, 8}, false)}
	if row := item.PresentedTo(8).SpawnRow(false); row.HasOwner != 0 {
		t.Fatalf("the beneficiary sees owner %d", row.OwnerJID)
	}
	for _, viewer := range []uint32{7, 9} {
		if row := item.PresentedTo(viewer).SpawnRow(false); row.HasOwner == 0 || row.OwnerJID != 7 {
			t.Fatalf("viewer %d sees row %+v", viewer, row)
		}
	}
	plain := Item{Gid: 2, OwnerJID: 7}
	if row := plain.PresentedTo(8).SpawnRow(false); row.OwnerJID != 7 {
		t.Fatal("an ordinary reserved drop lost its owner")
	}
}
