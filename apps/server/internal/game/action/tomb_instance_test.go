/*
===========================================================================

tomb_instance_test.go - the Qin-Shi instance entry programme (#5720, #6281)

One opening of the Sarin gate shares one Floor 5 layer server-wide, as
the v1.188 schedule job opens one (tomb_instance.go): every entrant of
the opening lands on it, a party member travels only by taking the gate
too, the next opening opens a fresh layer, the gate outside its window
opens nothing, a user already inside a programme is refused, and the
Floor 5 exits pair the layer with one Floor 6 layer.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// tombTestEntry is the Floor 5 entry spawn the gate leads to.
var tombTestEntry = simulation.Spawn{RegionID: 0x8003, X: 1498, Y: 59, Z: 1650}

// The gate's two daily openings (10:59:12 and 13:59:12, ten minutes
// each) on a UTC test clock, and an hour between them.
var (
	tombTestFirstOpening  = time.Date(2026, 12, 13, 11, 0, 0, 0, time.UTC)
	tombTestSecondOpening = time.Date(2026, 12, 13, 14, 0, 0, 0, time.UTC)
	tombTestClosedHour    = time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
)

/*
================
newTombRuntime

An instance runtime whose Sarin gate runs its schedule on a UTC clock
standing inside the first opening.
================
*/
func newTombRuntime(t *testing.T, characters ...*enterworld.Character) (*Runtime, *fakeClock) {
	t.Helper()
	rt, clock := newInstanceWorldRuntime(t, characters...)
	rt.tombGate = &tombGateRuntime{loc: time.UTC}
	clock.now = tombTestFirstOpening
	return rt, clock
}

/*
================
tombGateUse

One use of the Sarin gate by c, as HandlePortal runs it inside its
window: the free native link, no conditions beyond its level band
(the band itself is portalAdmission's, covered by the portal tests).
================
*/
func tombGateUse(rt *Runtime, c *enterworld.Character) OpResult {
	arrival := portalDestination{id: tombFloor5EntryTeleportID, code: "GATE_JINSI_FLOOR5", world: tombFloor5Definition, spawn: tombTestEntry}
	return rt.enterTombFloor5Gate(testDivision, c, 77, simulation.NpcDef{}, portalDestination{}, portalLink{}, arrival)
}

/*
================
tombTrackedLayers

The tracked layers of one definition the instance lane still owns.
================
*/
func tombTrackedLayers(rt *Runtime, definition instance.DefinitionID) []instance.Lease {
	var leases []instance.Lease
	rt.instanceWorlds.Range(func(key, value any) bool {
		if key.(instanceWorldKey).id.Definition() == definition {
			leases = append(leases, value.(*trackedInstanceWorld).lease)
		}
		return true
	})
	return leases
}

/*
================
tombEnteredFloor5

The Floor 5 layer c stands in after a gate use, or the test stops.
================
*/
func tombEnteredFloor5(t *testing.T, rt *Runtime, c *enterworld.Character) instance.ID {
	t.Helper()
	if out := tombGateUse(rt, c); len(out.Frames) != 0 && out.Frames[0].Opcode == 0xb495 {
		t.Fatalf("gate use refused %s: %+v", c.Name, out.Frames)
	}
	world := instance.ID(domain.CharacterWorldInstance(c))
	if world.Definition() != tombFloor5Definition {
		t.Fatalf("%s stands in world %v, want a Floor 5 layer", c.Name, world)
	}
	if c.World.InstanceReturn == nil {
		t.Fatalf("%s holds no Floor 4 return anchor", c.Name)
	}
	return world
}

/*
================
TestTombFloor5GateSharesOneLayerPerOpening
================
*/
func TestTombFloor5GateSharesOneLayerPerOpening(t *testing.T) {
	leader := instanceWorldTestCharacter(11, "Leader")
	mate := instanceWorldTestCharacter(12, "Mate")
	solo := instanceWorldTestCharacter(13, "Solo")
	rt, clock := newTombRuntime(t, leader, mate, solo)
	admitInstanceWorldCharacter(t, rt, leader, 1, instanceWorldTestStart)
	admitInstanceWorldCharacter(t, rt, mate, 2, instanceWorldTestStart)
	admitInstanceWorldCharacter(t, rt, solo, 3, instanceWorldTestStart)
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{
			enterworld.ObjectIDForCharacter(leader),
			enterworld.ObjectIDForCharacter(mate),
		}}}
	}

	floor := tombEnteredFloor5(t, rt, leader)
	if world := instance.ID(domain.CharacterWorldInstance(mate)); world.Definition() == tombFloor5Definition {
		t.Fatal("the party member was carried in; the gate moves only its user")
	}
	if got := tombEnteredFloor5(t, rt, solo); got != floor {
		t.Fatalf("a second entrant of the opening stands in %v, want the shared layer %v", got, floor)
	}
	if got := tombEnteredFloor5(t, rt, mate); got != floor {
		t.Fatalf("the party member stands in %v, want the shared layer %v", got, floor)
	}
	layers := tombTrackedLayers(rt, tombFloor5Definition)
	if len(layers) != 1 || layers[0].ID != floor {
		t.Fatalf("tracked Floor 5 layers = %+v, want the opening's one", layers)
	}
	tracked, _ := rt.instanceWorlds.Load(instanceWorldKey{division: testDivision, id: floor})
	want := time.Date(2026, 12, 13, 15, 59, 12, 0, time.UTC)
	if deadline := tracked.(*trackedInstanceWorld).deadlineMs; deadline != want.UnixMilli() {
		t.Errorf("Floor 5 deadline = %d, want %v", deadline, want)
	}
	clock.now = clock.now.Add(4 * time.Hour)
	six, ok := rt.tombFloor6Layer(testDivision, layers[0])
	if !ok {
		t.Fatal("late Floor 6 entry refused")
	}
	paired, _ := rt.instanceWorlds.Load(instanceWorldKey{division: testDivision, id: six.ID})
	if deadline := paired.(*trackedInstanceWorld).deadlineMs; deadline != want.UnixMilli() {
		t.Errorf("Floor 6 deadline = %d, want %v", deadline, want)
	}
	clock.now = want
	if _, ok := rt.tombFloor6Layer(testDivision, layers[0]); ok {
		t.Fatal("expired opening allowed a transfer before the closing tick")
	}

}

