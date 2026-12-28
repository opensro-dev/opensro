package grounditem

import (
	"math/rand"
	"slices"
	"testing"
	"time"
)

func TestSetStackCountRewritesInPlace(t *testing.T) {
	registry := NewRegistry()
	added := registry.Add("1", Item{RefObjID: 3630, Codename: "ITEM_ETC_HP_POTION_01", StackCount: 20})

	if !registry.SetStackCount("1", added.Gid, 5) {
		t.Fatal("SetStackCount reported a missing entry")
	}
	got, ok := registry.Get("1", added.Gid)
	if !ok {
		t.Fatal("the entry vanished")
	}
	if got.StackCount != 5 {
		t.Fatalf("stack count = %d, want 5", got.StackCount)
	}
	if got.Gid != added.Gid {
		t.Fatalf("gid changed: %d -> %d", added.Gid, got.Gid)
	}

	if registry.SetStackCount("1", added.Gid+1, 5) {
		t.Fatal("SetStackCount succeeded for a gid that does not exist")
	}
	if registry.SetStackCount("2", added.Gid, 5) {
		t.Fatal("SetStackCount succeeded in the wrong division")
	}
}

func TestExpireItemsSweepsOnlyElapsedEntries(t *testing.T) {
	registry := NewRegistry()
	now := time.Unix(10_000, 0)

	stale := registry.Add("1", Item{RefObjID: 1, DroppedAt: now.Add(-FixtureLifetime)})
	staler := registry.Add("1", Item{RefObjID: 2, DroppedAt: now.Add(-FixtureLifetime - time.Minute)})
	fresh := registry.Add("1", Item{RefObjID: 3, DroppedAt: now.Add(-FixtureLifetime + time.Second)})
	// No timestamp: never expires, matching the fixture sweep's skip.
	untimed := registry.Add("1", Item{RefObjID: 4})
	otherDivision := registry.Add("2", Item{RefObjID: 5, DroppedAt: now.Add(-FixtureLifetime)})

	expired := registry.ExpireItems("1", now, FixtureLifetime)
	if len(expired) != 2 {
		t.Fatalf("expired %d entries, want 2", len(expired))
	}
	// Ordered by gid so the despawn burst is deterministic; stale was added
	// first and so carries the lower gid.
	if expired[0].Gid != stale.Gid || expired[1].Gid != staler.Gid {
		t.Fatalf("expired gids = %d, %d; want %d then %d", expired[0].Gid, expired[1].Gid, stale.Gid, staler.Gid)
	}

	if _, ok := registry.Get("1", fresh.Gid); !ok {
		t.Fatal("a fresh entry was swept")
	}
	if _, ok := registry.Get("1", untimed.Gid); !ok {
		t.Fatal("an entry without a timestamp was swept; it must never expire")
	}
	if _, ok := registry.Get("2", otherDivision.Gid); !ok {
		t.Fatal("the sweep crossed divisions")
	}

	// The boundary is inclusive: exactly-elapsed entries sweep (stale above
	// sat exactly at the lifetime).
	if len(registry.ExpireItems("1", now, FixtureLifetime)) != 0 {
		t.Fatal("a second sweep found something new")
	}
}

func TestDivisionIDs(t *testing.T) {
	registry := NewRegistry()
	if got := registry.DivisionIDs(); len(got) != 0 {
		t.Fatalf("an empty registry reported divisions %v", got)
	}

	registry.Add("beta", Item{RefObjID: 1})
	registry.Add("alpha", Item{RefObjID: 2})
	only := registry.Add("emptied", Item{RefObjID: 3})
	registry.Remove("emptied", only.Gid)

	got := registry.DivisionIDs()
	if len(got) != 2 || got[0] != "alpha" || got[1] != "beta" {
		t.Fatalf("divisions = %v, want [alpha beta] sorted with the emptied one skipped", got)
	}
}

