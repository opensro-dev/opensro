/*
===========================================================================

population_bootfill_test.go - the boot fill on a driven clock

RunBootFill must be the passes the ticker would have run, only without
the waiting: the same world as stepping the clock by hand, covering
exactly the span that ends where the ticker starts, never touching a
population that already has a clock, and settling the shipped world.

===========================================================================
*/
package simulation

import (
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

const (
	// The span and cadence the GameWorld uses (cmd/services/sro-gameworld).
	bootFillTestSpan = 60 * time.Second
	bootFillTestStep = DefaultTickInterval
	// The moment the ticker would start, as wall-clock milliseconds.
	bootFillTestEndMs = int64(1_800_000_000_000)
	// How often a population samples its players (advancePopulationLease).
	// A sample is the one thing a pass hands its time to outside the
	// package, so the samples show which times the fill ran at.
	bootFillTestDensityMs = int64(30000)
	// A random source that repeats, so two worlds place the same monsters.
	bootFillTestRandomSeed = uint64(0x9E3779B97F4A7C15)
	bootFillTestRandomMul  = uint64(6364136223846793005)
	bootFillTestRandomAdd  = uint64(1442695040888963407)
	bootFillTestRandomBits = 53
	bootFillTestWordBits   = 64
)

/*
================
bootFillTestRandom

A fixed sequence in [0, 1).
================
*/
func bootFillTestRandom() func() float64 {
	state := bootFillTestRandomSeed
	return func() float64 {
		state = state*bootFillTestRandomMul + bootFillTestRandomAdd
		return float64(state>>(bootFillTestWordBits-bootFillTestRandomBits)) / float64(uint64(1)<<bootFillTestRandomBits)
	}
}

/*
================
bootFillTestWorld

The settle tests' world (settledTestState) with a repeating random
source, and the times its population sampled its players at. The world
is created on that fixture's clock, long before any span here, so its
sampler is due on the first pass it gets.
================
*/
func bootFillTestWorld(t *testing.T) (*MonsterState, *[]int64) {
	t.Helper()
	s, _ := settledTestState(t)
	s.SetRandomSource(bootFillTestRandom())
	sampled := &[]int64{}
	s.SetPopulationPlayers(func(_ string, nowMs int64) []PopulationPlayer {
		*sampled = append(*sampled, nowMs)
		return nil
	})
	return s, sampled
}

/*
================
countClockReads

Replaces the world's own clock with one that counts its readers. A pass
must take its time from its argument alone: one that also read the
world's clock would mix the ticker's present into the driven past.
================
*/
func countClockReads(s *MonsterState) *int {
	reads := new(int)
	s.SetTimeSource(func() time.Time {
		*reads++
		return time.UnixMilli(bootFillTestEndMs)
	})
	return reads
}

/*
================
bootFillTestResidents

Every monster of the test region, as gid, species and place.
================
*/
func bootFillTestResidents(s *MonsterState) []monster.Instance {
	residents := s.InstancesInRegions("a", []uint16{settledTestRegionID})
	slices.SortFunc(residents, func(a, b monster.Instance) int { return int(a.Gid) - int(b.Gid) })
	return residents
}

/*
================
sameResidents
================
*/
func sameResidents(a, b []monster.Instance) bool {
	return slices.EqualFunc(a, b, func(x, y monster.Instance) bool {
		return x.Gid == y.Gid && x.Ref.RefObjID == y.Ref.RefObjID && x.Spawn == y.Spawn && x.SpawnHeading == y.SpawnHeading
	})
}

/*
================
TestBootFillIsThePassesTheTickerWouldHaveRun

One world is filled by RunBootFill, its twin by stepping the same clock
by hand, one pass per tick interval. Both are settled, full, and hold
the same monsters in the same places.
================
*/
func TestBootFillIsThePassesTheTickerWouldHaveRun(t *testing.T) {
	t.Parallel()
	filled, _ := bootFillTestWorld(t)
	stepped, _ := bootFillTestWorld(t)
	stepMs := bootFillTestStep.Milliseconds()
	want := 0
	for nowMs := bootFillTestEndMs - bootFillTestSpan.Milliseconds(); nowMs <= bootFillTestEndMs; nowMs += stepMs {
		stepped.AdvancePopulation(nowMs)
		want++
	}
	clockReads := countClockReads(filled)
	if got := filled.RunBootFill(bootFillTestEndMs, bootFillTestSpan, bootFillTestStep); got != want {
		t.Fatalf("the boot fill ran %d passes; stepping the span by hand takes %d", got, want)
	}
	if *clockReads != 0 {
		t.Fatalf("the boot fill read the world's own clock %d times; a pass takes its time from its argument", *clockReads)
	}
	if !filled.PopulationSettled("a") || !stepped.PopulationSettled("a") {
		t.Fatalf("settled: boot fill %v, stepped by hand %v", filled.PopulationSettled("a"), stepped.PopulationSettled("a"))
	}
	got, twin := bootFillTestResidents(filled), bootFillTestResidents(stepped)
	if len(got) != settledTestNests*settledTestPerNest {
		t.Fatalf("the boot fill left %d monsters; the nests hold %d", len(got), settledTestNests*settledTestPerNest)
	}
	if !sameResidents(got, twin) {
		t.Fatalf("the boot fill placed %d monsters that differ from the %d the stepped clock placed", len(got), len(twin))
	}
}

/*
================
TestBootFillCoversTheSpanThatEndsWhereTheTickerStarts

The fixture's population samples its players on its first pass and
every bootFillTestDensityMs after; over a span of two such intervals the
samples fall on the span's first moment, its middle and its last. So
the first pass is the span's start, the last is the end itself, and no
pass runs at a time the first tick will not have reached.
================
*/
func TestBootFillCoversTheSpanThatEndsWhereTheTickerStarts(t *testing.T) {
	t.Parallel()
	s, sampled := bootFillTestWorld(t)
	span := 2 * time.Duration(bootFillTestDensityMs) * time.Millisecond
	s.RunBootFill(bootFillTestEndMs, span, bootFillTestStep)
	want := []int64{bootFillTestEndMs - 2*bootFillTestDensityMs, bootFillTestEndMs - bootFillTestDensityMs, bootFillTestEndMs}
	if !slices.Equal(*sampled, want) {
		t.Fatalf("the fill sampled its players at %v, want %v (the span's start, middle and end)", *sampled, want)
	}
	// The ticker's first pass follows one step later and finds a settled
	// world with nothing to catch up on.
	before := len(bootFillTestResidents(s))
	s.AdvancePopulation(bootFillTestEndMs + bootFillTestStep.Milliseconds())
	if after := len(bootFillTestResidents(s)); after != before || !s.PopulationSettled("a") {
		t.Fatalf("the first pass after the fill placed %d monsters (settled %v)", after-before, s.PopulationSettled("a"))
	}
}

/*
================
TestBootFillLeavesARunningPopulationAlone

A population that has had a pass has a clock; passes from before it
would run that clock backwards. Nor does a fill with no step, or a
negative span, run anything.
================
*/
func TestBootFillLeavesARunningPopulationAlone(t *testing.T) {
	t.Parallel()
	s, sampled := bootFillTestWorld(t)
	if got := s.RunBootFill(bootFillTestEndMs, bootFillTestSpan, 0); got != 0 {
		t.Fatalf("a fill with no step ran %d passes", got)
	}
	if got := s.RunBootFill(bootFillTestEndMs, -bootFillTestSpan, bootFillTestStep); got != 0 {
		t.Fatalf("a fill over a negative span ran %d passes", got)
	}
	s.AdvancePopulation(bootFillTestEndMs)
	if got := s.RunBootFill(bootFillTestEndMs, bootFillTestSpan, bootFillTestStep); got != 0 {
		t.Fatalf("a fill ran %d passes over a population that already had one", got)
	}
	if want := []int64{bootFillTestEndMs}; !slices.Equal(*sampled, want) {
		t.Fatalf("the population was run at %v, want only its own pass %v", *sampled, want)
	}
}

/*
================
TestRealWorldBootFillSettlesOnTheDrivenClock

The shipped world (every nest and hive of the 1.150 server data) is
settled when RunBootFill returns, without one read of the world's own
clock, and the log says what it cost: the time the GameWorld spends on
it before its ticker starts. The world is created on the wall clock and
filled up to it, as the GameWorld does.
================
*/
func TestRealWorldBootFillSettlesOnTheDrivenClock(t *testing.T) {
	tier.Long(t, "the real world's boot fill settles on the driven clock")
	template := monster.LoadTemplate(gamedatatest.TextdataDir(t))
	if len(template.Nests) < 1000 {
		t.Fatalf("loaded %d nests; not the shipped world", len(template.Nests))
	}
	s := NewMonsterState(template)
	s.StartDivision("world")
	clockReads := countClockReads(s)
	started := time.Now()
	passes := s.RunBootFill(started.UnixMilli(), bootFillTestSpan, bootFillTestStep)
	spent := time.Since(started)
	if *clockReads != 0 {
		t.Fatalf("the boot fill read the world's own clock %d times; a pass takes its time from its argument", *clockReads)
	}
	resident := s.Observatory("world", nil).Resident
	t.Logf("%d nests: %d passes in %s, %d resident", len(template.Nests), passes, spent, resident)
	if !s.PopulationSettled("world") {
		t.Fatalf("the shipped world is not settled after %s of world time (%d resident)", bootFillTestSpan, resident)
	}
	if resident < len(template.Nests)/2 {
		t.Fatalf("%d resident for %d nests; the fill placed too little", resident, len(template.Nests))
	}
}

// The driven leg runs only for a fresh world and cannot see live combatants.
func TestBootFillWarmsMovementBeforeAdmission(t *testing.T) {
	s, _ := bootFillTestWorld(t)
	s.EnableRegionDormancy()
	ops := &MonsterMoverOps{Monsters: s, ServerCombatants: func() []SessionSnapshot {
		t.Fatal("boot queried live actors")
		return nil
	}}
	ticker := &Ticker{Monsters: ops, Push: &fakePusher{}}
	if got := s.FillBeforeAdmission(bootFillTestEndMs, bootFillTestSpan, bootFillTestStep, ticker); got != int(bootFillTestSpan/bootFillTestStep)+1 {
		t.Fatal(got)
	}
	if ops.ServerCombatants == nil || ops.lastLeg != nil {
		t.Fatal("boot mutated live mover worker")
	}
	if got := s.FillBeforeAdmission(bootFillTestEndMs, bootFillTestSpan, bootFillTestStep, ticker); got != 0 {
		t.Fatal(got)
	}
}
