/*
===========================================================================

wiring_caravanai_bench_test.go - GameWorld caravan-ai tick benchmark (#4876)

Exercises gameplayPlane.caravanAgentsTick across all shipped actors on the
real outdoor navigation authority with 0 players online, asserting per-tick
allocations and wall time stay well inside the 100ms server tick budget.

===========================================================================
*/
package main

import (
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/transport"
)

const (
	caravanWiringWarmupTicks  = 25
	caravanWiringMeasureTicks = 200

	// Pinned budgets on the full caravanAgentsTick hook with 0 players
	// online (measured ~434 KB / 2,573 allocs / 1.21 ms + ~16% headroom; before
	// #4876: ~5.29 MB/tick and 18.18 ms/tick mean with >100ms spikes).
	caravanWiringBudgetBytes  = 520_000
	caravanWiringBudgetAllocs = 3_000
	caravanWiringBudgetWall   = 25 * time.Millisecond
)

type emptyCaravanSessionSource struct{}

func (emptyCaravanSessionSource) SnapshotSessions() []simulation.SessionSnapshot { return nil }
func (emptyCaravanSessionSource) SnapshotSessionViews() []simulation.SessionView { return nil }

/*
================
newCaravanBenchPlane
================
*/
func newCaravanBenchPlane(tb testing.TB) (*gameplayPlane, *simulation.Ticker) {
	tb.Helper()
	paths := gamedatatest.Paths(tb)
	skills := enterworld.NewTextdataSkills(paths.TextdataDir)
	authority, err := store.Open(tb.TempDir(), store.Options{DefaultSkills: enterworld.DefaultSkillSeeder(skills)})
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(authority.Close)
	roster, err := enterworld.LoadRoster(filepath.Join(paths.CharacterAuthorityDir, "catalog.json"))
	if err != nil {
		tb.Fatal(err)
	}
	deps := &enterworld.Deps{
		Roster:                  roster,
		Characters:              authority.Characters(),
		Items:                   enterworld.NewTextdataItems(paths.TextdataDir),
		Levels:                  enterworld.NewTextdataLevels(paths.TextdataDir),
		Skills:                  skills,
		MagicOptions:            enterworld.NewTextdataMagicOptions(paths.TextdataDir),
		EquipItemsEnabled:       true,
		MutateCharacter:         authority.MutateCharacter,
		MutateCharacterDeferred: authority.MutateCharacterDeferred,
		UpdateCharacter:         authority.UpdateCharacter,
		MutateCharacters:        authority.MutateCharacters,
		UpdateCharacters:        authority.UpdateCharacters,
		CharacterWriteEpoch:     authority.CharacterWriteEpoch,
		ReadCharacter:           func(_ string, read func()) { authority.ReadState(read) },
	}
	items := action.NewRuntime(deps, nil)
	items.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	items.Monsters.StartDivision("caravan-bench")
	items.NpcRoster = simulation.LoadNpcWorldRoster(paths.TextdataDir)
	if err := items.ConfigurePortals(paths.TextdataDir); err != nil {
		tb.Fatal(err)
	}
	game := &gameplayPlane{
		divisionID: "caravan-bench",
		deps:       deps,
		items:      items,
		hub:        &transport.Hub{},
	}
	game.water = movement.NewAuthorityValidator(paths.WorldAuthorityDir)
	game.movement = movement.NewRuntime(deps, items.Worlds)
	game.movement.Nav = game.water

	cfg := caravanai.Config{Enabled: true}
	if err := game.configureCaravanHighway(&cfg); err != nil {
		tb.Fatal(err)
	}
	game.caravanAgents = caravanai.NewRuntime(cfg, authority, authority, caravanai.WorldHooks{
		Move:        game.caravanMove,
		Player:      game.caravanPlayer,
		Heal:        game.items.HealServerActor,
		Casting:     game.items.ServerActorCasting,
		Ferry:       game.caravanFerry,
		FollowFerry: game.caravanFollowFerry,
		UseItem:     game.caravanUseItem,
		PickUp:      game.caravanPickUp,
	})
	tb.Cleanup(func() { _ = game.caravanAgents.Close() })
	if err := game.initCaravanActors(); err != nil {
		tb.Fatal(err)
	}
	return game, &simulation.Ticker{Source: emptyCaravanSessionSource{}}
}

/*
================
BenchmarkCaravanAgentsTick
================
*/
func BenchmarkCaravanAgentsTick(b *testing.B) {
	game, ticker := newCaravanBenchPlane(b)
	nowMs := int64(10_000)
	for range caravanWiringWarmupTicks {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
	restore := enterworld.SuspendRefusalAudit(b)
	defer restore()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
}

/*
================
TestCaravanAgentsTickBudget
================
*/
func TestCaravanAgentsTickBudget(t *testing.T) {
	if raceDetectorOn {
		t.Skip("the race detector's instrumentation allocates on its own; the budget pins the plain build")
	}
	game, ticker := newCaravanBenchPlane(t)
	nowMs := int64(10_000)
	for range caravanWiringWarmupTicks {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
	restore := enterworld.SuspendRefusalAudit(t)
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	started := time.Now()
	for range caravanWiringMeasureTicks {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
	elapsed := time.Since(started)
	runtime.ReadMemStats(&after)
	restore()

	bytesPerTick := float64(after.TotalAlloc-before.TotalAlloc) / caravanWiringMeasureTicks
	allocsPerTick := float64(after.Mallocs-before.Mallocs) / caravanWiringMeasureTicks
	meanWall := elapsed / caravanWiringMeasureTicks
	t.Logf("caravanAgentsTick (%d shipped actors, 0 players): %.0f bytes/tick, %.1f allocs/tick, %s/tick mean over %d ticks",
		len(game.caravanActors), bytesPerTick, allocsPerTick, meanWall, caravanWiringMeasureTicks)

	if bytesPerTick > caravanWiringBudgetBytes {
		t.Fatalf("caravanAgentsTick allocated %.0f bytes/tick, budget %d", bytesPerTick, caravanWiringBudgetBytes)
	}
	if allocsPerTick > caravanWiringBudgetAllocs {
		t.Fatalf("caravanAgentsTick made %.1f allocs/tick, budget %d", allocsPerTick, caravanWiringBudgetAllocs)
	}
	if meanWall > caravanWiringBudgetWall {
		t.Fatalf("caravanAgentsTick averaged %s/tick, budget %s", meanWall, caravanWiringBudgetWall)
	}
}