func TestStackCountSurvivesAddAndRemove(t *testing.T) {
	registry := NewRegistry()
	added := registry.Add("1", Item{RefObjID: 3630, StackCount: 7, DroppedAt: time.Unix(5000, 0)})

	removed, ok := registry.Remove("1", added.Gid)
	if !ok {
		t.Fatal("the entry was not removable")
	}
	if removed.StackCount != 7 {
		t.Fatalf("removed stack count = %d, want 7", removed.StackCount)
	}
	if !removed.DroppedAt.Equal(time.Unix(5000, 0)) {
		t.Fatalf("removed DroppedAt = %v, want the stamp it was added with", removed.DroppedAt)
	}
}

/*
================
TestRegistryHasExpired

The read-only peek agrees with the sweep it gates: an entry at exactly
its lifetime counts, one second short does not, and a drop without a
timestamp never does. The peek must also leave every record in place.
================
*/
func TestRegistryHasExpired(t *testing.T) {
	registry := NewRegistry()
	now := time.Unix(10_000, 0)

	if registry.HasExpired("1", now, FixtureLifetime) {
		t.Fatal("an empty division reported an expired entry")
	}
	registry.Add("1", Item{RefObjID: 4})
	if registry.HasExpired("1", now, FixtureLifetime) {
		t.Fatal("an entry without a timestamp reported expired")
	}
	fresh := registry.Add("1", Item{RefObjID: 3, DroppedAt: now.Add(-FixtureLifetime + time.Second)})
	if registry.HasExpired("1", now, FixtureLifetime) {
		t.Fatal("an entry one second short of its lifetime reported expired")
	}
	registry.Add("1", Item{RefObjID: 1, DroppedAt: now.Add(-FixtureLifetime)})
	if !registry.HasExpired("1", now, FixtureLifetime) {
		t.Fatal("an entry exactly at its lifetime did not report expired")
	}
	// The peek is read-only: the fresh entry is still swept by the real pass.
	expired := registry.ExpireItems("1", now, FixtureLifetime)
	if len(expired) != 1 || expired[0].RefObjID != 1 {
		t.Fatalf("sweep after the peek expired %v, want only the elapsed entry", expired)
	}
	if _, ok := registry.Get("1", fresh.Gid); !ok {
		t.Fatal("the peek disturbed a fresh entry")
	}
	if registry.HasExpired("1", now, FixtureLifetime) {
		t.Fatal("the peek still reports expired after the sweep took the entry")
	}
}

/*
================
TestRegistryHasExpiredOwner

The read-only owner peek agrees with the release it gates, across
divisions: a reserved drop at exactly its owner lifetime counts, one
second short does not, and public or untimed drops never do. The peek
must leave the reservation in place for the real pass.
================
*/
func TestRegistryHasExpiredOwner(t *testing.T) {
	registry := NewRegistry()
	now := time.Unix(10_000, 0)

	if registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("an empty registry reported an expired owner")
	}
	registry.Add("1", Item{RefObjID: 4, OwnerJID: 7})
	if registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a reserved entry without a timestamp reported expired")
	}
	registry.Add("1", Item{RefObjID: 5, DroppedAt: now.Add(-OwnerLifetime)})
	if registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a public entry at its lifetime reported an expired owner")
	}
	registry.Add("2", Item{RefObjID: 3, OwnerJID: 7, DroppedAt: now.Add(-OwnerLifetime + time.Second)})
	if registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a reserved entry one second short of its lifetime reported expired")
	}
	reserved := registry.Add("2", Item{RefObjID: 1, OwnerJID: 9, DroppedAt: now.Add(-OwnerLifetime)})
	if !registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a reserved entry exactly at its lifetime did not report expired")
	}
	// The peek is read-only: the release pass still takes the row, and
	// clears only its reservation.
	released := registry.ReleaseExpiredOwners("2", now, OwnerLifetime)
	if len(released) != 1 || released[0].Gid != reserved.Gid {
		t.Fatalf("release after the peek freed %v, want only the elapsed reservation", released)
	}
	if got, ok := registry.Get("2", reserved.Gid); !ok || got.OwnerJID != 0 {
		t.Fatalf("released row = %+v (present %v), want it public and present", got, ok)
	}
	if registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("the peek still reports an expired owner after the release")
	}
}

