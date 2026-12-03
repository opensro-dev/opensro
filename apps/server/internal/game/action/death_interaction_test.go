/*
===========================================================================

death_interaction_test.go - a death ends the whole interaction state

The reference server keeps one interaction state per player: setting a
stall writes it (4), a shop (5), the warehouse (6), and death writes 0.
The movement lane weighs that state, so one left standing by a death
refuses every ground move after the rebirth, under the unnamed refusal
the wire reports as movementRefused (#5167).
===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
die

The death itself, inside the store door as its callers run it.
================
*/
func die(t *testing.T, rt *Runtime, c *enterworld.Character) {
	t.Helper()
	rt.deps.Update(c, "test-death", func() bool {
		rt.settlePlayerDeathInDoor(testDivision, c, deathKiller{}, rt.Now().UnixMilli())
		return true
	})
}

/*
================
TestDeathEndsAStallTheDeadPlayerKeeps

#5167 (BR-261128-2025-EBB7): died with the stall open, teleported to
town, and every movement request came back movementRefused. The kept
stall must end with the death, not with the session.
================
*/
func TestDeathEndsAStallTheDeadPlayerKeeps(t *testing.T) {
	rt, owner, _, _ := stallFixture(t)
	if out := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload()); len(out.Frames) == 0 {
		t.Fatalf("create %+v", out.Frames)
	}
	if !rt.Stalls.Keeping(testDivision, owner.Name) || !rt.PlayerMovementInteractionLocked(testDivision, owner.Name) {
		t.Fatal("fixture: the open stall does not hold the movement gate")
	}
	die(t, rt, owner)
	if rt.Stalls.Keeping(testDivision, owner.Name) {
		t.Fatal("the stall outlived its keeper's death")
	}
	if rt.PlayerMovementInteractionLocked(testDivision, owner.Name) {
		t.Fatal("the movement gate stayed shut after the death")
	}
}

/*
================
TestDeathEndsAStallVisit

The visit is the same interaction state from the other side: a visitor
who dies stops visiting.
================
*/
func TestDeathEndsAStallVisit(t *testing.T) {
	rt, owner, buyer, _ := stallFixture(t)
	if out := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Potions").Payload()); len(out.Frames) == 0 {
		t.Fatalf("create %+v", out.Frames)
	}
	if _, err := rt.Stalls.Enter(testDivision, buyer.Name, owner.Name); err != nil {
		t.Fatalf("visit: %v", err)
	}
	if !rt.PlayerMovementInteractionLocked(testDivision, buyer.Name) {
		t.Fatal("fixture: the visit does not hold the movement gate")
	}
	die(t, rt, buyer)
	if _, visiting := rt.Stalls.Visiting(testDivision, buyer.Name); visiting {
		t.Fatal("the visit outlived the visitor's death")
	}
	if rt.PlayerMovementInteractionLocked(testDivision, buyer.Name) {
		t.Fatal("the movement gate stayed shut after the death")
	}
}

/*
================
TestDeathEndsAnNpcFunctionWindow

An NPC's function window is the movement gate's other input; death
writes the same 0 over it.
================
*/
func TestDeathEndsAnNpcFunctionWindow(t *testing.T) {
	rt, owner, _, _ := stallFixture(t)
	rt.Selected.Set(testDivision, owner.Name, 17)
	rt.Selected.OpenFunction(testDivision, owner.Name, 17)
	if !rt.Selected.AnyFunctionOpen(testDivision, owner.Name) {
		t.Fatal("fixture: the function window is not open")
	}
	die(t, rt, owner)
	if rt.Selected.AnyFunctionOpen(testDivision, owner.Name) {
		t.Fatal("the NPC window outlived its user's death")
	}
	if rt.PlayerMovementInteractionLocked(testDivision, owner.Name) {
		t.Fatal("the movement gate stayed shut after the death")
	}
}
