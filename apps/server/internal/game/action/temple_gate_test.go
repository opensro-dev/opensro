// temple_gate_test.go - exercise missing and replaced Forgotten World gates.
package action

import (
	"bytes"
	"fmt"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

const (
	testGateZone   = 236
	testGateRef    = 3
	testGateNest   = 30126
	testGuardCount = 10
)

/*
================
TestTempleGateSwitchSurvivesAbsentStructure

A delayed or replaced gate must inherit the one-shot action of its lease.
================
*/
func TestTempleGateSwitchSurvivesAbsentStructure(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntime(t)
	killer := rt.findCharacter(testDivision, "TriggerHero")
	group := materializedNest(t, rt, lease, testGateNest)
	if !rt.Monsters.SetStructureOccupant(testDivision, lease.ID, testGateZone, 0, clock.NowMs()) {
		t.Fatal("remove gate")
	}
	rt.triggerTempleKill(testDivision, killer, group, clock.NowMs())
	for range 2 {
		if !rt.Monsters.SetStructureOccupant(testDivision, lease.ID, testGateZone, testGateRef, clock.NowMs()) {
			t.Fatal("restore gate")
		}
		gate, found := rt.Monsters.StructureByZone(testDivision, lease, testGateZone)
		if !found || gate.StructureState != 2 {
			t.Fatal("a completed gate closed on spawn")
		}
	}
	if _, changed := rt.Monsters.SwitchTempleZone(testDivision, lease, testGateZone, false); !changed {
		t.Fatal("close did not clear the switch")
	}
	if !rt.Monsters.SetStructureOccupant(testDivision, lease.ID, testGateZone, testGateRef, clock.NowMs()) {
		t.Fatal("restore closed gate")
	}
	if gate, found := rt.Monsters.StructureByZone(testDivision, lease, testGateZone); !found || gate.StructureState != 0 {
		t.Fatal("closed gate reopened")
	}
}

/*
================
TestTempleGateGroupGuidance

The first kill and the last guard get reminders. Only clearing opens the gate.
================
*/
func TestTempleGateGroupGuidance(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntimeWith(t, true, func(doc map[string]any) {
		doc["hives"].(map[string]any)["684"].(map[string]any)["total"] = testGuardCount
	})
	killer := rt.findCharacter(testDivision, "TriggerHero")
	group := materializedNest(t, rt, lease, testGateNest)
	for left := testGuardCount - 1; left > 0; left-- {
		rt.triggerTempleKill(testDivision, killer, group, clock.NowMs())
		gate, found := rt.Monsters.StructureByZone(testDivision, lease, testGateZone)
		if !found || gate.StructureState != 0 {
			t.Fatalf("gate missing or open with %d left", left)
		}
		batches := rt.drainMonsterLegRecipients()
		if left != testGuardCount-1 && left != 1 {
			if len(batches) != 0 {
				t.Fatal("unexpected reminder")
			}
			continue
		}
		want := wire.GuideNotificationFrame(fmt.Sprintf(templeGateGuide, left))
		if len(batches) != 1 || len(batches[0].Frames) != 1 || !bytes.Equal(batches[0].Frames[0].Payload, want.Payload) {
			t.Fatalf("incorrect guide with %d left", left)
		}
	}
	rt.triggerTempleKill(testDivision, killer, group, clock.NowMs())
	if gate, found := rt.Monsters.StructureByZone(testDivision, lease, testGateZone); !found || gate.StructureState != 2 {
		t.Fatal("last guard failed to open gate")
	}
}
