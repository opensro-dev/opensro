/*
===========================================================================

tomb_camp_refill_test.go - the reported Ch'in Tomb camp refills (or not)

#5162 (BR-261128-0445-A58A): a player cleared a camp on Floor 3
(region 0x8005) and it stopped refilling while he stood in it. The
camp is two nests (caps 24 and 12, authored respawn delays 80-160 s)
in one ordinary hive. On the authored delays a cleared camp returns
about one monster per nest per two minutes - an empty camp for as
long as anyone watches. Under the shard's fast cave respawn window
(SRO_JANGAN_CAVE_RESPAWN, port-only, #2719) the same nests draw 1-3 s
and the camp stands again in about a minute. This test runs the
reported spot on the shipped floor data with the production spawn
geometry under both states, so the window's effect on the exact
reported camp cannot silently regress.

===========================================================================
*/

package movement

import (
	"math"
	"math/rand"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

const (
	// campReportX and campReportZ are the report's position on
	// Floor 3; the camp's nests anchor about 320-380 units away.
	campReportX = -3797.28
	campReportZ = -19622.47
	// campAnchorReach: the two reported nests anchor within this of
	// the report position; every other Floor 3 nest is 2,300+ away.
	campAnchorReach = 450.0
	// campSlots: the camp's standing population, caps 24 + 12.
	campSlots = 36
	// campRefillBound: a cleared camp under the window stands again
	// well inside this (measured about 70 s; one spawn per 1-3 s
	// interval per nest).
	campRefillBound = 120 * time.Second
	// campRefillMin is the least of the camp that must stand at the
	// bound (a few may sit mid-interval at the sample instant).
	campRefillMin = 30
	// campAuthoredBound: on the authored 80-160 s delays the same
	// wait returns one or two monsters per nest at most.
	campAuthoredBound = 180 * time.Second
	campAuthoredMax   = 8
	campStep          = 100 * time.Millisecond
)

/*
================
campAnchors

The nest anchors of the reported camp: the shipped Floor 3 nests
within campAnchorReach of the report position.
================
*/
func campAnchors(template monster.Template) map[[2]float64]bool {
	anchors := map[[2]float64]bool{}
	for _, nest := range template.Nests {
		if nest.RegionID != tombFloor3Region {
			continue
		}
		if math.Hypot(nest.X-campReportX, nest.Z-campReportZ) < campAnchorReach {
			anchors[[2]float64{nest.X, nest.Z}] = true
		}
	}
	return anchors
}

/*
================
campStanding

How many of the camp nests' monsters stand, and every camp gid.
================
*/
func campStanding(s *simulation.MonsterState, anchors map[[2]float64]bool) (int, []uint32) {
	standing := 0
	var gids []uint32
	for _, instance := range s.MaterializedInstances("tomb") {
		if anchors[[2]float64{instance.Nest.X, instance.Nest.Z}] {
			standing++
			gids = append(gids, instance.Gid)
		}
	}
	return standing, gids
}

/*
================
campAdvance

Advances the population over duration in campStep steps.
================
*/
func campAdvance(s *simulation.MonsterState, now *time.Time, duration time.Duration) {
	deadline := now.Add(duration)
	for now.Before(deadline) {
		s.AdvancePopulation(s.CurrentTimeMillis())
		*now = now.Add(campStep)
	}
}

/*
================
TestTombFloor3CampRefillsWithCaveWindow

Fill Floor 3, clear the reported camp outright, and time its return
under the fast cave window; then clear it again on the authored
delays and show it cannot come back - the two states of #5162 on the
reported spot itself.
================
*/
func TestTombFloor3CampRefillsWithCaveWindow(t *testing.T) {
	tier.Long(t, "the reported Floor 3 camp refills under the fast cave window")
	shipped, _ := floorTemplate(t, tombFloor3Region, false)
	anchors := campAnchors(shipped)
	if len(anchors) != 2 {
		t.Fatalf("the reported camp has %d nests, want 2", len(anchors))
	}
	t.Setenv(simulation.EnvJanganCaveRespawn, "on")
	v := NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	s := simulation.NewMonsterState(shipped)
	s.SetRandomSource(rand.New(rand.NewSource(tombFillSeed)).Float64)
	now := time.Unix(100, 0)
	s.SetTimeSource(func() time.Time { return now })
	s.SetSpawnGroundResolver(v.WalkableSpawnHeightAt)
	s.SetSpawnCollisionTest(v.SpawnMoveTest)
	s.StartDivision("tomb")
	campAdvance(s, &now, tombFillSimulatedMs*time.Millisecond)
	if standing, _ := campStanding(s, anchors); standing != campSlots {
		t.Fatalf("the reported camp filled to %d, want %d", standing, campSlots)
	}

	_, gids := campStanding(s, anchors)
	for _, gid := range gids {
		s.Defeat("tomb", gid, now)
	}
	campAdvance(s, &now, campRefillBound)
	if standing, _ := campStanding(s, anchors); standing < campRefillMin {
		t.Fatalf("cleared camp stands at %d after %s under the cave window, want at least %d (the #5162 empty camp)",
			standing, campRefillBound, campRefillMin)
	}

	t.Setenv(simulation.EnvJanganCaveRespawn, "off")
	_, gids = campStanding(s, anchors)
	for _, gid := range gids {
		s.Defeat("tomb", gid, now)
	}
	campAdvance(s, &now, campAuthoredBound)
	if standing, _ := campStanding(s, anchors); standing > campAuthoredMax {
		t.Fatalf("cleared camp stands at %d after %s on the authored delays: the pacing contrast is gone",
			standing, campAuthoredBound)
	}
}
