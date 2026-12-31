package simulation

import "testing"

func deckOwner(cell int32) NavOwner {
	return NavOwner{Kind: NavOwnerObject, Object: NavObjectCell{Surface: 0x5B87, Object: 3, Mesh: 0, Cell: cell}}
}

// The retained owner is valid only for the exact position it was resolved
// for: any writer that relocates without walking falls back to the native
// teleport rule instead of carrying a stale cell.
func TestGoalOwnerSelfInvalidatesOnRelocation(t *testing.T) {
	w := WorldState{Spawn: Spawn{RegionID: 0x5B87, X: 1122, Y: 243.99, Z: 1330}}
	w.SetGoalOwner(deckOwner(7))
	if w.GoalOwner() != deckOwner(7) {
		t.Fatal("owner not retained")
	}
	w.Spawn.Angle = 1234
	if w.GoalOwner() != deckOwner(7) {
		t.Fatal("facing is not part of a nav position")
	}
	w.Spawn.X = 1500 // e.g. a warp writing Spawn directly
	if w.GoalOwner().Resolved() {
		t.Fatal("a relocated position must not keep the old cell")
	}
}

// A walked segment answers the owner at the live fraction, and settling or
// turning mid-walk keeps the owner under the walker.
func TestLiveOwnerFollowsWalkedSpansAndSettles(t *testing.T) {
	w := WorldState{Spawn: Spawn{RegionID: 0x5B87, X: 1122, Y: 243.99, Z: 1330}}
	from := w.Spawn
	w.Spawn = Spawn{RegionID: 0x5B87, X: 1122, Y: 243.99, Z: 1130}
	w.MoveSegment = &MoveSegment{From: from, StartedAtMs: 1000, ArrivesAtMs: 2000}
	w.CommitWalk([]NavOwnerSpan{{From: 0, To: .5, Owner: deckOwner(1)}, {From: .5, To: 1, Owner: deckOwner(2)}}, deckOwner(2))

	if got := w.LiveOwnerAt(1250); got != deckOwner(1) {
		t.Fatalf("owner at t=.25 = %+v", got)
	}
	if got := w.LiveOwnerAt(1750); got != deckOwner(2) {
		t.Fatalf("owner at t=.75 = %+v", got)
	}
	if got := w.LiveOwnerAt(3000); got != deckOwner(2) {
		t.Fatalf("settled owner = %+v", got)
	}

	stopped := w
	stopped.SettleLive(1250)
	if stopped.MoveSegment != nil || stopped.GoalOwner() != deckOwner(1) {
		t.Fatalf("settle lost the live owner: %+v", stopped.GoalOwner())
	}

	turned := w
	result := ApplyMove(&turned, 1, MovementRequest{Mode: MovementAckAngularMode, HeadingWord: 99}, RunMode, 1750)
	if result.Segment != nil || turned.GoalOwner() != deckOwner(2) || turned.Spawn.Angle != 99 {
		t.Fatalf("turn lost the owner: %+v %+v", turned.GoalOwner(), turned.Spawn)
	}

	// A new ground move without CommitWalk has no spans: unresolved, never
	// the previous segment's owners.
	moved := w
	ApplyMove(&moved, 1, MovementRequest{Mode: MovementAckDestinationMode, RegionID: 0x5B87, X: 1200, Y: 244, Z: 1200}, RunMode, 1250)
	if moved.LiveOwnerAt(1300).Resolved() || moved.GoalOwner().Resolved() {
		t.Fatal("an uncommitted walk must not inherit stale ownership")
	}
}

// A speed change mid-walk re-paces the rest of the chord from the live
// point. The walker has not moved, so it keeps its cell and still reaches
// the cells ahead: a dropped owner makes the next stop or click re-pick the
// surface by nearest height from the interpolated Y, which can choose a
// closed object's deck buried under the ground (#6448).
func TestSpeedChangeMidWalkKeepsTheWalkedOwners(t *testing.T) {
	w := WorldState{Spawn: Spawn{RegionID: 0x5B87, X: 1122, Y: 243.99, Z: 1330}}
	from := w.Spawn
	w.Spawn = Spawn{RegionID: 0x5B87, X: 1122, Y: 243.99, Z: 1130}
	w.MoveSegment = w.TravelSegment(from, w.Spawn, RunMode, 1000)
	w.CommitWalk([]NavOwnerSpan{{From: 0, To: .5, Owner: TerrainOwner()}, {From: .5, To: 1, Owner: deckOwner(2)}}, deckOwner(2))
	quarter := w.MoveSegment.StartedAtMs + (w.MoveSegment.ArrivesAtMs-w.MoveSegment.StartedAtMs)/4

	walk, run := w.MovementSpeeds()
	if !w.UpdateMovementSpeeds(walk, run*2, quarter) {
		t.Fatal("speed change not applied")
	}
	if got := w.LiveOwnerAt(quarter); got != TerrainOwner() {
		t.Fatalf("owner right after the speed change = %+v, want terrain", got)
	}
	segment := w.MoveSegment
	// The old chord's halfway mark is a third of the way along the rest.
	third := segment.StartedAtMs + (segment.ArrivesAtMs-segment.StartedAtMs)/3
	if got := w.LiveOwnerAt(third - 1); got != TerrainOwner() {
		t.Fatalf("owner before the old halfway mark = %+v", got)
	}
	if got := w.LiveOwnerAt(third + 2); got != deckOwner(2) {
		t.Fatalf("owner past the old halfway mark = %+v", got)
	}
	if got := w.LiveOwnerAt(segment.ArrivesAtMs); got != deckOwner(2) {
		t.Fatalf("settled owner = %+v", got)
	}

	stopped := w
	stopped.SettleLive(quarter + 1)
	if stopped.GoalOwner() != TerrainOwner() {
		t.Fatalf("a stop after the speed change lost the owner: %+v", stopped.GoalOwner())
	}
}
