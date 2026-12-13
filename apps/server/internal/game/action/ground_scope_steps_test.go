/*
===========================================================================

ground_scope_steps_test.go - the ground-scope hook names its steps

The live spike journal named only the hook when ground-scope alone took
165 and 252 ms in single ticks (#4587). The pass now records its gate
wait, its drop snapshot, its viewer settle and its prune as steps, so
the next spike names which one.

===========================================================================
*/
package action

import (
	"maps"
	"testing"
	"time"

	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

/*
================
TestGroundScopeNamesItsSteps

Two divisions: each records its gate wait, snapshot and viewer settle
once; the prune runs once for the pass. Nothing else is recorded.
================
*/
func TestGroundScopeNamesItsSteps(t *testing.T) {
	rt := &Runtime{Ground: grounditem.NewRegistry()}
	for _, division := range []string{"alpha", "beta"} {
		rt.Ground.Add(division, grounditem.Item{RefObjID: 62, Codename: "ITEM_ETC_GOLD_02",
			Position: grounditem.Point{RegionID: groundPassRegion, X: 100, Z: 100}})
	}
	sessions := []simulation.SessionView{
		groundPassViewer("alpha-1", "alpha", 100, []uint32{}),
		groundPassViewer("beta-1", "beta", 100, []uint32{}),
	}
	seen := map[string]int{}
	rt.Steps.Total = func(name string, _ time.Duration) { seen[name]++ }
	scene := func(string) (*transport.Session, uint64, bool) { return nil, 0, false }
	rt.AdvanceGroundScope(1000, sessions, scene)
	want := map[string]int{
		groundScopeGateStep:     2,
		groundScopeSnapshotStep: 2,
		groundScopeSessionsStep: 2,
		groundScopePruneStep:    1,
	}
	if !maps.Equal(seen, want) {
		t.Fatalf("steps %v, want %v", seen, want)
	}
}
