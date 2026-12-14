/*
===========================================================================

monsterstate_cavewindow_test.go - the fast cave respawn window's contract

#5162: a Ch'in Tomb camp that was cleared stopped refilling for the
player standing in it. The camp's two nests carry authored 80-160 s
respawn delays; the shard's sanctioned fast cave window
(SRO_JANGAN_CAVE_RESPAWN, port-only, #2719) is what makes them refill
at 1-3 s. The window's state decides the camp's fate, so the state is
operator-visible (CaveRespawnWindow, the boot announcement and the
observatory census) and the camp's refill under each state is pinned
here at the population seam.

===========================================================================
*/

package simulation

import (
	"math/rand"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

const (
	// caveWindowRegion is the reported camp's floor (Ch'in Tomb
	// Floor 3, region 0x8005).
	caveWindowRegion = 32773
	// caveWindowCampSlots is the reported camp's standing population:
	// nests capped 24 and 12 in one ordinary hive.
	caveWindowCampSlots = 24 + 12
	// caveWindowDelayMinSec and caveWindowDelayMaxSec are the reported
	// camp nests' authored respawn delays.
	caveWindowDelayMinSec = 80
	caveWindowDelayMaxSec = 160
	// caveWindowFillTime fills the camp at one spawn per nest interval.
	caveWindowFillTime = 90 * time.Second
	// caveWindowRefillBound is the simulated time a cleared camp gets
	// to stand again under the window: one spawn per 1-3 s interval
	// per nest plus the one-second hive callback.
	caveWindowRefillBound = 120 * time.Second
	// caveWindowAuthoredBound is the simulated time a cleared camp
	// gets on the authored delays: at 80-160 s a nest returns about
	// one monster, so most of the camp is still empty.
	caveWindowAuthoredBound = 180 * time.Second
	caveWindowAuthoredMax   = 6
	caveWindowStep          = 100 * time.Millisecond
)

/*
================
caveWindowState

The reported camp's shape: two respawning nests (caps 24 and 12,
authored 80-160 s) in one ordinary hive on caveWindowRegion, under a
deterministic clock, with the cave window at env.
================
*/
func caveWindowState(t *testing.T, env string) (*MonsterState, *time.Time) {
	t.Helper()
	return caveFloorState(t, env, caveWindowRegion)
}

func caveFloorState(t *testing.T, env string, floor uint16) (*MonsterState, *time.Time) {
	t.Helper()
	t.Setenv(EnvJanganCaveRespawn, env)
	nests := make([]monster.NestRow, 0, 2)
	for i, limit := range []int{24, 12} {
		nests = append(nests, monster.NestRow{
			SpawnPoint:         monster.SpawnPoint{RefObjID: 1, RegionID: floor, X: float64(10 + i*40), Z: 34},
			MaxCount:           limit,
			PolicyPinned:       true,
			Respawn:            true,
			RespawnDelayMinSec: caveWindowDelayMinSec,
			RespawnDelayMaxSec: caveWindowDelayMaxSec,
			HiveKey:            caveFillHiveName,
		})
	}
	s := NewMonsterState(monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{1: {TidWord: 0x00C6, RefObjID: 1, Name: "Cave", MaxHP: 100}},
		nests,
	))
	s.SetRandomSource(rand.New(rand.NewSource(caveFillSeed)).Float64)
	now := time.Unix(100, 0)
	s.SetTimeSource(func() time.Time { return now })
	s.StartDivision("a")
	return s, &now
}

/*
================
caveWindowAdvance

Advances the population over duration; with clear, every standing
camp monster is defeated first.
================
*/
func caveWindowAdvance(s *MonsterState, now *time.Time, duration time.Duration, clear bool) {
	if clear {
		for _, instance := range s.MaterializedInstances("a") {
			s.Defeat("a", instance.Gid, *now)
		}
	}
	deadline := now.Add(duration)
	for now.Before(deadline) {
		s.AdvancePopulation(s.CurrentTimeMillis())
		*now = now.Add(caveWindowStep)
	}
}

/*
================
TestCaveRespawnWindowReportsItsState

The operator surfaces read the window through CaveRespawnWindow: off
keeps the authored delays, on draws 1-3 s. A state nobody can read is
how #5162 shipped blind.
================
*/
func TestCaveRespawnWindowReportsItsState(t *testing.T) {
	t.Setenv(EnvJanganCaveRespawn, "off")
	if _, _, on := CaveRespawnWindow(); on {
		t.Fatal("window on with the env off")
	}
	t.Setenv(EnvJanganCaveRespawn, "on")
	minSec, maxSec, on := CaveRespawnWindow()
	if !on {
		t.Fatal("window off with the env on")
	}
	if minSec != janganCaveRespawnMinSec || maxSec != janganCaveRespawnMaxSec {
		t.Fatalf("window draws %d-%d s, want %d-%d s", minSec, maxSec, janganCaveRespawnMinSec, janganCaveRespawnMaxSec)
	}
}

