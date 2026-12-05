/*
===========================================================================

gatheringpickup_test.go - the pickup grant's gathering-count refusal

Once every gathering goal for a quest item holds its count, the
grant refuses with the achieve-condition byte and leaves the item
on the ground (the pickup-side twin of the drop roll's admission).

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestPickupRefusedWhenEveryGatheringGoalHoldsItsCount

The quest lane's word that the gathering count is held turns the
grant into the 0x74 refusal: the item stays lying and nothing
enters the bag. Without the refusal the same grant proceeds (the
pickup suites cover it; the hook is nil there).
================
*/
func TestPickupRefusedWhenEveryGatheringGoalHoldsItsCount(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	rt.Now = func() time.Time { return time.UnixMilli(1000) }
	asked := ""
	rt.QuestGatheringPickupRefused = func(character *enterworld.Character, codename string) bool {
		asked = codename
		return codename == "ITEM_TEST_GATHER"
	}
	item := rt.Ground.Add(testDivision, grounditem.Item{Codename: "ITEM_TEST_GATHER"})
	bagBefore := len(c.MissionInventory)
	result := rt.grantPickup(testDivision, "", c, c, item, rt.handlerDoors())
	if asked != "ITEM_TEST_GATHER" {
		t.Fatalf("the grant asked the quest lane about %q", asked)
	}
	if len(rt.Ground.All(testDivision)) != 1 || len(c.MissionInventory) != bagBefore {
		t.Fatal("the refused pickup moved the item")
	}
	if want := pickupRefusal(wire.ErrCodeQuestGoalHeld); len(result.Frames) != len(want.Frames) ||
		result.Frames[0].Opcode != want.Frames[0].Opcode || string(result.Frames[0].Payload) != string(want.Frames[0].Payload) {
		t.Fatalf("the gathering-full pickup answered %+v, want %+v", result.Frames, want.Frames)
	}
}
