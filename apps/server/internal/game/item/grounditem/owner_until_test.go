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
	"slices"
	"testing"
	"time"
)

/*
================
releasedAt

The drops of division "1" that turn public at one instant. The peek must
announce them, and must be quiet again once they are released.
================
*/
func releasedAt(t *testing.T, registry *Registry, at time.Time) []uint32 {
	t.Helper()
	announced := registry.HasExpiredOwner(at)
	var gids []uint32
	for _, item := range registry.ReleaseExpiredOwners("1", at) {
		gids = append(gids, item.Gid)
	}
	if announced != (len(gids) != 0) || registry.HasExpiredOwner(at) {
		t.Errorf("the peek said %v before the release of %v and %v after it", announced, gids, registry.HasExpiredOwner(at))
	}
	return gids
}

/*
================
TestRegistryOwnerUntilOutlivesTheNativeLifetime

A chest's drop and a native one lie in one division. Each turns public at
its own end and not a millisecond before. OwnerUntil is memory only, so
after a restart both end at the native 30 s.
================
*/
func TestRegistryOwnerUntilOutlivesTheNativeLifetime(t *testing.T) {
	const reservation = 60 * time.Second
	registry, restarted := NewRegistry(), NewRegistry()
	dropped := time.Unix(10_000, 0)
	chest := registry.Add("1", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: dropped,
		OwnerUntil: dropped.Add(reservation), OwnerExclusive: true})
	native := registry.Add("1", Item{RefObjID: 2, OwnerJID: 7, DroppedAt: dropped})
	restarted.Restore(registry.Snapshot())
	for _, c := range []struct {
		name     string
		registry *Registry
		after    time.Duration
		want     []uint32
	}{
		{"just before the native end", registry, OwnerLifetime - time.Millisecond, nil},
		{"at the native end", registry, OwnerLifetime, []uint32{native.Gid}},
		{"just before the chest's end", registry, reservation - time.Millisecond, nil},
		{"at the chest's end", registry, reservation, []uint32{chest.Gid}},
		{"after a restart, just before the native end", restarted, OwnerLifetime - time.Millisecond, nil},
		{"after a restart, at the native end", restarted, OwnerLifetime, []uint32{chest.Gid, native.Gid}},
	} {
		if got := releasedAt(t, c.registry, dropped.Add(c.after)); !slices.Equal(got, c.want) {
			t.Errorf("%s: released %v, want %v", c.name, got, c.want)
		}
	}
	got, _ := registry.Get("1", chest.Gid)
	if got.OwnerJID != 0 || got.OwnerExclusive || !got.OwnerUntil.IsZero() {
		t.Fatalf("released chest drop = %+v, want public", got)
	}
}
