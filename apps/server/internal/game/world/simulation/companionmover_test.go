/*
===========================================================================

companionmover_test.go - every mover transition keeps the pose

The stale-anchor bugs of PR #3464 were all one shape: an owner change
that did not carry the pose across. Each case here walks a companion
somewhere first, applies one transition, and asserts where it stands
after: in place for a stop, a displacement's target for a knockback,
the named pose for an explicit placement, nowhere after a release. The
last test holds the area skills' quick distance test (CanReach) to the
pose it stands for.

===========================================================================
*/
package simulation

import (
	"math"
	"math/rand"
	"testing"

	worldgeom "opensro.online/server/internal/game/world"
)

const (
	moverGID = uint32(77)
	// reachWalks is how many random walks the CanReach test tries, and
	// reachProbes how many moments and centres it asks of each.
	reachWalks, reachProbes = 2000, 20
	// reachWalkMs is how long each walk lasts.
	reachWalkMs = 4000
)

/*
================
walkedMover

A mover placed at the origin whose follower walked toward x=500 for
two seconds; returns it and the pose it reached.
================
*/
func walkedMover(t *testing.T) (*CompanionMover, Spawn) {
	t.Helper()
	var m CompanionMover
	start := Spawn{RegionID: 0x62a8, X: 100, Z: 100}
	open := func(_, to Spawn) (Spawn, *MoveError) { return to, nil }
	m.Place(moverGID, start).Advance(Spawn{RegionID: 0x62a8, X: 600, Z: 100}, 50, 1_000, open)
	reached, ok := m.Pose(moverGID, 3_000)
	if !ok || reached.X <= start.X {
		t.Fatalf("the follower never walked: %+v %v", reached, ok)
	}
	return &m, reached
}

/*
================
TestCompanionMoverTransitionsKeepThePose
================
*/
func TestCompanionMoverTransitionsKeepThePose(t *testing.T) {
	knock := Spawn{RegionID: 0x62a8, X: 50, Z: 50}
	named := Spawn{RegionID: 0x62a9, X: 900, Z: 900}
	for _, tc := range []struct {
		name  string
		apply func(m *CompanionMover)
		want  func(reached Spawn) (Spawn, bool)
	}{
		{"stop in place parks where it walked", func(m *CompanionMover) { m.StopInPlace(3_000) },
			func(reached Spawn) (Spawn, bool) { return reached, true }},
		{"a second stop keeps the parked pose", func(m *CompanionMover) { m.StopInPlace(3_000); m.StopInPlace(9_000) },
			func(reached Spawn) (Spawn, bool) { return reached, true }},
		{"following again sets out from where it stood", func(m *CompanionMover) {
			m.StopInPlace(3_000)
			pose, _ := m.Pose(moverGID, 3_000)
			m.FollowFrom(moverGID, pose)
		}, func(reached Spawn) (Spawn, bool) { return reached, true }},
		{"a knockback on the follower lands at its target", func(m *CompanionMover) { m.Displace(knock, 3_000) },
			func(Spawn) (Spawn, bool) { return knock, true }},
		{"a knockback while parked lands at its target", func(m *CompanionMover) { m.StopInPlace(3_000); m.Displace(knock, 3_000) },
			func(Spawn) (Spawn, bool) { return knock, true }},
		{"an explicit park names the pose", func(m *CompanionMover) { m.Park(moverGID, named) },
			func(Spawn) (Spawn, bool) { return named, true }},
		{"a placement names the pose", func(m *CompanionMover) { m.Place(moverGID, named) },
			func(Spawn) (Spawn, bool) { return named, true }},
		{"a release keeps no pose", func(m *CompanionMover) { m.Release() },
			func(Spawn) (Spawn, bool) { return Spawn{}, false }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m, reached := walkedMover(t)
			tc.apply(m)
			want, placed := tc.want(reached)
			got, ok := m.Pose(moverGID, 3_000)
			if ok != placed || got != want {
				t.Fatalf("pose %+v (%v), want %+v (%v)", got, ok, want, placed)
			}
			if world, ok := m.World(moverGID); ok != placed || (ok && world.LiveSpawnAt(3_000) != want) {
				t.Fatalf("world %+v (%v) disagrees with the pose %+v", world, ok, want)
			}
		})
	}
}