/*
================
TestRegistryHasExpiredOwnerTracksTheEarliestStamp

The front of the owned lists follows the mutations that move it: a
later add leaves the peek quiet, an earlier add goes in front of it, and
removing the earliest owned drop uncovers the next one, so the answer
flips at that drop's own boundary - never early, never late. The idle
peek allocates nothing.
================
*/
func TestRegistryHasExpiredOwnerTracksTheEarliestStamp(t *testing.T) {
	registry := NewRegistry()
	now := time.Unix(20_000, 0)

	registry.Add("1", Item{RefObjID: 2, OwnerJID: 7, DroppedAt: now.Add(-10 * time.Second)})
	if registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a reserved entry ten seconds old reported expired")
	}
	earliest := registry.Add("2", Item{RefObjID: 1, OwnerJID: 9, DroppedAt: now.Add(-OwnerLifetime)})
	if !registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("an earlier owned add did not go to the front")
	}
	if _, ok := registry.Remove("2", earliest.Gid); !ok {
		t.Fatal("the earliest owned drop was not stored")
	}
	if registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("the peek kept the removed drop's stamp")
	}
	if !registry.HasExpiredOwner(now.Add(OwnerLifetime-10*time.Second), OwnerLifetime) {
		t.Fatal("the remaining reserved entry did not report at its own boundary")
	}
	if allocs := testing.AllocsPerRun(10, func() {
		registry.HasExpiredOwner(now, OwnerLifetime)
	}); allocs != 0 {
		t.Fatalf("idle owner peek allocated %v times per run, want 0", allocs)
	}
}

/*
================
TestRegistryHasExpiredOwnerReplacedOnlyOwnedDrop

With exactly one owned drop stored, every way that drop can leave -
pickup removal, fixture expiry, population retirement, a division
clear and a wholesale restore - must retire its stamp with it, and a
replacement owned drop answers at its own boundary, not the old one.
================
*/
func TestRegistryHasExpiredOwnerReplacedOnlyOwnedDrop(t *testing.T) {
	now := time.Unix(30_000, 0)

	registry := NewRegistry()
	only := registry.Add("1", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: now.Add(-OwnerLifetime)})
	if !registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("the only owned drop did not report expired")
	}
	if _, ok := registry.Remove("1", only.Gid); !ok {
		t.Fatal("the only owned drop was not stored")
	}
	if registry.HasExpiredOwner(now.Add(time.Hour), OwnerLifetime) {
		t.Fatal("the removed drop's stamp survived it")
	}
	registry.Add("1", Item{RefObjID: 1, OwnerJID: 8, DroppedAt: now})
	if registry.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a fresh replacement reported at the removed drop's boundary")
	}
	if !registry.HasExpiredOwner(now.Add(OwnerLifetime), OwnerLifetime) {
		t.Fatal("the replacement did not report at its own boundary")
	}

	aged := NewRegistry()
	aged.Add("1", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: now.Add(-FixtureLifetime)})
	if !aged.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("an aged owned drop did not report expired")
	}
	aged.ExpireItems("1", now, FixtureLifetime)
	if aged.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("an expired owned drop's stamp survived the sweep")
	}

	population := Population{World: 0x00020001, Generation: 1}
	instanced := NewRegistry()
	instanced.Add("1", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: now.Add(-OwnerLifetime), Population: population})
	if !instanced.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a population owned drop did not report expired")
	}
	instanced.RemovePopulation("1", population)
	if instanced.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a retired population's stamp survived it")
	}

	cleared := NewRegistry()
	cleared.Add("9", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: now.Add(-OwnerLifetime)})
	cleared.Clear("9")
	if cleared.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a cleared division's stamp survived it")
	}

	restored := NewRegistry()
	source := NewRegistry()
	source.Add("1", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: now.Add(-OwnerLifetime)})
	restored.Restore(source.Snapshot())
	if !restored.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("a restored owned drop did not report expired")
	}
	restored.Restore(NewRegistry().Snapshot())
	if restored.HasExpiredOwner(now, OwnerLifetime) {
		t.Fatal("an empty restore kept the old plane's stamp")
	}
}

