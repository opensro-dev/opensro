/*
===========================================================================

boundary_test.go - hunt decisions across missed steps and cancellation

===========================================================================
*/
package enragedhunt

import (
	"strconv"
	"testing"
)

/*
================
TestHuntEarlyRemovalDoesNotRespawn

The spawn succeeded and was then removed before the engine observed it.
It must not reappear as if the point had been refused.
================
*/
func TestHuntEarlyRemovalDoesNotRespawn(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.tick(divisionA, t0+tickMs)
	h.world.Remove(divisionA, Key(instance, 0))
	h.run(divisionA, t0+2*tickMs, t0+msPerMinute)
	after := h.uniques(divisionA, instance)
	if after[0].Status != stateFailed || h.world.searchesOf(buildSTR) != 1 || after[1].Status != stateActive {
		t.Fatalf("after removal = %v, STR searches = %d", statuses(after), h.world.searchesOf(buildSTR))
	}
}

/*
================
TestHuntNoRetriesStillSearchesOnce

A zero retry window is a single attempt on the first step of a wave.
================
*/
func TestHuntNoRetriesStillSearchesOnce(t *testing.T) {
	params := huntParams()
	params.Spawn.RetryWindowMinutes = 0
	h := newHarnessOf(t, 1, params)
	h.world.block(buildSTR, true)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+msPerMinute)
	after := h.uniques(divisionA, instance)
	if after[0].Status != stateFailed || h.world.searchesOf(buildSTR) != 1 || after[1].Status != stateActive {
		t.Fatalf("single attempt = %v, STR searches = %d", statuses(after), h.world.searchesOf(buildSTR))
	}
}

/*
================
TestHuntLastRetryAtDeadline

The retry deadline is inclusive. A successful placement may settle later.
================
*/
func TestHuntLastRetryAtDeadline(t *testing.T) {
	h := newHarness(t, 1)
	h.world.block(buildSTR, true)
	instance := h.startHunt(divisionA, t0)
	h.tick(divisionA, t0+tickMs)
	deadline := h.uniques(divisionA, instance)[0].SearchUntilMs
	h.world.block(buildSTR, false)
	h.tick(divisionA, deadline)
	h.tick(divisionA, deadline+engineStepMs)
	if u := h.uniques(divisionA, instance)[0]; u.Status != stateActive || u.SpawnedAtMs != deadline {
		t.Fatalf("last retry = %+v", u)
	}
}

/*
================
TestHuntMissedRetryDeadline

The STR search fails once. By the time the engine can try again the
ground is available, but this wave's search window has closed.
================
*/
func TestHuntMissedRetryDeadline(t *testing.T) {
	h := newHarness(t, 1)
	h.world.block(buildSTR, true)
	instance := h.startHunt(divisionA, t0)
	h.tick(divisionA, t0+tickMs)
	first := h.uniques(divisionA, instance)[0]
	if first.Status != stateSearching {
		t.Fatalf("first search = %s", first.Status)
	}
	h.world.block(buildSTR, false)
	h.tick(divisionA, first.SearchUntilMs+engineStepMs)
	after := h.uniques(divisionA, instance)
	if after[0].Status != stateFailed || h.world.searchesOf(buildSTR) != 1 || after[1].Status != stateActive {
		t.Fatalf("after missed retry = %v, STR searches = %d", statuses(after), h.world.searchesOf(buildSTR))
	}
}

/*
================
TestHuntKillBeforeCancellation

A player has already won the kill when the cancel command arrives.
The next step must preserve the kill even before spawn settlement.
================
*/
func TestHuntKillBeforeCancellation(t *testing.T) {
	h := newHarness(t, 1)
	instance := h.startHunt(divisionA, t0)
	h.tick(divisionA, t0+tickMs)
	// Commands still run between engine steps. Don't let a normal step
	// settle the kill before the command is picked up.
	at := t0 + tickMs + engineStepMs/2
	h.world.kill(divisionA, Key(instance, 0), at)
	h.gm(divisionA, "cancel "+strconv.FormatInt(instance, 10), at)
	after := h.uniques(divisionA, instance)
	if after[0].Status != stateKilled || after[0].EndedAtMs != at || after[0].SpawnedAtMs == 0 {
		t.Fatalf("kill before cancel = %+v", after[0])
	}
	if after[1].Status != stateCancelled || len(h.world.fates) != 0 || len(h.world.removed) != 1 {
		t.Fatalf("after cancellation = %v, fates = %v, removed = %v", statuses(after), h.world.fates, h.world.removed)
	}
}