/*
================
TestCompanionMoverAnswersOnlyItsCompanion

A mover holds one companion's pose: another gid reads nothing, so a
caller never takes a stale sibling's pose for its own.
================
*/
func TestCompanionMoverAnswersOnlyItsCompanion(t *testing.T) {
	m, _ := walkedMover(t)
	if _, ok := m.Pose(moverGID+1, 3_000); ok || m.Follower(moverGID+1) != nil {
		t.Fatal("a mover answered for another companion")
	}
	m.StopInPlace(3_000)
	if _, ok := m.World(moverGID + 1); ok {
		t.Fatal("a parked mover answered for another companion")
	}
}

/*
================
randomSpawn

A place in one of nine neighbouring outdoor regions, or now and then in a
dungeon.
================
*/
func randomSpawn(random *rand.Rand) Spawn {
	region := worldgeom.RegionIDForSectors(0xa7+random.Intn(3), 0x61+random.Intn(3))
	if random.Intn(8) == 0 {
		region = worldgeom.DungeonRegionID(uint16(1 + random.Intn(2)))
	}
	return Spawn{RegionID: region, X: random.Float64() * worldgeom.OutdoorRegionSize, Y: random.Float64() * 50,
		Z: random.Float64() * worldgeom.OutdoorRegionSize}
}

/*
================
TestCanReachNeverDropsACompanionInReach

Whatever a companion's walk, wherever the centre and at any moment, a pose
within reach was announced by CanReach. It must also drop most of the far
ones, or it saves nothing.
================
*/
func TestCanReachNeverDropsACompanionInReach(t *testing.T) {
	random := rand.New(rand.NewSource(4587))
	inReach, far, dropped := 0, 0, 0
	for range reachWalks {
		var m CompanionMover
		from, goal := randomSpawn(random), randomSpawn(random)
		if random.Intn(3) == 0 {
			m.Park(moverGID, goal)
		} else {
			follower := m.Place(moverGID, from)
			follower.world.Spawn = goal
			follower.world.MoveSegment = &MoveSegment{From: from, StartedAtMs: 1, ArrivesAtMs: 1 + reachWalkMs}
		}
		for range reachProbes {
			now := int64(random.Intn(reachWalkMs + 1000))
			pose, _ := m.Pose(moverGID, now)
			center, reach := randomSpawn(random), 20+random.Float64()*900
			edge := random.Intn(2) == 0
			if edge {
				// Just inside or outside the reach, along one axis.
				center = pose
				center.X += (reach + random.Float64()*0.02 - 0.01) * float64(1-2*random.Intn(2))
			}
			near := worldgeom.SamePlane(pose.RegionID, center.RegionID) &&
				math.Hypot(WorldDistance2D(center, pose), pose.Y-center.Y) <= reach
			can := m.CanReach(moverGID, center, reach)
			if near && !can {
				t.Fatalf("walk %+v to %+v stands at %+v, within %.2f of %+v, and CanReach dropped it", from, goal, pose, reach, center)
			}
			if near {
				inReach++
			}
			if near || edge {
				continue
			}
			far++
			if !can {
				dropped++
			}
		}
	}
	if inReach < reachWalks || dropped*3 < far*2 {
		t.Fatalf("%d poses in reach, %d of %d far ones dropped: the test or the shortcut is empty", inReach, dropped, far)
	}
	var m CompanionMover
	if m.CanReach(moverGID, Spawn{RegionID: 0x62a8}, 100) {
		t.Fatal("a mover with no pose is in reach of something")
	}
	m.Park(moverGID, Spawn{RegionID: 0x62a8})
	if m.CanReach(moverGID+1, Spawn{RegionID: 0x62a8}, 100) {
		t.Fatal("a mover answers for a companion it does not hold")
	}
	grounded := WorldState{Spawn: Spawn{RegionID: 0x61a7}, Ground: &GroundWalkState{}}
	if !grounded.canStandWithin(Spawn{RegionID: 0x64aa}, 100) {
		t.Fatal("a ground walk, which need not run straight, was judged by its ends")
	}
}
