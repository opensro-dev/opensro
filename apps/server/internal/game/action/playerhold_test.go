/*
===========================================================================

playerhold_test.go - what a held player's item and walk commands may do

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// testHoldMs is how long a fixture status lasts, testCureMs when it is cured.
	testHoldMs = 5000
	testCureMs = 1000
	// heldTestBagSlot is a bag slot of the move tests.
	heldTestBagSlot = 20
)

// Every status that holds a player's feet, and whether it drops item commands too.
var heldStatuses = []struct {
	name   string
	status abnormal.Status
	items  bool
}{
	{"frozen", abnormal.Freeze, true},
	{"asleep", abnormal.Sleep, true},
	{"stunned", abnormal.Stun, true},
	{"rooted", abnormal.Root, false},
	{"petrified", abnormal.Petrify, false},
}

/*
================
holdPlayer
================
*/
func holdPlayer(t *testing.T, rt *Runtime, c *enterworld.Character, source uint32, status abnormal.Status, now int64) {
	t.Helper()
	record := abnormal.Record{Status: status, Level: 1, Grade: 1, DurationMs: testHoldMs, PeriodMs: testHoldMs, SourceGID: source}
	owner := rt.applyPlayerAbnormalInDoor(testDivision, c, false, []abnormal.Record{record}, now)
	rt.playerAbnormalPublication(testDivision, c, owner)
	if block := rt.playerAbnormal(testDivision, c.Name); block == nil || !block.Has(status) {
		t.Fatal("the status did not take")
	}
}

/*
================
TestHeldPlayerWalksToADropOnlyOnceFree

The command is kept without walking, costs the client no second frame while it
waits, and walks as soon as the status is cured.
================
*/
func TestHeldPlayerWalksToADropOnlyOnceFree(t *testing.T) {
	for _, tc := range heldStatuses {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, c, source := newCombatTestRuntime(t, 100000)
			holdPlayer(t, rt, c, source.Gid, tc.status, clock.NowMs())
			drop := dropGoldBeside(rt, c, clock.NowMs(), lyingFarDrop)
			result := rt.HandleTargetInteract(testDivision, c, wire.TargetInteract{Gid: drop.Gid}.Encode())
			if _, moved := findFrame(result.Frames, simulation.OpMovementAck); moved || walkingAt(rt, c, clock.NowMs()) {
				t.Fatal("the pickup walked a held player")
			}
			if rt.actionQueueCount(testDivision, c.Name) != singleActionCount {
				t.Fatal("the pickup command was not kept")
			}
			sent := 0
			rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { sent += len(frames) }
			for waited := 0; waited < testCureMs; waited += int(heldWalkRetry.Milliseconds()) {
				clock.Advance(heldWalkRetry)
				rt.advancePendingPickups(clock.NowMs())
			}
			if sent != 0 || walkingAt(rt, c, clock.NowMs()) {
				t.Fatalf("the waiting pickup sent %d frames, walking = %v", sent, walkingAt(rt, c, clock.NowMs()))
			}
			rt.clearPlayerAbnormalInDoor(testDivision, c, clock.NowMs())
			clock.Advance(heldWalkRetry)
			rt.advancePendingPickups(clock.NowMs())
			if !walkingAt(rt, c, clock.NowMs()) {
				t.Fatal("the kept pickup did not walk once the player was free")
			}
		})
	}
}

/*
================
TestHeldPlayerAndADropWithinReach

The pickup's own item command meets the inbound filter: frozen, asleep or
stunned takes nothing, rooted or petrified does.
================
*/
func TestHeldPlayerAndADropWithinReach(t *testing.T) {
	for _, tc := range heldStatuses {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, c, source := newCombatTestRuntime(t, 100000)
			holdPlayer(t, rt, c, source.Gid, tc.status, clock.NowMs())
			drop := dropGoldBeside(rt, c, clock.NowMs(), lyingNearDrop)
			rt.HandleTargetInteract(testDivision, c, wire.TargetInteract{Gid: drop.Gid}.Encode())
			if _, left := rt.Ground.Get(testDivision, drop.Gid); left != tc.items {
				t.Fatalf("the drop stayed = %v, want %v", left, tc.items)
			}
			if rt.actionQueueCount(testDivision, c.Name) != 0 {
				t.Fatal("the finished command still counts")
			}
		})
	}
}

