/*
===========================================================================
boat_test.go - sailing and shoreline checks (port-only, not native)
===========================================================================
*/
package movement

import (
	"encoding/json"
	"opensro.online/server/internal/game/world/simulation"
	"os"
	"path/filepath"
	"testing"
)

/*
================
TestBoatStopsAtIsland
================
*/
func TestBoatStopsAtIsland(t *testing.T) {
	c := clipTestCharacter()
	c.World.BoatDock = c.World.Spawn
	rt := testRuntime(c)
	rt.BoatSurface = func(p simulation.Spawn) (float64, bool) { return 0, p.RegionID != 0x6B4F || p.X < 285 || p.X > 315 }
	rt.EnableGroundWalk()
	result := rt.HandleMove("0", c, encodeMoveBody(1, 0x6B4F, 170, 900, 110))
	if result.Refusal != nil || result.Authority.Spawn.X != 50 || result.Authority.Spawn.Y != 0 {
		t.Fatalf("bad route %+v", result)
	}
	setDirectionClock(rt, testStartMs+3000)
	state := directionWorld(rt, c)
	if state.PersistedSpawn().X != 50 {
		t.Fatalf("did not sail to safe endpoint %+v", state)
	}
}

/*
================
TestBoatCrossesRegion
================
*/
func TestBoatCrossesRegion(t *testing.T) {
	rt := &Runtime{BoatSurface: func(p simulation.Spawn) (float64, bool) { return 5, true }}
	from := simulation.Spawn{RegionID: 0x6b4f, X: 1900, Y: 5, Z: 50}
	to := simulation.Spawn{RegionID: 0x6b50, X: 50, Y: 5, Z: 50}
	if end, _, err := rt.sail(from, to); err != nil || end != to {
		t.Fatalf("seam %+v %v", end, err)
	}
	to.RegionID++
	if _, _, err := rt.sail(from, to); err == nil {
		t.Fatal("unbounded leg")
	}
}

/*
================
TestBoatSurfaceRequiresWaterAndDepth
================
*/
func TestBoatSurfaceRequiresWaterAndDepth(t *testing.T) {
	root := syntheticHeightRoot(t)
	const path = "assets/world/outdoor/regions/region-6b4f.json"
	data, err := os.ReadFile(filepath.Join(root, path))
	if err != nil {
		t.Fatal(err)
	}
	var bundle map[string]json.RawMessage
	if err = json.Unmarshal(data, &bundle); err != nil {
		t.Fatal(err)
	}
	bundle["terrain"] = json.RawMessage(`{"blocks":[{"blockX":0,"blockZ":0,"water":{"type":0,"waveType":0,"height":18}}]}`)
	raw, err := json.Marshal(bundle)
	if err != nil {
		t.Fatal(err)
	}
	writeTestAsset(t, root, path, string(raw))
	v := NewWaterValidator(root)
	for _, tc := range []struct {
		x  float64
		ok bool
	}{{30, true}, {290, false}, {400, false}} {
		h, ok := v.BoatSurface(simulation.Spawn{RegionID: 0x6b4f, X: tc.x, Z: 30})
		if ok != tc.ok || ok && h != 18 {
			t.Fatalf("x=%v got %v %v", tc.x, h, ok)
		}
	}
}

func TestBoatPassengerCannotSteer(t *testing.T) {
	c := clipTestCharacter()
	c.World.BoatDock = c.World.Spawn
	c.World.BoatCaptain = 42
	rt := testRuntime(c)
	rt.BoatSurface = func(simulation.Spawn) (float64, bool) { return 0, true }
	rt.EnableGroundWalk()
	if result := rt.HandleMove("0", c, encodeMoveBody(1, 0x6B4F, 170, 0, 110)); result.Refusal == nil {
		t.Fatal("passenger steered a rental")
	}
}
