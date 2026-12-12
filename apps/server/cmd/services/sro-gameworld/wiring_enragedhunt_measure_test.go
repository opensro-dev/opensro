/*
===========================================================================

wiring_enragedhunt_measure_test.go - the Enraged spawn search, measured

Port-only, custom (SRO_SERVER_MISSIONS). Phase 3.1 asks for the search's
cost on the real geometry before its defaults are final: the time of a
successful search, how long the population lock is held, what a lock
reader waits while searches run at once, and the allocations of one
search.

It loads the whole outdoor navigation, so it runs only on request:

	SRO_ENRAGED_SEARCH_MEASURE=1 go test ./cmd/services/sro-gameworld/ -run EnragedSearchMeasure -v

It asserts nothing about time (a shared machine is noisy); it prints.

===========================================================================
*/
package main

import (
	"os"
	"runtime"
	"slices"
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/townarea"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// measureEnv turns the measurement on.
	measureEnv = "SRO_ENRAGED_SEARCH_MEASURE"
	// measureDivision is the division the searches run in.
	measureDivision = "division-measure"
	// measureSearches is how many searches each case runs (the brief's
	// 100 attempts).
	measureSearches = 100
	// measureAttempts and measureLeash are the shipped defaults: 100
	// attempts, 200 m (10 units a metre).
	measureAttempts = 100
	measureLeash    = 2000
	// measureWorkers is how many searches run at once in the concurrent
	// case (the 2 + 2 uniques of two waves of two divisions, doubled).
	measureWorkers = 8
)

/*
================
TestEnragedSearchMeasure
================
*/
func TestEnragedSearchMeasure(t *testing.T) {
	if os.Getenv(measureEnv) != "1" {
		t.Skip("set " + measureEnv + "=1 to measure the Enraged spawn search")
	}
	textdata, authority := gamedatatest.TextdataDir(t), gamedatatest.WorldAuthorityDir(t)
	state := simulation.NewMonsterState(monster.LoadTemplate(textdata))
	water := movement.NewAuthorityValidator(authority)
	started := time.Now()
	regions, err := water.PreloadOutdoorNavigation()
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("navigation: %d outdoor regions preloaded in %s", regions, time.Since(started))
	state.SetSpawnGroundResolver(water.WalkableSpawnHeightAt)
	state.SetSpawnRegionAvailability(water.SpawnRegionAvailable)
	state.StartDivision(measureDivision)
	towns, err := townarea.Load(textdata)
	if err != nil {
		t.Fatal(err)
	}
	world := &enragedWorld{monsters: state, towns: towns}
	request := simulation.EnragedSearch{Division: measureDivision,
		LeashUnits: measureLeash, Attempts: measureAttempts, Forbidden: world.forbidden}
	// The anchors are computed once, at the first search: report it apart.
	started = time.Now()
	state.SearchEnraged(request)
	t.Logf("first search (open-world anchors computed once): %s", time.Since(started))

	measureSuccess(t, state, request)
	measureConcurrent(t, state, request)
	allocs := testing.AllocsPerRun(measureSearches, func() { state.SearchEnraged(request) })
	t.Logf("allocations: %.1f per successful search", allocs)
	t.Logf("environment: %s/%s, %d CPUs, GOMAXPROCS %d, %s", runtime.GOOS, runtime.GOARCH, runtime.NumCPU(),
		runtime.GOMAXPROCS(0), runtime.Version())
}

/*
================
measureSuccess

measureSearches searches with the shipped defaults; the whole search
holds the population lock, so its time is the lock's hold.
================
*/
func measureSuccess(t *testing.T, state *simulation.MonsterState, request simulation.EnragedSearch) {
	t.Helper()
	took := make([]time.Duration, 0, measureSearches)
	found := 0
	for range measureSearches {
		started := time.Now()
		if _, ok := state.SearchEnraged(request); ok {
			found++
		}
		took = append(took, time.Since(started))
	}
	t.Logf("typical search: %d/%d found; mean %s; %s", found, measureSearches, mean(took), spread(took))
}

/*
================
measureConcurrent

measureWorkers searchers at once while a reader takes the same lock the
tick does (EnragedReturning): what a tick waits behind the searches.
================
*/
func measureConcurrent(t *testing.T, state *simulation.MonsterState, request simulation.EnragedSearch) {
	t.Helper()
	var group sync.WaitGroup
	done := make(chan struct{})
	waits := make([]time.Duration, 0, measureSearches*measureWorkers)
	started := time.Now()
	for range measureWorkers {
		group.Add(1)
		go func() {
			defer group.Done()
			for range measureSearches {
				state.SearchEnraged(request)
			}
		}()
	}
	go func() {
		group.Wait()
		close(done)
	}()
	for {
		select {
		case <-done:
			t.Logf("%d concurrent searchers x %d searches: %s; lock reader waits: %s", measureWorkers, measureSearches,
				time.Since(started), spread(waits))
			return
		default:
		}
		asked := time.Now()
		state.EnragedReturning(measureDivision, 0)
		waits = append(waits, time.Since(asked))
	}
}

/*
================
mean

The clock steps by about a millisecond on Windows: the mean over the
whole run is the figure below that step.
================
*/
func mean(took []time.Duration) time.Duration {
	if len(took) == 0 {
		return 0
	}
	var total time.Duration
	for _, d := range took {
		total += d
	}
	return total / time.Duration(len(took))
}

/*
================
spread

Median, 95th percentile and maximum.
================
*/
func spread(took []time.Duration) string {
	if len(took) == 0 {
		return "no sample"
	}
	sorted := slices.Clone(took)
	slices.Sort(sorted)
	return "median " + sorted[len(sorted)/2].String() + ", p95 " + sorted[len(sorted)*95/100].String() +
		", max " + sorted[len(sorted)-1].String()
}
