// shipwreck_gate_test.go - exercise the shipped two-star Shipwreck gate group.
package temple

import "testing"

const (
	shipwreckTriggerPath    = "../../../../../../scripts/data/temple-trigger-source.json"
	shipwreckTwoStarWorld   = 78
	shipwreckFirstLeader    = 31983
	shipwreckFirstGuard     = 31984
	shipwreckFirstGroupSize = 10
	shipwreckFirstGate      = "POS_STRUCTURE_GOD_BIG_GATE_WRECK_B1_1"
)

/*
================
TestShipwreckFirstGate

The leader counts once. The last of nine guards releases this door.
================
*/
func TestShipwreckFirstGate(t *testing.T) {
	defs, err := LoadDefinitions(shipwreckTriggerPath)
	if err != nil {
		t.Fatal(err)
	}
	counts := make(map[uint32]int)
	for kill := 1; kill < shipwreckFirstGroupSize; kill++ {
		event := KillEvent{NestID: shipwreckFirstGuard}
		if kill == 1 {
			event.NestID = shipwreckFirstLeader
		}
		if fired := defs.FireKill(shipwreckTwoStarWorld, event, counts); len(fired) != 0 {
			t.Fatalf("premature trigger on kill %d", kill)
		}
		if kill == 1 && defs.GateReminder(shipwreckTwoStarWorld, event.NestID, counts) != shipwreckFirstGroupSize-1 {
			t.Fatal("leader kill should explain the nine remaining guards")
		}
	}
	fired := defs.FireKill(shipwreckTwoStarWorld, KillEvent{NestID: shipwreckFirstGuard}, counts)
	if len(fired) != 1 {
		t.Fatalf("last guard fired %d triggers", len(fired))
	}
	for _, action := range fired[0].Actions {
		if action.Kind == ActionSwitchEventZone && action.Open && action.Zone == shipwreckFirstGate {
			return
		}
	}
	t.Fatal("last guard did not release door one")
}
