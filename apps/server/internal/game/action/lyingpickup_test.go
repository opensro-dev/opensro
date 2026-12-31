/*
===========================================================================

lyingpickup_test.go - what a knocked-down player's pickup may do

The reference server takes the object command in motion 8 and refuses only the
walk: an item within reach is picked up lying down, a farther one waits for the
player to stand, and the knockdown itself ends the command under way.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// lyingHoldMs is the fixture knockdown's hold.
	lyingHoldMs = 4500
	// lyingFarDrop is out of a pickup's reach (10), lyingNearDrop within it.
	lyingFarDrop  = 80
	lyingNearDrop = 5
)

/*
================
knockPlayerDown

Commits a knockdown that leaves the victim where it stands.
================
*/
func knockPlayerDown(t *testing.T, rt *Runtime, c *enterworld.Character, nowMs int64) {
	t.Helper()
	at := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, nowMs)
	hold := &playerDisplacement{pose: at, untilMs: nowMs + lyingHoldMs, down: true}
	if _, _, ok := rt.commitPlayerDisplacementInDoor(testDivision, c, hold); !ok {
		t.Fatal("the knockdown did not commit")
	}
}

/*
================
dropGoldBeside
================
*/
func dropGoldBeside(rt *Runtime, c *enterworld.Character, nowMs int64, distance float64) grounditem.Item {
	at := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, nowMs)
	return rt.Ground.Add(testDivision, grounditem.Item{
		RefObjID: 62, Codename: "ITEM_ETC_GOLD_02", TypeFlags: wire.PackTypeFlags(3, 3, 5, 2), GoldAmount: 5,
		Position: grounditem.Point{RegionID: at.RegionID, X: float32(at.X + distance), Z: float32(at.Z)},
	})
}

/*
================
walkingAt

Whether the player's authoritative movement has a walk under way.
================
*/
func walkingAt(rt *Runtime, c *enterworld.Character, nowMs int64) bool {
	return rt.liveWorld(simulation.WorldKey(testDivision, c.Name), c, nowMs).MovingAt(nowMs)
}

/*
================
TestLyingPlayerWalksToADropOnlyOnceStanding
================
*/
func TestLyingPlayerWalksToADropOnlyOnceStanding(t *testing.T) {
	rt, clock, _, v := newPvpPair(t)
	knockPlayerDown(t, rt, v, clock.NowMs())
	drop := dropGoldBeside(rt, v, clock.NowMs(), lyingFarDrop)
	result := rt.HandleTargetInteract(testDivision, v, wire.TargetInteract{Gid: drop.Gid}.Encode())
	if _, moved := findFrame(result.Frames, simulation.OpMovementAck); moved || walkingAt(rt, v, clock.NowMs()) {
		t.Fatalf("the pickup walked a knocked-down player: %+v", result.Frames)
	}
	if _, armed := findFrame(result.Frames, wire.OpActionState); !armed || rt.actionQueueCount(testDivision, v.Name) != singleActionCount {
		t.Fatal("the pickup command was not kept")
	}
	clock.Advance((lyingHoldMs - 1) * time.Millisecond)
	rt.advancePendingPickups(clock.NowMs())
	if walkingAt(rt, v, clock.NowMs()) {
		t.Fatal("the player walked before its hold ended")
	}
	clock.Advance(time.Millisecond)
	rt.advancePendingPickups(clock.NowMs())
	if !walkingAt(rt, v, clock.NowMs()) {
		t.Fatal("the kept pickup did not walk once the player stood")
	}
}

/*
================
TestLyingPlayerTakesADropWithinReach

Native: the pickup command passes the motion 8 filter and needs no walk.
================
*/
func TestLyingPlayerTakesADropWithinReach(t *testing.T) {
	rt, clock, _, v := newPvpPair(t)
	knockPlayerDown(t, rt, v, clock.NowMs())
	drop := dropGoldBeside(rt, v, clock.NowMs(), lyingNearDrop)
	rt.HandleTargetInteract(testDivision, v, wire.TargetInteract{Gid: drop.Gid}.Encode())
	if _, left := rt.Ground.Get(testDivision, drop.Gid); left {
		t.Fatal("a drop within reach stayed on the ground")
	}
}