/*
================
TestStatusEndsThePickupUnderWay

Freeze, sleep, stun and the stone curse stop the player's actions. The pickup
it walked for does not go on afterwards.
================
*/
func TestStatusEndsThePickupUnderWay(t *testing.T) {
	for _, status := range []abnormal.Status{abnormal.Freeze, abnormal.Sleep, abnormal.Stun, abnormal.Petrify} {
		rt, clock, attacker, c := newPvpPair(t)
		drop := dropGoldBeside(rt, c, clock.NowMs(), lyingFarDrop)
		rt.HandleTargetInteract(testDivision, c, wire.TargetInteract{Gid: drop.Gid}.Encode())
		if !walkingAt(rt, c, clock.NowMs()) {
			t.Fatal("the approach did not start")
		}
		holdPlayer(t, rt, c, enterworld.ObjectIDForCharacter(attacker), status, clock.NowMs())
		rt.retireGroundApproaches()
		if rt.actionQueueCount(testDivision, c.Name) != 0 {
			t.Errorf("status %d kept the pickup", status)
		}
		rt.clearPlayerAbnormalInDoor(testDivision, c, clock.NowMs())
		clock.Advance(testHoldMs * time.Millisecond)
		rt.advancePendingPickups(clock.NowMs())
		if walkingAt(rt, c, clock.NowMs()) {
			t.Errorf("status %d: the ended pickup walked the player", status)
		}
	}
}

/*
================
TestHeldPlayerDoesNotPursue
================
*/
func TestHeldPlayerDoesNotPursue(t *testing.T) {
	for _, tc := range heldStatuses {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, c, source := newCombatTestRuntime(t, 100000)
			pursue := func() OpResult {
				from := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs())
				goal := from
				goal.X += lyingFarDrop
				return rt.commitIntentMovement(c, c.Snapshot(), intentMovement{
					intent: basicAttackIntent{DivisionID: testDivision, CharacterName: c.Name, TargetGid: source.Gid},
					from:   from, target: goal, goal: goal, nowMs: clock.NowMs(),
				}, rt.tickDoors())
			}
			holdPlayer(t, rt, c, source.Gid, tc.status, clock.NowMs())
			if out := pursue(); len(out.Frames) != 0 || walkingAt(rt, c, clock.NowMs()) {
				t.Fatal("a held player pursued")
			}
			rt.clearPlayerAbnormalInDoor(testDivision, c, clock.NowMs())
			if out := pursue(); len(out.Frames) == 0 || !walkingAt(rt, c, clock.NowMs()) {
				t.Fatal("the player did not pursue once free")
			}
		})
	}
}

/*
================
TestHeldPlayerItemMoves

Frozen, asleep and stunned refuse every item command with the silent 0x1D. The
stone curse locks worn pieces only, a root locks nothing.
================
*/
func TestHeldPlayerItemMoves(t *testing.T) {
	const wornSlot = 6
	for _, tc := range heldStatuses {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, c, source := newCombatTestRuntime(t, 100000)
			refusal := func(from, to uint8) uint8 {
				payload := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: from, DestSlot: to, Quantity: 1})
				ack, ok := findFrame(rt.HandleItemMove(testDivision, c, payload).Frames, wire.OpItemMoveResponse)
				if !ok || len(ack.Payload) < 2 || ack.Payload[0] == 1 {
					t.Fatalf("slot %d to %d was not refused", from, to)
				}
				return ack.Payload[1]
			}
			// Both moves name empty slots, so a player free to move items
			// gets the plain refusal.
			free := refusal(heldTestBagSlot, wornSlot)
			holdPlayer(t, rt, c, source.Gid, tc.status, clock.NowMs())
			wantWorn, wantBag := free, free
			if tc.items {
				wantWorn, wantBag = wire.ErrCodeItemCommandHeld, wire.ErrCodeItemCommandHeld
			} else if tc.status == abnormal.Petrify {
				wantWorn = wire.ErrCodeStorageOperationBlocked
			}
			if worn, bag := refusal(heldTestBagSlot, wornSlot), refusal(heldTestBagSlot, heldTestBagSlot+1); worn != wantWorn || bag != wantBag {
				t.Fatalf("worn %#x, bag %#x; want %#x, %#x", worn, bag, wantWorn, wantBag)
			}
		})
	}
}
