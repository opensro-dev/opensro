/*
===========================================================================

tickbudget_test.go - 40-agent division tick benchmark and budget guard (#4876)

Measures one full 100ms division step across all 40 AI Traders, Hunters, and
Thieves with 0 players online (SnapshotDivisionRosterInto, nearby combat-zone
scan, ObserveActorPreStep, and StepAgentTick). Fails if per-tick allocations,
bytes, or wall time regress toward the 100ms tick budget.

===========================================================================
*/
package caravanai

import (
	"context"
	"runtime"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	worldgeom "opensro.online/server/internal/game/world"
)

const (
	caravanTickWarmupSteps  = 20
	caravanTickMeasureSteps = 200

	// Pinned budgets on the 48-agent 0-player step (28 Hunters + 10 Traders +
	// 10 Thieves, ~121.5 KB / 276 allocs + ~14% headroom; before #4876 the step
	// cloned N^2 AgentUnit structs/tick = ~1 MB+/tick).
	caravanTickBudgetBytes  = 140_000
	caravanTickBudgetAllocs = 315
	caravanTickBudgetWall   = 20 * time.Millisecond
)

type syntheticCaravanDivision struct {
	rt     *Runtime
	roster []AgentUnit
	nowMs  int64
}

func newSyntheticCaravanDivision(tb testing.TB) *syntheticCaravanDivision {
	tb.Helper()
	cfg := Config{Enabled: true, BrainMode: BrainHardcoded}
	rt := NewRuntime(cfg, nil, nil, WorldHooks{
		Move: func(_ string, from, to Waypoint, distance float32) (Waypoint, bool) {
			nextRegion, nextX, nextZ, arrived := StepWaypoint(from.RegionID, from.X, from.Z, to, distance)
			return Waypoint{RegionID: nextRegion, X: nextX, Y: to.Y, Z: nextZ}, arrived
		},
		UseItem: func(_, _, _ string) bool { return true },
	})
	tb.Cleanup(func() { _ = rt.Close() })
	rt.EnsureDivisionRoster("bench")
	return &syntheticCaravanDivision{rt: rt, nowMs: 1_000}
}

func roleToJob(role AgentRole) uint8 {
	switch role {
	case RoleTrader:
		return domain.JobTrader
	case RoleHunter:
		return domain.JobHunter
	default:
		return domain.JobThief
	}
}

func (d *syntheticCaravanDivision) tick() {
	d.nowMs += 100
	d.roster = d.rt.SnapshotDivisionRosterInto("bench", d.roster)
	ctx := context.Background()

	var outdoorBuf [64]*AgentUnit
	outdoor := outdoorBuf[:0]
	for i := range d.roster {
		u := &d.roster[i]
		if u.RespawnPending || u.HP <= 0 {
			continue
		}
		if allowed, known := worldgeom.RegionPlayerCombat(u.RegionID); known && allowed {
			outdoor = append(outdoor, u)
		}
	}

	var nearbyBuf [24]ObservedPlayer
	for i := range d.roster {
		unit := &d.roster[i]
		nearby := nearbyBuf[:0]
		for _, other := range outdoor {
			if other.Name == unit.Name {
				continue
			}
			dist := float32(WaypointDistance(Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}, Waypoint{RegionID: other.RegionID, X: other.X, Z: other.Z}))
			if dist <= 320 {
				nearby = append(nearby, ObservedPlayer{
					Name:      other.Name,
					JobType:   roleToJob(other.Role),
					HPPercent: HPPercent(int64(other.HP), int64(other.MaxHP)),
					Distance:  dist,
				})
			}
		}
		_ = d.rt.ObserveActorPreStep("bench", unit.Name, ActorObservation{
			HP:       int64(unit.HP),
			MP:       int64(unit.MP),
			COSHP:    87_829,
			COSMaxHP: 87_829,
			HasCargo: unit.Role == RoleTrader && unit.CargoStacks > 0,
		}, d.nowMs)
		_, _, _ = d.rt.StepAgentTick(ctx, "bench", unit.Name, nearby, false, false, true, d.nowMs)
	}
}

/*
================
BenchmarkCaravanDivisionTick
================
*/
func BenchmarkCaravanDivisionTick(b *testing.B) {
	d := newSyntheticCaravanDivision(b)
	for range caravanTickWarmupSteps {
		d.tick()
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		d.tick()
	}
}

/*
================
TestCaravanDivisionTickBudget
================
*/
func TestCaravanDivisionTickBudget(t *testing.T) {
	if raceDetectorOn {
		t.Skip("the race detector's instrumentation allocates on its own; the budget pins the plain build")
	}
	d := newSyntheticCaravanDivision(t)
	for range caravanTickWarmupSteps {
		d.tick()
	}
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	started := time.Now()
	for range caravanTickMeasureSteps {
		d.tick()
	}
	elapsed := time.Since(started)
	runtime.ReadMemStats(&after)

	bytesPerTick := float64(after.TotalAlloc-before.TotalAlloc) / caravanTickMeasureSteps
	allocsPerTick := float64(after.Mallocs-before.Mallocs) / caravanTickMeasureSteps
	meanWall := elapsed / caravanTickMeasureSteps
	t.Logf("caravan division tick: %.0f bytes/tick, %.1f allocs/tick, %s/tick mean over %d ticks",
		bytesPerTick, allocsPerTick, meanWall, caravanTickMeasureSteps)

	if bytesPerTick > caravanTickBudgetBytes {
		t.Fatalf("caravan tick allocated %.0f bytes/tick, budget %d", bytesPerTick, caravanTickBudgetBytes)
	}
	if allocsPerTick > caravanTickBudgetAllocs {
		t.Fatalf("caravan tick made %.1f allocs/tick, budget %d", allocsPerTick, caravanTickBudgetAllocs)
	}
	if meanWall > caravanTickBudgetWall {
		t.Fatalf("caravan tick averaged %s/tick, budget %s", meanWall, caravanTickBudgetWall)
	}
}
