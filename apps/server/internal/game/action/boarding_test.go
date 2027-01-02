package action

import (
	"encoding/json"
	"fmt"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

func TestFleetSimultaneousBoarders(t *testing.T) {
	captain := rebirthTestCharacter(20, 100)
	captain.Name, captain.ID = "Captain", 1
	rt, _ := newTestRuntime(captain, testItems())
	f := rt.fleet(testDivision)
	owner := enterworld.ObjectIDForCharacter(captain)
	riders := []*enterworld.Character{captain}
	for i := 2; i <= 12; i++ {
		c := rebirthTestCharacter(20, 100)
		c.Gold = testInt64(1000)
		c.ID, c.Name = int64(i), fmt.Sprintf("Crew%d", i)
		riders = append(riders, c)
	}
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: riders}
	hull := missionSpawnFromWorld(captain.World.Spawn, simulation.Spawn{})
	f.steps[owner] = deckStep{GID: owner, X: 19, Z: -47, voyage: 42}
	for _, rider := range riders[1:] {
		out := rt.transferPassenger(testDivision, rider, hull, rider.World.Spawn, owner, 42)
		var reply struct{ Spot deckStep }
		if len(out.Frames) != 2 || *rider.Gold != 900 || json.Unmarshal(out.Frames[0].Payload, &reply) != nil {
			t.Fatal("no boarding confirmation")
		}
		gid := enterworld.ObjectIDForCharacter(rider)
		spot := f.steps[gid]
		if reply.Spot.GID != gid || reply.Spot.X != spot.X || reply.Spot.Z != spot.Z {
			t.Fatalf("rider %d has mismatched deck placement", gid)
		}
		for other, s := range f.steps {
			dx, dz := s.X-spot.X, s.Z-spot.Z
			if gid != other && dx*dx+dz*dz < 16*16 {
				t.Fatalf("riders %d and %d overlap", gid, other)
			}
		}
	}
}
