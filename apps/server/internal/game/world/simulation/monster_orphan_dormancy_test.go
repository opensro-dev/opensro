/*
===========================================================================

monster_orphan_dormancy_test.go - minions a dead unique leaves behind

A killed unique's minions stay in the world. They must sleep where no
player is near, or every kill adds its wave to each tick until the next
restart (#4587). A living unique's minions must stay awake to follow it.

===========================================================================
*/

package simulation

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

const (
	orphanDivision = "summon"
	orphanStepMs   = 100
	// orphanSettleMs is far past the idle and wander deadlines, the
	// activity cadence and the region's sleep grace together.
	orphanSettleMs = 5 * 60 * 1000
	// orphanSeed and orphanStride make the fixture's draws cover the
	// unit range in a fixed order.
	orphanSeed   = 0.37
	orphanStride = 0.618
	// orphanBenchChildren is about the crowd a day and a half of unique
	// kills had left on the live world.
	orphanBenchChildren = 2000
)

/*
================
orphanFixture

A unique with a wave of children beside it, dormancy on, and a leg to
drive them.
================
*/
func orphanFixture(t testing.TB, children uint32) (*MonsterMoverOps, monster.Instance, []monster.Instance, *int64) {
	t.Helper()
	s, parent, wave, ranges, now := summonFixture(t)
	s.EnableRegionDormancy()
	draw := orphanSeed
	random := func() float64 {
		draw += orphanStride
		draw -= float64(int(draw))
		return draw
	}
	s.SetRandomSource(random)
	var born []monster.Instance
	for uint32(len(born)) < children {
		count := min(children-uint32(len(born)), 50)
		wave.Entries[0].Minimum, wave.Entries[0].Maximum = count, count
		more, ok := s.CommitSummon(orphanDivision, parent, wave, *now, *now, ranges)
		if !ok || len(more) == 0 {
			t.Fatal("summon refused")
		}
		born = append(born, more...)
		// The next wave casts from the row the last one left, hurt anew.
		hurt := parent.DamageSinceSummon
		parent, _ = s.Get(orphanDivision, parent.Gid)
		parent.DamageSinceSummon = hurt
		s.mu.Lock()
		s.division(orphanDivision).instances.set(parent.Gid, parent)
		s.mu.Unlock()
	}
	return &MonsterMoverOps{Monsters: s, TacticsFor: fixedTactics(passiveTactics()), Rand: random}, parent, born, now
}

/*
================
runOrphanLegs
================
*/
func runOrphanLegs(ops *MonsterMoverOps, now *int64, spanMs int64) {
	for end := *now + spanMs; *now < end; {
		*now += orphanStepMs
		ops.RunMonsterLeg(*now, nil, &fakePusher{})
	}
}

/*
================
orphansAsleep
================
*/
func orphansAsleep(s *MonsterState, children []monster.Instance) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	asleep := 0
	for _, child := range children {
		if _, ok := s.division(orphanDivision).dormant[child.Gid]; ok {
			asleep++
		}
	}
	return asleep
}

/*
================
TestMinionsSleepOnlyOnceTheirSummonerIsDead
================
*/
func TestMinionsSleepOnlyOnceTheirSummonerIsDead(t *testing.T) {
	for _, killed := range []bool{false, true} {
		t.Run(fmt.Sprintf("killed=%v", killed), func(t *testing.T) {
			ops, parent, children, now := orphanFixture(t, 6)
			want := 0
			if killed {
				ops.Monsters.ApplyDamage(orphanDivision, parent.Gid, parent.CurrentHP)
				want = len(children)
			}
			runOrphanLegs(ops, now, orphanSettleMs)
			if got := orphansAsleep(ops.Monsters, children); got != want {
				t.Fatalf("%d of %d minions asleep, want %d", got, len(children), want)
			}
		})
	}
}

/*
================
TestWokenOrphanKeepsItsBinding

Sleep is not an unbind: the woken minion is still a summoned monster of
its dead summoner, which is what its acquisition reads.
================
*/
func TestWokenOrphanKeepsItsBinding(t *testing.T) {
	ops, parent, children, now := orphanFixture(t, 6)
	ops.Monsters.ApplyDamage(orphanDivision, parent.Gid, parent.CurrentHP)
	runOrphanLegs(ops, now, orphanSettleMs)
	before, _ := ops.Monsters.Mover(orphanDivision, children[0].Gid)
	player := playerSessionAt(1, before.Pose.X, before.Pose.Z)
	player.DivisionID = orphanDivision
	player.World.Spawn.RegionID = before.Pose.RegionID
	*now += orphanStepMs
	ops.RunMonsterLeg(*now, []SessionSnapshot{player}, &fakePusher{})
	if got := orphansAsleep(ops.Monsters, children); got != 0 {
		t.Fatalf("%d minions slept beside a player", got)
	}
	for _, child := range children {
		mover, ok := ops.Monsters.Mover(orphanDivision, child.Gid)
		if !ok || mover.ControlMode() != monster.ControlSummoned || mover.ControllerGID() != parent.Gid {
			t.Fatalf("minion %d woke with control %d of %d", child.Gid, mover.ControlMode(), mover.ControllerGID())
		}
	}
}

/*
================
BenchmarkOrphanedMinions

One leg over the minions of killed uniques, with nobody near.
================
*/
func BenchmarkOrphanedMinions(b *testing.B) {
	ops, parent, _, now := orphanFixture(b, orphanBenchChildren)
	ops.Monsters.ApplyDamage(orphanDivision, parent.Gid, parent.CurrentHP)
	runOrphanLegs(ops, now, orphanSettleMs)
	b.ResetTimer()
	for b.Loop() {
		*now += orphanStepMs
		ops.RunMonsterLeg(*now, nil, &fakePusher{})
	}
}
