/*
===========================================================================

questmonster_floor_test.go - an arena monster that keeps its floor

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	floorTestCode   = "MOB_QT_EU_SOLDIER_02_1"
	floorTestDeckY  = 90.0
	floorTestLowY   = 80.0
	floorTestRimX   = 1050.0
	floorTestCentre = 1000.0
)

/*
================
floorTestSpawn

One keep-floor spawn on a deck that ends at floorTestRimX, with the ground
ten units below beyond it. draws are the angle and radius rolls.
================
*/
func floorTestSpawn(t *testing.T, draws []float64) (*MonsterState, monster.Instance) {
	t.Helper()
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: floorTestCode, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	}, nil))
	state.clock = func() time.Time { return time.UnixMilli(1000) }
	next := 0
	state.SetRandomSource(func() float64 {
		value := draws[next%len(draws)]
		next++
		return value
	})
	height := func(x float64) float64 {
		if x > floorTestRimX {
			return floorTestLowY
		}
		return floorTestDeckY
	}
	state.SetSpawnGroundResolver(func(_ uint16, x, _, _ float64) (float64, bool) { return height(x), true })
	state.SetSpawnCollisionTest(func(from, to Spawn) MonsterSpawnMove {
		if height(from.X) == height(to.X) {
			return MonsterSpawnMove{Rest: to}
		}
		rest := to
		rest.X, rest.Y = floorTestRimX+0.01, floorTestLowY
		return MonsterSpawnMove{Result: monster.NavResultClipped, Rest: rest}
	})
	state.StartDivision("arena")
	lease, _ := state.PopulationLease("arena", instance.Pack(1, 1))
	if !state.SpawnQuestMonster(QuestMonsterSpawn{Division: "arena", Population: lease, Codename: floorTestCode,
		Position: Spawn{RegionID: 0x57b6, X: floorTestCentre, Y: 91, Z: 704}, FixedPosition: true, NowMs: 1000,
		RadiusMin: 90, RadiusSpan: 10, KeepFloor: true}) {
		t.Fatal("the spawn failed")
	}
	return state, state.MaterializedInstances("arena")[0]
}

/*
================
TestKeepFloorSpawnLandsOnTheFloor

A draw below the deck is drawn again; when every draw is below it the
monster lands on the centre.
================
*/
func TestKeepFloorSpawnLandsOnTheFloor(t *testing.T) {
	// Angle 0 is east, past the rim. Angle 0.5 is west, on the deck.
	if _, actor := floorTestSpawn(t, []float64{0, 0, 0.5, 0, 0.5, 0}); actor.Spawn.X >= floorTestCentre || actor.Spawn.Y != floorTestDeckY {
		t.Fatalf("landed at %+v, want west on the deck", actor.Spawn)
	}
	if _, actor := floorTestSpawn(t, []float64{0}); actor.Spawn.X != floorTestCentre || actor.Spawn.Y != floorTestDeckY {
		t.Fatalf("landed at %+v, want the centre", actor.Spawn)
	}
}

/*
================
TestKeepFloorHoldsAPushAtTheRim

A push that would end below the deck leaves the monster where it stood; a
push along the deck still moves it.
================
*/
func TestKeepFloorHoldsAPushAtTheRim(t *testing.T) {
	for _, tc := range []struct {
		name string
		push float64
		held bool
	}{{"past the rim", 200, true}, {"along the deck", 30, false}} {
		t.Run(tc.name, func(t *testing.T) {
			state, actor := floorTestSpawn(t, []float64{0.5, 0})
			before, _ := state.Mover("arena", actor.Gid)
			live := before.LivePoseAt(1000, nil)
			pushed := live
			pushed.X += tc.push
			state.ApplyDamageSequence("arena", actor.Gid, actor.CurrentHP, []MonsterDamagePlan{{GID: actor.Gid, Damage: 1,
				Knockback: &MonsterKnockdownPlan{Pose: pushed, UntilMs: 3000}}})
			after, _ := state.Mover("arena", actor.Gid)
			want := pushed.X
			if tc.held {
				want = live.X
			}
			if after.Pose.X != want || after.Pose.Y != floorTestDeckY {
				t.Fatalf("stands at %+v, want x %.1f on the deck", after.Pose, want)
			}
		})
	}
}

/*
================
TestKeepFloorHoldsAWalkOffTheRim

A leg whose rest is below the deck is not walked. The same leg moves an
ordinary monster, and one already below is free to walk.
================
*/
func TestKeepFloorHoldsAWalkOffTheRim(t *testing.T) {
	deck := monster.Pose{RegionID: 0x57b6, X: 1000, Y: floorTestDeckY, Z: 704}
	low := monster.Pose{RegionID: 0x57b6, X: 1060, Y: floorTestLowY, Z: 704}
	below := monster.Pose{RegionID: 0x57b6, X: 1100, Y: floorTestLowY, Z: 704}
	ops := &MonsterMoverOps{PlanPath: func(from, goal monster.Pose) *monster.NavigationPath {
		return monster.NewNavigationPath(from, goal, goal, 0, func(_ float64, p monster.Pose) (float64, bool) { return p.Y, true })
	}}
	for _, tc := range []struct {
		name     string
		keeps    bool
		from, to monster.Pose
		walks    bool
	}{
		{"held on the deck", true, deck, low, false},
		{"ordinary monster", false, deck, low, true},
		{"already below", true, low, below, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			actor := monster.Instance{Gid: 7, KeepsFloor: tc.keeps, Spawn: monster.SpawnPoint{Y: floorTestDeckY}}
			mover := monster.NewSpawnMover(actor, 1000)
			mustMoverTransition(&mover, monster.MoverEventSpawnHoldElapsed, 0)
			mover.Pose = tc.from
			next, _ := ops.planDirectSegment(&actor, mover, tc.to, 20, 0, 1000)
			if next.InFlight(1100) != tc.walks {
				t.Fatalf("walking %v, want %v (%+v)", next.InFlight(1100), tc.walks, next)
			}
		})
	}
}
