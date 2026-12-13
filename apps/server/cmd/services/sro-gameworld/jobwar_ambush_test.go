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
	war.run = &jobwar.Run{Phase: jobwar.PhaseRoad}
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