/*
================
TestKnockdownEndsThePickupUnderWay

The walk's pickup matures while the player lies: it must neither walk nor
wait, and the client's command count is released.
================
*/
func TestKnockdownEndsThePickupUnderWay(t *testing.T) {
	rt, clock, _, v := newPvpPair(t)
	drop := dropGoldBeside(rt, v, clock.NowMs(), lyingFarDrop)
	result := rt.HandleTargetInteract(testDivision, v, wire.TargetInteract{Gid: drop.Gid}.Encode())
	if result.Pending == nil || !walkingAt(rt, v, clock.NowMs()) {
		t.Fatalf("the approach did not start: %+v", result)
	}
	released := 0
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) {
		if frame, ok := findFrame(frames, wire.OpActionState); ok && name == v.Name && frame.Payload[1] == 0 {
			released++
		}
	}
	knockPlayerDown(t, rt, v, clock.NowMs())
	// The pickup is due before the next drain runs.
	clock.Advance(result.Pending.Eta)
	rt.advancePendingPickups(clock.NowMs())
	rt.retireGroundApproaches()
	if released != 1 || rt.actionQueueCount(testDivision, v.Name) != 0 {
		t.Fatalf("releases = %d, count = %d, want one release and no command", released, rt.actionQueueCount(testDivision, v.Name))
	}
	clock.Advance(lyingHoldMs * time.Millisecond)
	rt.advancePendingPickups(clock.NowMs())
	if walkingAt(rt, v, clock.NowMs()) {
		t.Fatal("the ended pickup walked the player after it stood")
	}
}

/*
================
TestKnockbackEndsAHeldPickup

A player who has not walked since entering is knocked down in place, clicks a
far drop and is pushed before standing. The push ends the held pickup too, and
a stop of an older walk does not.
================
*/
func TestKnockbackEndsAHeldPickup(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntime(t, 100000)
	key := simulation.WorldKey(testDivision, c.Name)
	hold := func() {
		drop := dropGoldBeside(rt, c, clock.NowMs(), lyingFarDrop)
		rt.HandleTargetInteract(testDivision, c, wire.TargetInteract{Gid: drop.Gid}.Encode())
	}
	knockPlayerDown(t, rt, c, clock.NowMs())
	if revision := rt.liveWorld(key, c, clock.NowMs()).GroundRevision(); revision != 0 {
		t.Fatalf("the player has a walk revision (%d), so this proves nothing", revision)
	}
	hold()
	released := 0
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) {
		if frame, ok := findFrame(frames, wire.OpActionState); ok && frame.Payload[1] == 0 {
			released++
		}
	}
	rt.RetireGroundApproach(testDivision, c.Name, 1)
	rt.retireGroundApproaches()
	if released != 0 || rt.actionQueueCount(testDivision, c.Name) != singleActionCount {
		t.Fatal("an older walk's stop ended the held pickup")
	}
	push := &playerDisplacement{pose: rt.liveSpawn(key, c, clock.NowMs()), untilMs: clock.NowMs() + knockbackHoldMs}
	push.pose.X += lyingNearDrop
	if _, _, ok := rt.commitPlayerDisplacementInDoor(testDivision, c, push); !ok {
		t.Fatal("the knockback did not commit")
	}
	rt.retireGroundApproaches()
	clock.Advance(lyingHoldMs * time.Millisecond)
	rt.advancePendingPickups(clock.NowMs())
	if released != 1 || rt.actionQueueCount(testDivision, c.Name) != 0 || walkingAt(rt, c, clock.NowMs()) {
		t.Fatalf("releases = %d, count = %d, walking = %v, want one release and a still player",
			released, rt.actionQueueCount(testDivision, c.Name), walkingAt(rt, c, clock.NowMs()))
	}
}

/*
================
TestLyingPlayerDoesNotPursue
================
*/
func TestLyingPlayerDoesNotPursue(t *testing.T) {
	rt, clock, a, v := newPvpPair(t)
	knockPlayerDown(t, rt, v, clock.NowMs())
	pursue := func() OpResult {
		now := clock.NowMs()
		from := rt.liveSpawn(simulation.WorldKey(testDivision, v.Name), v, now)
		goal := from
		goal.X += lyingFarDrop
		return rt.commitIntentMovement(v, v.Snapshot(), intentMovement{
			intent: basicAttackIntent{DivisionID: testDivision, CharacterName: v.Name, TargetGid: enterworld.ObjectIDForCharacter(a)},
			from:   from, target: goal, goal: goal, nowMs: now,
		}, rt.tickDoors())
	}
	if out := pursue(); len(out.Frames) != 0 || walkingAt(rt, v, clock.NowMs()) {
		t.Fatalf("a knocked-down player pursued: %+v", out.Frames)
	}
	clock.Advance(lyingHoldMs * time.Millisecond)
	if out := pursue(); len(out.Frames) == 0 || !walkingAt(rt, v, clock.NowMs()) {
		t.Fatal("the player did not pursue once standing")
	}
}
