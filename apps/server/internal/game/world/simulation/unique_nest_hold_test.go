/*
===========================================================================

unique_nest_hold_test.go - a released unique keeps its nest (SRO_UNIQUE_HOLDS_NEST)

Pins both settings: off, a released nest respawns beside the unique it
released (the native path, two copies alive); on, a released unique
holds its nest until it dies, and an ordinary monster is untouched.

===========================================================================
*/
package simulation

import (
	"testing"
)

const (
	holdReleaseMs = 1_000  // the unique is released one second after it spawns
	holdPastDueMs = 20_000 // past the nest's authored 10 s respawn delay
	holdKillMs    = 21_000 // the held unique dies
	holdRefillMs  = 40_000 // past the delay the death restarted
)

/*
================
holdWorld

A one-nest world whose reference is a unique when unique is set.
================
*/
func holdWorld(t *testing.T, env string, unique bool) *lifecycleWorld {
	t.Helper()
	t.Setenv(EnvUniqueHoldsNest, env)
	ref := lifecycleRef(1)
	if unique {
		ref.MonsterType = 3
	}
	return newLifecycleWorld(t, ref, lifecycleNest(100))
}

/*
================
release

Releases gid's nest the way the stuck and indoor-line paths do.
================
*/
func release(w *lifecycleWorld, gid uint32, offsetMs int64) {
	w.t.Helper()
	w.s.mu.Lock()
	defer w.s.mu.Unlock()
	state := w.s.divs["division"]
	if !w.s.detachNestLocked(state, gid, lifecycleBase.UnixMilli()+offsetMs) {
		w.t.Fatalf("gid %d was not attached to a nest", gid)
	}
	actor, ok := state.instances.lookup(gid)
	if !ok || !actor.NestDetached || actor.NaturalUnique != actor.IsUnique() {
		w.t.Fatal("release lost the authored spawn origin")
	}
}

/*
================
TestReleasedUniqueRespawnsBesideItWhenOff

Native: the release runs the nest's death path, so the nest spawns a
second copy while the released one still stands.
================
*/
func TestReleasedUniqueRespawnsBesideItWhenOff(t *testing.T) {
	w := holdWorld(t, "off", true)
	first := w.expectLive(0, 1)[0]
	release(w, first.Gid, holdReleaseMs)
	w.expectLive(holdPastDueMs, 2)
}

/*
================
TestReleasedUniqueHoldsItsNestWhenOn

On: the nest stays full while the released unique lives, and its death
restarts the nest's timer exactly as an attached copy's would.
================
*/
func TestReleasedUniqueHoldsItsNestWhenOn(t *testing.T) {
	w := holdWorld(t, "on", true)
	first := w.expectLive(0, 1)[0]
	release(w, first.Gid, holdReleaseMs)
	w.expectLive(holdPastDueMs, 1)
	if w.nest(0).heldBy != first.Gid {
		t.Fatalf("heldBy = %d, want %d", w.nest(0).heldBy, first.Gid)
	}
	w.kill(holdKillMs, first.Gid)
	if w.nest(0).heldBy != noHolder || w.nest(0).live != 0 {
		t.Fatalf("after the death heldBy = %d live = %d, want free and empty", w.nest(0).heldBy, w.nest(0).live)
	}
	next := w.expectLive(holdRefillMs, 1)[0]
	if next.Gid == first.Gid {
		t.Fatal("the nest did not spawn a new copy after the death")
	}
}

/*
================
TestReleasedOrdinaryMonsterIgnoresTheHold

On: an ordinary monster's release keeps the native path.
================
*/
func TestReleasedOrdinaryMonsterIgnoresTheHold(t *testing.T) {
	w := holdWorld(t, "on", false)
	first := w.expectLive(0, 1)[0]
	release(w, first.Gid, holdReleaseMs)
	w.expectLive(holdPastDueMs, 2)
}

/*
================
TestRemovedHeldUniqueDropsTheHold

On: a held unique removed without a death (removeInstanceLocked) drops
its hold and, like an attached copy's removal, runs no death bookkeeping.
================
*/
func TestRemovedHeldUniqueDropsTheHold(t *testing.T) {
	w := holdWorld(t, "on", true)
	first := w.expectLive(0, 1)[0]
	release(w, first.Gid, holdReleaseMs)
	w.s.mu.Lock()
	state := w.s.divs["division"]
	w.s.removeInstanceLocked(state, first.Gid, state.instances.get(first.Gid))
	w.s.mu.Unlock()
	if w.nest(0).heldBy != noHolder || w.nest(0).live != 1 {
		t.Fatalf("after the removal heldBy = %d live = %d, want free and still counted", w.nest(0).heldBy, w.nest(0).live)
	}
}
