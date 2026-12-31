// Job War escort timing and eligibility tests.
package main

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

func TestJobWarAmbushCadence(t *testing.T) {
	clock := &jobWarTestClock{at: time.Now()}
	war, _, world := jobWarTestController(t, jobWarTestFiles(t, jobWarTestConfig), t.TempDir(), clock)
	war.run = &jobwar.Run{Phase: jobwar.PhaseRoad, GID: 456}
	at := simulation.Spawn{}
	h := jobwar.Sample{Alive: true, OpenWorld: true, Role: jobwar.RoleHunter, Dist: 600}
	all := []jobwar.Sample{h, h, h, h, h}
	war.escortAmbush(at, all, 0, false)
	due := war.nextAmbushMs
	if due < 60000 || due > 120000 {
		t.Fatal(due)
	}
	dead, far, other, thief := h, h, h, h
	dead.Alive = false
	far.Dist++
	other.OpenWorld = false
	thief.Role = jobwar.RoleThief
	war.escortAmbush(at, all, due-1, false)
	war.escortAmbush(at, []jobwar.Sample{dead, far, other, thief}, due, false)
	if len(world.ambushes) != 1 || world.ambushes[0] != 1 {
		t.Fatal("no base wave without a suited hunter")
	}
	if got := war.escortAmbush(at, []jobwar.Sample{h}, due+4000, false); len(got) != 0 {
		t.Fatal("attacked through escort")
	}
	if got := war.escortAmbush(at, []jobwar.Sample{dead, far, other, thief}, due+6000, false); len(got) != 1 || got[0].SourceGID != war.run.GID {
		t.Fatal("ignored undefended caravan")
	}
	war.escortAmbush(at, []jobwar.Sample{h}, due, false)
	war.escortAmbush(at, all, due, false)
	war.escortAmbush(at, all, war.nextAmbushMs, false)
	war.escortAmbush(at, all, war.nextAmbushMs, true)
	war.run.Phase = jobwar.PhaseFerry
	war.escortAmbush(at, all, due*10, false)
	if len(world.ambushes) != 2 || world.ambushes[0] != 1 || world.ambushes[1] != jobWarMaxTier || war.nextAmbushMs != 0 {
		t.Fatal(world.ambushes)
	}
}

/*
================
TestJobWarUnescortedRoadRetriesBlockedPack
================
*/
func TestJobWarUnescortedRoadRetriesBlockedPack(t *testing.T) {
	clock := &jobWarTestClock{at: time.Now()}
	war, _, world := jobWarTestController(t, jobWarTestFiles(t, jobWarTestConfig), t.TempDir(), clock)
	war.run = &jobwar.Run{Phase: jobwar.PhaseRoad}
	sample := func(now int64) { war.escortAmbush(simulation.Spawn{}, nil, now, false) }
	sample(1)
	world.ambushBlocked = true
	due := war.nextAmbushMs
	sample(due)
	world.ambushBlocked = false
	sample(due + jobWarPlacementRetryMs - 1)
	if len(world.ambushes) != 1 {
		t.Fatal("retried a blocked wave too early")
	}
	now := due + jobWarPlacementRetryMs
	for range 4 {
		sample(now)
		if delay := war.nextAmbushMs - now; delay < 60000 || delay > 120000 {
			t.Fatalf("interval %d", delay)
		}
		now = war.nextAmbushMs
	}
	if len(world.ambushes) != 5 {
		t.Fatal(world.ambushes)
	}
}
