/*
===========================================================================

tomb_instance_test.go - the Qin-Shi instance entry programme (#5720)

The Sarin gate opens a Floor 5 layer per party and the Floor 5 exits
pair it with one Floor 6 layer: two parties never share a floor, a
party already inside a programme is refused without a layer leaking,
and a closed Floor 6 layer is re-opened fresh for the next exit.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// tombTestEntry is the Floor 5 entry spawn the gate leads to.
var tombTestEntry = simulation.Spawn{RegionID: 0x8003, X: 1498, Y: 59, Z: 1650}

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
TestTombFloor5GateOpensALayerPerParty
================
*/
func TestTombFloor5GateOpensALayerPerParty(t *testing.T) {
	leader := instanceWorldTestCharacter(11, "Leader")
	mate := instanceWorldTestCharacter(12, "Mate")
	solo := instanceWorldTestCharacter(13, "Solo")
	rt, clock := newInstanceWorldRuntime(t, leader, mate, solo)
	admitInstanceWorldCharacter(t, rt, leader, 1, instanceWorldTestStart)
	admitInstanceWorldCharacter(t, rt, mate, 2, instanceWorldTestStart)
	admitInstanceWorldCharacter(t, rt, solo, 3, instanceWorldTestStart)
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{
			enterworld.ObjectIDForCharacter(leader),
			enterworld.ObjectIDForCharacter(mate),
		}}}
	}

	out := tombGateUse(rt, leader)
	if len(out.Frames) != 0 && out.Frames[0].Opcode == 0xb495 {
		t.Fatalf("gate use refused the party: %+v", out.Frames)
	}
	leaderWorld := instance.ID(domain.CharacterWorldInstance(leader))
	if leaderWorld.Definition() != tombFloor5Definition {
		t.Fatalf("leader stands in world %v, want a Floor 5 layer", leaderWorld)
	}
	if instance.ID(domain.CharacterWorldInstance(mate)) != leaderWorld {
		t.Fatal("the party member did not follow into the leader's Floor 5 layer")
	}
	if leader.World.InstanceReturn == nil || mate.World.InstanceReturn == nil {
		t.Fatal("entered members hold no Floor 4 return anchor")
	}
	layers := tombTrackedLayers(rt, tombFloor5Definition)
	if len(layers) != 1 || layers[0].ID != leaderWorld {
		t.Fatalf("tracked Floor 5 layers = %+v, want the party's one", layers)
	}
	tracked, _ := rt.instanceWorlds.Load(instanceWorldKey{division: testDivision, id: leaderWorld})
	if deadline := tracked.(*trackedInstanceWorld).deadlineMs; deadline != clock.now.UnixMilli()+tombInstanceLifetimeMs {
		t.Fatalf("layer deadline = %d, want now + the port-chosen lifetime (%d)", deadline, tombInstanceLifetimeMs)
	}

	// A second party at the same gate gets its own floor.
	out = tombGateUse(rt, solo)
	if len(out.Frames) != 0 && out.Frames[0].Opcode == 0xb495 {
		t.Fatalf("gate use refused the solo entrant: %+v", out.Frames)
	}
	soloWorld := instance.ID(domain.CharacterWorldInstance(solo))
	if soloWorld.Definition() != tombFloor5Definition || soloWorld == leaderWorld {
		t.Fatalf("solo entrant stands in world %v, want a separate Floor 5 layer", soloWorld)
	}
	if got := len(tombTrackedLayers(rt, tombFloor5Definition)); got != 2 {
		t.Fatalf("tracked Floor 5 layers = %d, want 2 (one per party)", got)
	}
}

/*
================
TestTombFloor5GateRefusesInsideAProgramme
================
*/
func TestTombFloor5GateRefusesInsideAProgramme(t *testing.T) {
	leader := instanceWorldTestCharacter(11, "Leader")
	rt, _ := newInstanceWorldRuntime(t, leader)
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

	// Once that layer has closed, the next exit opens a fresh one.
	rt.CloseInstanceWorld(testDivision, first)
	fresh, opened := rt.tombFloor6Layer(testDivision, floor5)
	if !opened || fresh == first {
		t.Fatalf("pairing after the close = %+v (%v), want a fresh layer", fresh, opened)
	}
}