/*
================
dueByWalk

What the owned lists replace: every drop that lies in the division, asked
whether its reservation is over.
================
*/
func dueByWalk(registry *Registry, division string, now time.Time) []uint32 {
	var due []uint32
	for _, item := range registry.All(division) {
		if item.OwnerJID != 0 && !item.DroppedAt.IsZero() && now.Sub(ownerReleaseBase(item, OwnerLifetime)) >= OwnerLifetime {
			due = append(due, item.Gid)
		}
	}
	return due
}

/*
================
TestRegistryOwnerReleaseMatchesAWalk

Seeded adds, removals, releases, clears and restores in two divisions under a
moving clock: the peek and the release answer what a walk over every stored
drop would. Ids are handed out from the start again now and then, so a new
drop gets the id of one that left before its reservation was over.
================
*/
func TestRegistryOwnerReleaseMatchesAWalk(t *testing.T) {
	const steps = 8000
	rng := rand.New(rand.NewSource(4587))
	registry := NewRegistry()
	now := time.Unix(50_000, 0)
	saved := registry.Snapshot()
	divisions := [2]string{"1", "2"}
	gids := map[string][]uint32{}
	expired, released, reused := 0, 0, 0
	for step := range steps {
		now = now.Add(time.Duration(rng.Intn(900)) * time.Millisecond)
		division := divisions[rng.Intn(len(divisions))]
		switch action := rng.Intn(100); {
		case action < 55:
			item := Item{RefObjID: 1, OwnerJID: uint32(rng.Intn(3)), DroppedAt: now.Add(-time.Duration(rng.Intn(20)) * time.Second)}
			if item.OwnerJID != 0 && rng.Intn(4) == 0 {
				item.OwnerUntil = now.Add(time.Duration(rng.Intn(60)) * time.Second)
			}
			gid := registry.Add(division, item).Gid
			if slices.ContainsFunc(registry.owned[division], func(drop ownedDrop) bool {
				return drop.gid == gid && !drop.base.Equal(ownerReleaseBase(item, OwnerLifetime))
			}) {
				reused++
			}
			gids[division] = append(gids[division], gid)
		case action < 88 && len(gids[division]) > 0:
			at := rng.Intn(len(gids[division]))
			registry.Remove(division, gids[division][at])
			gids[division] = slices.Delete(gids[division], at, at+1)
		case action < 95:
			want := dueByWalk(registry, division, now)
			var got []uint32
			for _, item := range registry.ReleaseExpiredOwners(division, now, OwnerLifetime) {
				got = append(got, item.Gid)
			}
			if !slices.Equal(got, want) {
				t.Fatalf("step %d: released %v, a walk says %v", step, got, want)
			}
			released += len(got)
		case action == 96:
			registry.counter = 0
		case action == 97:
			saved = registry.Snapshot()
		case action == 98:
			registry.Restore(saved)
		case action == 99:
			registry.Clear(division)
		}
		want := len(dueByWalk(registry, divisions[0], now))+len(dueByWalk(registry, divisions[1], now)) != 0
		if got := registry.HasExpiredOwner(now, OwnerLifetime); got != want {
			t.Fatalf("step %d: peek says %v, a walk says %v", step, got, want)
		}
		if want {
			expired++
		}
	}
	if expired == 0 || released == 0 || reused == 0 {
		t.Fatalf("expired peeks %d, released drops %d, ids used again %d: the run must see all three", expired, released, reused)
	}
}

/*
================
BenchmarkOwnerRelease

One tick of a busy division: 5,000 drops lie on the ground, and three new
ones arrive while three older ones turn public.
================
*/
func BenchmarkOwnerRelease(b *testing.B) {
	const lying, perTick = 5000, 3
	registry := NewRegistry()
	now := time.Unix(50_000, 0)
	for range lying {
		registry.Add("1", Item{RefObjID: 1, DroppedAt: now})
	}
	b.ReportAllocs()
	for b.Loop() {
		now = now.Add(100 * time.Millisecond)
		for range perTick {
			registry.Add("1", Item{RefObjID: 1, OwnerJID: 7, DroppedAt: now})
		}
		if !registry.HasExpiredOwner(now, OwnerLifetime) {
			continue
		}
		for _, item := range registry.ReleaseExpiredOwners("1", now, OwnerLifetime) {
			registry.Remove("1", item.Gid)
		}
	}
}
