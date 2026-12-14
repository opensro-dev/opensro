/*
===========================================================================

pvpduel_start_guard_test.go - prevent pre-fight rating settlements

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/pvprating"
	"strings"
	"testing"
	"time"
)

/*
================
duelRig.stray
================
*/
func (r *duelRig) stray(index int) {
	runner := r.chars[index]
	r.rt.Worlds.Update(simulation.WorldKey(testDivision, runner.Name), func() simulation.WorldState { return simulation.SeedWorldState(runner) }, func(w *simulation.WorldState) { w.Spawn = r.homes[index] })
}

/*
================
TestPvpDuelWarmupCannotAwardAnEarlyWin

An outside reading 15 seconds into the match used to settle the
opponent's win five seconds later, ten seconds before round one.
================
*/
func TestPvpDuelWarmupCannotAwardAnEarlyWin(t *testing.T) {
	r := newDuelRig(t)
	m := r.startOneVsOne(t)
	r.tick(time.Millisecond)
	r.stray(1)
	r.tick(15 * time.Second)
	r.tick(5 * time.Second)
	if m.phase != wire.PvpDuelPhaseCountdown || r.ratings.Get(r.chars[1].ID, pvprating.Mode1v1).Losses != 0 {
		t.Fatalf("settled before the first fight: phase %d verdict %d", m.phase, m.verdict)
	}
	if r.rt.pvpDuelOutside(m, m.fighters[1], r.chars[1]) {
		t.Fatal("warmup did not return the runner")
	}
	r.tick(10 * time.Second)
	if m.phase != wire.PvpDuelPhaseFight {
		t.Fatal("the original 30 second countdown did not complete")
	}
}

/*
================
TestPvpDuelWarmupBoundsCorrections
================
*/
func TestPvpDuelWarmupBoundsCorrections(t *testing.T) {
	r := newDuelRig(t)
	m := r.startOneVsOne(t)
	r.tick(time.Millisecond)
	r.stray(1)
	r.tick(time.Second)
	r.stray(1)
	r.tick(time.Second)
	if !r.rt.pvpDuelOutside(m, m.fighters[1], r.chars[1]) {
		t.Fatal("repeated teleport")
	}
	r.tick(28 * time.Second)
	if m.phase != wire.PvpDuelPhaseOver || m.verdict != pvpDuelVoid || len(m.deltas) != 0 {
		t.Fatal("rated a non-start")
	}
	r.tick(pvpDuelOverMs * time.Millisecond)
	if r.match(r.chars[0]) != nil || r.match(r.chars[1]) != nil {
		t.Fatal("stale seats")
	}
}

/*
================
TestPvpDuelWaitsForCorrectedScene
================
*/
func TestPvpDuelWaitsForCorrectedScene(t *testing.T) {
	r := newDuelRig(t)
	scenes := duelRigScenes{}
	scenes.install(r)
	m := r.startOneVsOne(t)
	for _, c := range r.chars[:2] {
		scenes[c.Name] = duelRigScene{1, true}
	}
	r.tick(time.Second)
	r.stray(1)
	r.tick(pvpDuelCountdownMs * time.Millisecond)
	if m.phase != wire.PvpDuelPhaseCountdown {
		t.Fatal("fight opened on a stale scene")
	}
	scenes[r.chars[1].Name] = duelRigScene{2, true}
	r.tick(time.Second)
	if m.phase != wire.PvpDuelPhaseFight {
		t.Fatal("live scene did not release the fight")
	}
}

/*
================
TestPvpDuelLogoutBeforeFightIsUnrated
================
*/
func TestPvpDuelLogoutBeforeFightIsUnrated(t *testing.T) {
	r := newDuelRig(t)
	m := r.startOneVsOne(t)
	r.rt.pvpDuelLogoutLeave(testDivision, r.chars[1].Name)
	if m.phase != wire.PvpDuelPhaseOver || m.verdict != pvpDuelVoid || len(m.deltas) != 0 {
		t.Fatal("rating awarded on loading disconnect")
	}
}

/*
================
TestPvpDuelMissingAdmissionBeforeFight
================
*/
func TestPvpDuelMissingAdmissionBeforeFight(t *testing.T) {
	r := newDuelRig(t)
	m := r.startOneVsOne(t)
	r.tick(time.Second)
	r.rt.characterAdmissions.Delete(simulation.WorldKey(testDivision, r.chars[1].Name))
	r.tick(time.Second)
	if m.phase != wire.PvpDuelPhaseOver || m.verdict != pvpDuelVoid || len(m.deltas) != 0 {
		t.Fatal("missing admission awarded a win")
	}
}

/*
================
TestPvpDuelLaterWarmupDoesNotEraseAStartedMatch
================
*/
func TestPvpDuelLaterWarmupDoesNotEraseAStartedMatch(t *testing.T) {
	r := newDuelRig(t)
	m := r.startOneVsOne(t)
	r.fight(t, m)
	r.winRound(t, m)
	r.rt.pvpDuelLogoutLeave(testDivision, r.chars[1].Name)
	if m.verdict != 0 || len(m.deltas) != 2 || !strings.Contains(pvpDuelWinText(m), "by forfeit") {
		t.Fatal("later logout must still forfeit")
	}
}
