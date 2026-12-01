/*
===========================================================================

monster_leg_gate_test.go - the leg plans each actor against its own world

The doorway rule is per population. A leg whose actors stand in two
populations must hand each planner its own instance world; the bug this
guards was a single per-ops world field. Both the serial and the pooled
leg are exercised, with each population's "gate" admitting or refusing
the leg's plan (the action rule is replaced by a synthetic answer that
depends only on the world).

===========================================================================
*/
package action

import (
	"fmt"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const gateLegRegion uint16 = 17479

/*
================
gateLegPusher

Discards every frame: the leg test reads mover state, not the wire.
================
*/
type gateLegPusher struct{}

func (gateLegPusher) PushToSession(string, []simulation.Frame)          {}
func (gateLegPusher) PushToDivision(string, []simulation.Frame, string) {}

/*
================
seedGateLegMonsters

Two monsters in each of two populations of one division: the open world
(INS_DEFAULT) and the Jangan fortress world. Each nest stands at the
Jangan doorway region, so both populations plan over the same geometry.
================
*/
func seedGateLegMonsters(t *testing.T, now int64) (*simulation.MonsterState, instance.Lease, instance.Lease) {
	t.Helper()
	var fortress instance.Definition
	for _, definition := range instance.Shipped() {
		if definition.CodeName == "INS_FORT_JA" {
			fortress = definition
		}
	}
	if fortress.ID == 0 {
		t.Fatal("INS_FORT_JA is not a shipped world")
	}
	const ref = 1933
	refs := map[uint32]monster.MonsterRef{
		ref: {RefObjID: ref, TidWord: 0x00C6, Codename: "MOB_CH_TEST", WalkSpeed: 8, RunSpeed: 22,
			ScaleDenom: 100, BodyRadius: 6, MaxHP: 54},
	}
	point := func(x, z float64) monster.SpawnPoint {
		return monster.SpawnPoint{RefObjID: ref, RegionID: gateLegRegion, X: x, Y: 20, Z: z}
	}
	nests := []monster.NestRow{
		{WorldCode: "", SpawnPoint: point(1000, 1000), PolicyPinned: true, MaxCount: 1},
		{WorldCode: "", SpawnPoint: point(1010, 1000), PolicyPinned: true, MaxCount: 1},
		{WorldCode: fortress.CodeName, SpawnPoint: point(1000, 1010), PolicyPinned: true, MaxCount: 1},
		{WorldCode: fortress.CodeName, SpawnPoint: point(1010, 1010), PolicyPinned: true, MaxCount: 1},
	}
	state := simulation.NewMonsterState(monster.TemplateFromParts(refs, nests))
	state.SetTimeSource(func() time.Time { return time.UnixMilli(now) })
	state.StartDivision(testDivision)
	state.AdvancePopulation(now)
	open, ok := state.PopulationLease(testDivision, instance.Pack(1, 1))
	if !ok {
		t.Fatal("open world population missing")
	}
	fortressLease, ok := state.PopulationLease(testDivision, instance.Pack(fortress.ID, 1))
	if !ok {
		t.Fatal("fortress world population missing")
	}
	for _, lease := range []instance.Lease{open, fortressLease} {
		instances := state.PopulationInstances(testDivision, lease, []uint16{gateLegRegion})
		if len(instances) != 2 {
			t.Fatalf("population %08x spawned %d monsters, want 2", uint32(lease.ID), len(instances))
		}
		for _, actor := range instances {
			mover, live := state.Mover(testDivision, actor.Gid)
			if !live {
				t.Fatalf("monster %d has no mover", actor.Gid)
			}
			if err := mover.Transition(monster.MoverEventSpawnHoldElapsed, 0); err != nil {
				t.Fatalf("seed monster %d: %v", actor.Gid, err)
			}
			mover.BehaviorDeadlineMs = 0
			mover.Pose.Heading = 49151
			mover.Activity = monster.ActivityCadence{Interval: 1000, LastCheck: uint32(now)}
			if !state.CommitMover(testDivision, actor.Gid, mover) {
				t.Fatalf("commit seeded mover %d", actor.Gid)
			}
		}
	}
	return state, open, fortressLease
}

/*
================
TestMonsterLegPlansAgainstItsOwnWorld

The fortress population's gate is "shut": its plans stop at the start.
The open world's plans reach their goal. Each monster's last mover must
match its own population, serially and on the leg worker pool.
================
*/
func TestMonsterLegPlansAgainstItsOwnWorld(t *testing.T) {
	for _, workers := range []int{0, 2} {
		t.Run(fmt.Sprintf("workers-%d", workers), func(t *testing.T) {
			now := int64(1_000_000)
			state, open, fortress := seedGateLegMonsters(t, now)
			seen := map[instance.ID]int{}
			ops := &simulation.MonsterMoverOps{
				Monsters:   state,
				LegWorkers: workers,
				Rand:       func() float64 { return 0.5 },
				TacticsFor: func(*monster.Instance) monster.Tactics {
					return monster.Tactics{SightRange: 115, ChaseLeash: 500, WanderProbeDistance: 30}
				},
				PlanPathFromWorld: func(world instance.ID, from monster.Pose, owner simulation.NavOwner, goal monster.Pose) *monster.NavigationPath {
					seen[world]++
					rest := goal
					if world == fortress.ID {
						// The fortress gate is shut: the plan cannot leave
						// the start.
						rest = from
					}
					return monster.NewNavigationPath(from, goal, rest, 0, func(_ float64, p monster.Pose) (float64, bool) {
						return p.Y, true
					})
				},
			}
			for leg := 0; leg < 30; leg++ {
				now += 100
				ops.RunMonsterLeg(now, nil, gateLegPusher{})
				for _, actor := range state.PopulationInstances(testDivision, fortress, []uint16{gateLegRegion}) {
					mover, live := state.Mover(testDivision, actor.Gid)
					if !live {
						t.Fatalf("monster %d has no mover", actor.Gid)
					}
					if mover.To != (monster.Pose{}) {
						t.Fatalf("fortress-closed monster %d planned through its shut gate: %+v", actor.Gid, mover.To)
					}
				}
			}
			if seen[open.ID] == 0 || seen[fortress.ID] == 0 {
				t.Fatalf("plans by world %v, want both %08x and %08x", seen, uint32(open.ID), uint32(fortress.ID))
			}
			// The open world's monsters plan a destination; the shut
			// population never does (every sample above checked that).
			planned := false
			for _, actor := range state.PopulationInstances(testDivision, open, []uint16{gateLegRegion}) {
				if mover, live := state.Mover(testDivision, actor.Gid); live && mover.To != (monster.Pose{}) {
					planned = true
				}
			}
			if !planned {
				t.Fatal("no open-world monster ever planned a destination")
			}
		})
	}
}
