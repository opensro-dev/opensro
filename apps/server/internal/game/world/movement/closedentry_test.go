/*
===========================================================================

closedentry_test.go - tests for closedentry.go

===========================================================================
*/
package movement

import (
	"testing"

	log "github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"

	"opensro.online/server/internal/game/world/simulation"
)

// closedRockMinX is where the fake buried rock's footprint starts.
const closedRockMinX = 100

/*
================
fakeClosedNav

A nav authority whose every walk rests on one object cell, with one
closed object covering x >= closedRockMinX.
================
*/
type fakeClosedNav struct{ rest simulation.NavOwner }

func (f fakeClosedNav) ResolveNavOwner(p simulation.Spawn, _ simulation.NavOwner) (simulation.NavOwner, float64, bool) {
	return f.rest, p.Y, true
}

func (f fakeClosedNav) WalkOwners(simulation.Spawn, simulation.NavOwner, simulation.Spawn) simulation.NavWalk {
	return simulation.NavWalk{Rest: f.rest}
}

func (fakeClosedNav) InsideClosedObject(p simulation.Spawn) (int, bool) {
	return 990, p.X >= closedRockMinX
}

/*
================
TestGroundStepIntoAClosedObjectIsLogged

#6448: a step from open ground onto a closed object's cell logs the
step once, naming both poses; a step that starts inside, or one that
stays outside, logs nothing.
================
*/
func TestGroundStepIntoAClosedObjectIsLogged(t *testing.T) {
	hook := logtest.NewLocal(log.StandardLogger())
	defer hook.Reset()
	rock := simulation.NavOwner{Kind: simulation.NavOwnerObject, Object: simulation.NavObjectCell{Surface: 0x669B, Object: 7}}
	rt := &Runtime{Nav: fakeClosedNav{rest: rock}}
	outside, inside, deeper := spawnAt(0x669B, 90, 50), spawnAt(0x669B, 105, 50), spawnAt(0x669B, 110, 50)

	if rest, _, _ := rt.groundStep("div:walker", outside, simulation.TerrainOwner(), inside); rest != inside {
		t.Fatalf("observer moved the step: %+v", rest)
	}
	entries := hook.AllEntries()
	if len(entries) != 1 || entries[0].Message != "movement: walk step entered a closed object" || entries[0].Data["asset"] != 990 {
		t.Fatalf("entry not logged: %+v", entries)
	}
	hook.Reset()
	rt.groundStep("div:walker", inside, simulation.TerrainOwner(), deeper)
	rt.groundStep("div:walker", inside, rock, deeper)
	rt.Nav = fakeClosedNav{rest: simulation.TerrainOwner()}
	rt.groundStep("div:walker", outside, simulation.TerrainOwner(), inside)
	if n := len(hook.AllEntries()); n != 0 {
		t.Fatalf("%d entries for steps that did not enter", n)
	}
}
