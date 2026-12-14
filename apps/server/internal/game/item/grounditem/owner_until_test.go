/*
===========================================================================

owner_until_test.go - a reservation that ends at its own instant

Port-only, custom (SRO_SERVER_MISSIONS, Treasure Rush): a chest's drops
stay their winner's for the event's reservation (60 s by default), not
the native 30 s. The peek and the release both honour OwnerUntil, a
native reservation beside it keeps its 30 s, and the release clears the
exclusive mark with the owner, so the item is then public.

===========================================================================
*/
package grounditem

import (
	"testing"
	"time"
)

/*
================
TestRegistryOwnerUntilOutlivesTheNativeLifetime
================
*/
func TestRegistryOwnerUntilOutlivesTheNativeLifetime(t *testing.T) {
	registry := NewRegistry()
	dropped := time.Unix(10_000, 0)
	reservation := 60 * time.Second
	chest := registry.Add("1", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: dropped,
		OwnerUntil: dropped.Add(reservation), OwnerExclusive: true})
	native := registry.Add("1", Item{RefObjID: 2, OwnerJID: 7, DroppedAt: dropped})
	at := dropped.Add(OwnerLifetime)
	if !registry.HasExpiredOwner(at, OwnerLifetime) {
		t.Fatal("the native reservation beside the chest's did not expire at 30 s")
	}
	released := registry.ReleaseExpiredOwners("1", at, OwnerLifetime)
	if len(released) != 1 || released[0].Gid != native.Gid {
		t.Fatalf("released at 30 s = %+v, want only the native drop", released)
	}
	late := dropped.Add(reservation - time.Second)
	if registry.HasExpiredOwner(late, OwnerLifetime) || len(registry.ReleaseExpiredOwners("1", late, OwnerLifetime)) != 0 {
		t.Fatal("the chest's reservation ended before its own instant")
	}
	end := dropped.Add(reservation)
	if !registry.HasExpiredOwner(end, OwnerLifetime) {
		t.Fatal("the chest's reservation did not end at its own instant")
	}
	released = registry.ReleaseExpiredOwners("1", end, OwnerLifetime)
	if len(released) != 1 || released[0].Gid != chest.Gid {
		t.Fatalf("released at 60 s = %+v", released)
	}
	got, _ := registry.Get("1", chest.Gid)
	if got.OwnerJID != 0 || got.OwnerExclusive || !got.OwnerUntil.IsZero() {
		t.Fatalf("released chest drop = %+v, want public", got)
	}
}