/*
================
TestTombFloor5GateOpensAFreshLayerPerOpening
================
*/
func TestTombFloor5GateOpensAFreshLayerPerOpening(t *testing.T) {
	first := instanceWorldTestCharacter(11, "First")
	second := instanceWorldTestCharacter(12, "Second")
	rt, clock := newTombRuntime(t, first, second)
	admitInstanceWorldCharacter(t, rt, first, 1, instanceWorldTestStart)
	admitInstanceWorldCharacter(t, rt, second, 2, instanceWorldTestStart)

	morning := tombEnteredFloor5(t, rt, first)
	clock.now = tombTestSecondOpening
	afternoon := tombEnteredFloor5(t, rt, second)
	if afternoon == morning {
		t.Fatalf("the second opening reused %v, want a fresh layer", morning)
	}
	if got := len(tombTrackedLayers(rt, tombFloor5Definition)); got != 2 {
		t.Fatalf("tracked Floor 5 layers = %d, want 2 (the morning floor keeps its lifetime)", got)
	}
}

/*
================
TestTombFloor5GateOpensNothingOutsideAnOpening
================
*/
func TestTombFloor5GateOpensNothingOutsideAnOpening(t *testing.T) {
	late := instanceWorldTestCharacter(11, "Late")
	rt, clock := newTombRuntime(t, late)
	admitInstanceWorldCharacter(t, rt, late, 1, instanceWorldTestStart)
	clock.now = tombTestClosedHour
	out := tombGateUse(rt, late)
	if len(out.Frames) != 1 || out.Frames[0].Opcode != 0xb495 {
		t.Fatalf("gate use outside an opening answered %+v, want the teleport refusal", out.Frames)
	}
	if got := len(tombTrackedLayers(rt, tombFloor5Definition)); got != 0 {
		t.Fatalf("tracked Floor 5 layers = %d, want none", got)
	}
}

/*
================
TestTombFloor5GateRefusesInsideAProgramme
================
*/
func TestTombFloor5GateRefusesInsideAProgramme(t *testing.T) {
	leader := instanceWorldTestCharacter(11, "Leader")
	rt, _ := newTombRuntime(t, leader)
	admitInstanceWorldCharacter(t, rt, leader, 1, instanceWorldTestStart)
	if out := tombGateUse(rt, leader); len(out.Frames) != 0 && out.Frames[0].Opcode == 0xb495 {
		t.Fatalf("first gate use refused: %+v", out.Frames)
	}
	before := len(tombTrackedLayers(rt, tombFloor5Definition))

	out := tombGateUse(rt, leader)
	if len(out.Frames) != 1 || out.Frames[0].Opcode != 0xb495 {
		t.Fatalf("second gate use answered %+v, want the teleport refusal", out.Frames)
	}
	if got := len(tombTrackedLayers(rt, tombFloor5Definition)); got != before {
		t.Fatalf("tracked Floor 5 layers = %d after the refusal, want %d (no layer leaked)", got, before)
	}
}

/*
================
TestTombFloor6LayerPairsPerFloor5Layer
================
*/
func TestTombFloor6LayerPairsPerFloor5Layer(t *testing.T) {
	rt, _ := newInstanceWorldRuntime(t, instanceWorldTestCharacter(11, "Opener"))
	floor5 := openInstanceWorldOrFail(t, rt, tombFloor5Definition, 0)

	first, opened := rt.tombFloor6Layer(testDivision, floor5)
	if !opened {
		t.Fatal("first Floor 6 pairing did not open")
	}
	if first.ID.Definition() != tombFloor6Definition {
		t.Fatalf("paired world %v, want a Floor 6 layer", first.ID)
	}
	again, opened := rt.tombFloor6Layer(testDivision, floor5)
	if !opened || again != first {
		t.Fatalf("second pairing = %+v (%v), want the same layer", again, opened)
	}

	stale := floor5
	stale.Generation++
	if _, ok := rt.tombFloor6Layer(testDivision, stale); ok {
		t.Fatal("wrong Floor 5 generation reused the pairing")
	}
	// Once that layer has closed, the next exit opens a fresh one.
	rt.CloseInstanceWorld(testDivision, first)
	fresh, opened := rt.tombFloor6Layer(testDivision, floor5)
	if !opened || fresh == first {
		t.Fatalf("pairing after the close = %+v (%v), want a fresh layer", fresh, opened)
	}
	rt.CloseInstanceWorld(testDivision, floor5)
	if _, ok := rt.tombFloor6Layers.Load(instanceWorldKey{division: testDivision, id: floor5.ID}); ok {
		t.Fatal("closed Floor 5 left a pairing for the next occupant of its slot")
	}
}
