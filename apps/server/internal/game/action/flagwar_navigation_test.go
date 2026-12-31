/*
===========================================================================
flagwar_navigation_test.go - Arena route and recovery tests
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/world/simulation"
	"testing"
)

/*
================
TestFlagWarExitBeforeFanOut
================
*/
func TestFlagWarExitBeforeFanOut(t *testing.T) {
	for side, exit := range []float64{1760, 160} {
		for i := range flagWarRoles {
			p := &flagWarParticipant{team: side, bot: &flagWarBot{post: i, waypoint: 1}, lastSpawn: flagWarPoint(exit, 200)}
			m := &flagWarMatch{}
			via := m.botGoal(p, nil)
			if via.at.Z != 200 || via.at.X != []float64{1500, 420}[side] {
				t.Fatalf("side %d cut the exit: %+v", side, via)
			}
			p.lastSpawn = via.at
			if next := m.botGoal(p, nil); next.at != flagWarCampPost(side, i) {
				t.Fatalf("missed post %d", i)
			}
		}
	}
}

/*
================
TestFlagWarBlockedChaseResumesAfterDetour
================
*/
func TestFlagWarBlockedChaseResumesAfterDetour(t *testing.T) {
	var s flagWarProgress
	at := flagWarPoint(1649, 170)
	goal := flagWarGoal{attack: 123, at: flagWarPoint(1300, 50)}
	for now := int64(0); now < 2400; now += 400 {
		if _, stuck := s.check(at, goal, now); stuck {
			t.Fatal("premature recovery")
		}
	}
	if _, stuck := s.check(at, goal, 2400); !stuck {
		t.Fatal("missed a stationary chase")
	}
	s.via = flagWarPoint(1500, 200)
	if step, stuck := s.check(at, goal, 2800); stuck || step.attack != 0 || step.at != s.via {
		t.Fatalf("expected a walk, got %+v", step)
	}
	if step, stuck := s.check(s.via, goal, 4400); stuck || step != goal {
		t.Fatal("did not resume chase")
	}
	for now := int64(5000); now < 15000; now += 400 {
		if _, stuck := s.check(goal.at, goal, now); stuck {
			t.Fatal("moving an actor already at its goal")
		}
	}
}

/*
================
TestFlagWarDetourRespectsBlockedWalks
================
*/
func TestFlagWarDetourRespectsBlockedWalks(t *testing.T) {
	rt, clock, c, _ := newPvpPair(t)
	at := flagWarPoint(1649, 170)
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.DefaultWorldState(at) }, func(w *simulation.WorldState) { w.Spawn = at; w.SpawnSet = true })
	goal, via := flagWarPoint(1300, 50), flagWarPoint(1500, 200)
	rt.PlanCompanionRoute = func(_, to simulation.Spawn) []simulation.Spawn { return []simulation.Spawn{at, to, via} }
	rt.ConstrainWalk = func(_ string, from simulation.Spawn, _ simulation.NavOwner, to simulation.Spawn) (simulation.Spawn, simulation.NavWalk, *simulation.MoveError) {
		if to != via {
			return from, simulation.NavWalk{}, nil
		}
		return to, simulation.NavWalk{}, nil
	}
	m := &flagWarMatch{division: testDivision}
	for i := 0; i < 2; i++ {
		if got := rt.flagWarDetour(m, c, goal, 1, clock.NowMs()); got != via {
			t.Fatalf("got %+v", got)
		}
		rt.PlanCompanionRoute = nil
	}
}