/*
================
TestCaveCampRefillsOnlyUnderTheWindow

The #5162 scenario at the population seam: fill the camp, clear it,
and watch it refill. Under the fast cave window the camp stands again
within caveWindowRefillBound; on the authored delays it cannot - the
empty camp the reporter stood in. The authored arm fills under the
window first, because the delays also gate the fill; the state reads
the env at every roll, so the flip is the deployed difference.
================
*/
func TestCaveCampRefillsOnlyUnderTheWindow(t *testing.T) {
	window, windowNow := caveWindowState(t, "on")
	caveWindowAdvance(window, windowNow, caveWindowFillTime, false)
	if got := len(window.MaterializedInstances("a")); got != caveWindowCampSlots {
		t.Fatalf("window camp filled to %d, want %d", got, caveWindowCampSlots)
	}
	caveWindowAdvance(window, windowNow, caveWindowRefillBound, true)
	if got := len(window.MaterializedInstances("a")); got < caveWindowCampSlots-2 {
		t.Fatalf("cleared window camp stands at %d after %s, want about %d (the #5162 empty camp)",
			got, caveWindowRefillBound, caveWindowCampSlots)
	}

	authored, authoredNow := caveWindowState(t, "on")
	caveWindowAdvance(authored, authoredNow, caveWindowFillTime, false)
	if got := len(authored.MaterializedInstances("a")); got != caveWindowCampSlots {
		t.Fatalf("camp filled to %d, want %d", got, caveWindowCampSlots)
	}
	t.Setenv(EnvJanganCaveRespawn, "off")
	caveWindowAdvance(authored, authoredNow, caveWindowAuthoredBound, true)
	if got := len(authored.MaterializedInstances("a")); got > caveWindowAuthoredMax {
		t.Fatalf("cleared authored camp stands at %d after %s: the pacing contrast is gone",
			got, caveWindowAuthoredBound)
	}
}

/*
================
TestClearedCaveCampRecoversInPairsUntilHalfFull
================
*/
func TestClearedCaveCampRecoversInPairsUntilHalfFull(t *testing.T) {
	s, now := caveWindowState(t, "on")
	caveWindowAdvance(s, now, caveWindowFillTime, false)
	caveWindowAdvance(s, now, 0, true)
	first := 0
	for range 50 {
		caveWindowAdvance(s, now, caveWindowStep, false)
		first = len(s.MaterializedInstances("a"))
		if first > 0 {
			break
		}
	}
	if first == 0 {
		t.Fatal("neither camp refilled")
	}
	byAnchor := make(map[float64]int)
	for _, instance := range s.MaterializedInstances("a") {
		byAnchor[instance.Nest.X]++
	}
	for anchor, count := range byAnchor {
		if count != 2 {
			t.Fatalf("first visit at %g returned %d monsters", anchor, count)
		}
	}
	caveWindowAdvance(s, now, caveWindowFillTime, false)
	if n := len(s.MaterializedInstances("a")); n != caveWindowCampSlots {
		t.Fatalf("camp has %d slots", n)
	}
}

// Compare equal simulated pulls, independent of host frame rate. A
// pull attempts one kill per character every five seconds. This is a
// population test, not a pathfinder or a prediction of player DPS.
func TestCaveSustainedPartyDemand(t *testing.T) {
	for _, floor := range []uint16{32774, 32773, 32772} {
		for _, players := range []int{1, 4, 8} {
			exerciseCaveCamp(t, floor, players)
		}
	}
}

func exerciseCaveCamp(t *testing.T, floor uint16, players int) {
	const pulls = 120
	s, now := caveFloorState(t, "on", floor)
	caveWindowAdvance(s, now, caveWindowFillTime, false)
	kills, empty := 0, 0
	for range pulls {
		rows := s.MaterializedInstances("a")
		if len(rows) == 0 {
			empty++
		}
		for _, row := range rows[:min(len(rows), players)] {
			s.Defeat("a", row.Gid, *now)
			kills++
		}
		caveWindowAdvance(s, now, 5*time.Second, false)
	}
	t.Logf("region=%d demand=%d kills=%d/%d empty=%d/%d", floor, players, kills, pulls*players, empty, pulls)
	if kills < pulls*players/2 || empty > pulls/10 {
		t.Fatal("sustained camp starvation")
	}
}