/*
================
TestFlagWarRetakeRally
================
*/
func TestFlagWarRetakeRally(t *testing.T) {
	for side := 0; side < 2; side++ {
		m := &flagWarMatch{participants: make(map[int64]*flagWarParticipant)}
		m.poles[2-side] = true
		m.keyTaken[0].Store(true)
		m.keyTaken[1].Store(true)
		alive := map[int64]bool{}
		rally := flagWarRally(side)
		for id := int64(1); id <= 5; id++ {
			m.order = append(m.order, id)
			alive[id] = true
			m.participants[id] = &flagWarParticipant{team: side, entered: true, hasPose: true, lastSpawn: rally, registrant: FlagWarRegistrant{CharacterID: id, Gid: uint32(id)}, bot: &flagWarBot{waypoint: 4}}
		}
		first, second, human, enemy, late := m.participants[1], m.participants[2], m.participants[3], m.participants[4], m.participants[5]
		human.bot = nil
		human.lastSpawn.X += 61
		enemy.team = 1 - side
		enemy.lastSpawn.X += 80
		alive[5] = false
		m.rallyRetakes(alive)
		if goal := m.botGoal(first, alive); goal.at != rally || goal.attack != 0 || second.bot.retaking {
			t.Fatalf("left with only two allies: %+v", goal)
		}
		enemy.lastSpawn = rally
		if m.botGoal(first, alive).attack != 4 {
			t.Fatal("failed to defend rally")
		}
		enemy.lastSpawn = flagWarPoleSpawns[2-side]
		human.lastSpawn = rally
		m.rallyRetakes(alive)
		for _, p := range []*flagWarParticipant{first, second} {
			if !p.bot.retaking || m.botGoal(p, alive).at == rally {
				t.Fatal("group did not depart together")
			}
		}
		alive[5] = true
		m.rallyRetakes(alive)
		if late.bot.retaking {
			t.Fatal("late bot counted departed group")
		}
		alive[1] = false
		human.lastSpawn = flagWarPoleSpawns[side+1]
		m.rallyRetakes(alive)
		if first.bot.retaking || !second.bot.retaking {
			t.Fatal("death should reset only the fallen bot")
		}
		m.poles[2-side] = false
		m.rallyRetakes(alive)
		if second.bot.retaking || m.botGoal(late, alive).at == rally {
			t.Fatal("rally persisted after flag removed")
		}
	}
}

/*
================
TestFlagWarPatrolAndRallyPositions
================
*/
func TestFlagWarPatrolAndRallyPositions(t *testing.T) {
	for side := 0; side < 2; side++ {
		m := &flagWarMatch{}
		m.keyTaken[side].Store(true)
		m.poles[2-side] = true
		for i := range flagWarRoles {
			b := &flagWarBot{post: i, lane: float64(2*i - 7), waypoint: 4}
			p := &flagWarParticipant{team: side, bot: b, registrant: FlagWarRegistrant{CharacterID: 1}, lastSpawn: flagWarRally(side)}
			goal := m.botGoal(p, nil)
			if goal.at == p.lastSpawn || simulation.WorldDistance2D(goal.at, p.lastSpawn) > flagWarRallyRadius {
				t.Fatalf("bad rally offset %+v", goal)
			}
			for now := int64(0); now < 120000; now += 13000 {
				at := b.patrolGoal(side, now).at
				if b.patrolGoal(side, now+400).at != at || simulation.WorldDistance2D(at, flagWarPoleSpawns[side+1]) > 250 || simulation.WorldDistance2D(at, flagWarGuardPost(side, i)) > 29 {
					t.Fatalf("invalid patrol %+v", at)
				}
			}
		}
	}
}

/*
================
TestFlagWarCastStopsAtLivePosition
================
*/
func TestFlagWarCastStopsAtLivePosition(t *testing.T) {
	rt, clock, c, _ := newPvpPair(t)
	rt.CastFinishesWalk = true
	c.RuntimeOnly = true
	now := clock.NowMs()
	key := simulation.WorldKey(testDivision, c.Name)
	from, to := flagWarPoint(1100, -340), flagWarPoint(1200, -340)
	w := rt.Worlds.Update(key, func() simulation.WorldState { return simulation.DefaultWorldState(from) }, func(w *simulation.WorldState) {
		w.Spawn = to
		w.MoveSegment = &simulation.MoveSegment{Ground: true, From: from, StartedAtMs: now - 600, ArrivesAtMs: now + 400}
	})
	at := w.LiveSpawnAt(now)
	if at.X != 1160 {
		t.Fatalf("invalid midway pose %+v", at)
	}
	if _, ok := rt.enterBasicAttackRange(c, c.Snapshot(), key, flagWarPoint(1230, -340), now, rt.handlerDoors()); !ok {
		t.Fatal("failed to stop")
	}
	if got := rt.LiveSpawnFor(testDivision, c); got.X != at.X || got.Z != at.Z {
		t.Fatalf("bot skipped from %+v to %+v", at, got)
	}
}
