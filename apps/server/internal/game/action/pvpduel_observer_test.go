/*
===========================================================================

pvpduel_observer_test.go - the Server Mission observer at the verdict

A ranked match the duel completes is reported once, at its verdict,
whatever its verdict (a win or a void draw), whatever the fighters did
and whatever Activity Honor does: the PvP Queue alone decides what a
valid match is. Rounds, forfeits and the stop's void are never reported. The key stays unique when
the match id starts again.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
recordingMatchObserver
================
*/
type recordingMatchObserver struct {
	keys      []string
	divisions []string
	atMs      []int64
}

func (o *recordingMatchObserver) PvpMatchCompleted(division, key string, atMs int64) {
	o.divisions = append(o.divisions, division)
	o.keys = append(o.keys, key)
	o.atMs = append(o.atMs, atMs)
}

/*
================
observedRig

A duel rig with the observer installed and Activity Honor off.
================
*/
func observedRig(t *testing.T) (*duelRig, *recordingMatchObserver) {
	t.Helper()
	r := newDuelRig(t)
	observer := &recordingMatchObserver{}
	r.rt.PvpMatchObserver = observer
	return r, observer
}

/*
================
duelRig.playToVerdict

A 3-0 match for Duel1's side; no round before the last reports it.
================
*/
func (r *duelRig) playToVerdict(t *testing.T, match *pvpDuelMatch, observer *recordingMatchObserver) {
	t.Helper()
	r.fight(t, match)
	for round := 0; round < pvpDuelWinsNeeded; round++ {
		r.winRound(t, match)
		if round < pvpDuelWinsNeeded-1 && len(observer.keys) != 0 {
			t.Fatalf("round %d reported the match: %v", round+1, observer.keys)
		}
	}
	if match.phase != wire.PvpDuelPhaseOver || match.verdict != 0 {
		t.Fatalf("phase %d verdict %d, want Duel1's side to win", match.phase, match.verdict)
	}
}

/*
================
TestPvpMatchObserverCompletedOneVsOne

A completed 1v1 is reported once, after its last round only, with the
verdict's instant; Activity Honor is off and nobody's effort is counted.
================
*/
func TestPvpMatchObserverCompletedOneVsOne(t *testing.T) {
	r, observer := observedRig(t)
	if r.rt.HonorAwards != nil {
		t.Fatal("the rig runs with Activity Honor")
	}
	match := r.startOneVsOne(t)
	r.playToVerdict(t, match, observer)
	if len(observer.keys) != 1 || observer.divisions[0] != testDivision || observer.keys[0] == "" {
		t.Fatalf("reports %v in %v, want one for %s", observer.keys, observer.divisions, testDivision)
	}
	if observer.atMs[0] != r.clock.NowMs() {
		t.Fatalf("reported at %d, want the verdict's instant %d", observer.atMs[0], r.clock.NowMs())
	}
	r.rt.pvpDuelFinish(match, 0, r.clock.NowMs())
	r.tick(pvpDuelOverMs * time.Millisecond)
	if len(observer.keys) != 1 {
		t.Fatalf("a second finish or the trip home reported again: %v", observer.keys)
	}
}

/*
================
TestPvpMatchObserverHonorRefused

Activity Honor on but refusing every award (a cap, a schedule behind):
the match is reported all the same.
================
*/
func TestPvpMatchObserverHonorRefused(t *testing.T) {
	r, observer := observedRig(t)
	awards := &fakeHonorAwards{behind: true}
	r.rt.HonorAwards = awards
	match := r.startOneVsOne(t)
	r.playToVerdict(t, match, observer)
	if len(observer.keys) != 1 || len(awards.awards) != 0 {
		t.Fatalf("reports %v awards %v, want one report and no award", observer.keys, awards.awards)
	}
}

/*
================
TestPvpMatchObserverForfeitsAndVoids

A leash forfeit, a logout forfeit and the stop's void are never
reported: the duel does not complete those matches.
================
*/
func TestPvpMatchObserverForfeitsAndVoids(t *testing.T) {
	cases := map[string]func(r *duelRig, match *pvpDuelMatch){
		"logout": func(r *duelRig, _ *pvpDuelMatch) {
			r.rt.pvpDuelLogoutLeave(testDivision, r.chars[1].Name)
		},
		"leash": func(r *duelRig, _ *pvpDuelMatch) {
			runner := r.chars[1]
			r.rt.Worlds.Update(simulation.WorldKey(testDivision, runner.Name), func() simulation.WorldState { return simulation.SeedWorldState(runner) },
				func(w *simulation.WorldState) { w.Spawn = r.homes[1] })
			r.tick(duelRigStepMs * time.Millisecond)
			r.tick(pvpDuelLeashGraceMs * time.Millisecond)
		},
		// The stop gives no verdict: the fighters drain out and the match
		// never reaches pvpDuelFinish.
		"stop": func(r *duelRig, match *pvpDuelMatch) {
			r.rt.ShutdownPvpDuel()
			for _, c := range r.chars[:2] {
				r.rt.pvpDuelLogoutLeave(testDivision, c.Name)
			}
			r.tick(duelRigStepMs * time.Millisecond)
			if match.phase == wire.PvpDuelPhaseOver {
				t.Fatal("the stop gave the match a verdict")
			}
		},
	}
	for name, end := range cases {
		t.Run(name, func(t *testing.T) {
			r, observer := observedRig(t)
			match := r.startOneVsOne(t)
			r.fight(t, match)
			r.winRound(t, match)
			r.fight(t, match)
			end(r, match)
			if len(observer.keys) != 0 {
				t.Fatalf("phase %d reports %v, want no report", match.phase, observer.keys)
			}
			if name != "stop" && match.phase != wire.PvpDuelPhaseOver {
				t.Fatalf("phase %d, want the match ended", match.phase)
			}
		})
	}
}

/*
================
TestPvpMatchObserverTwoVsTwo

A completed 2v2 is one report, whatever its four fighters did; the same
match not completed (a forfeit) is none.
================
*/
func TestPvpMatchObserverTwoVsTwo(t *testing.T) {
	for _, completed := range []bool{true, false} {
		r, observer := observedRig(t)
		var fighters []*pvpDuelFighter
		for i, c := range r.chars {
			fighters = append(fighters, &pvpDuelFighter{id: c.ID, account: c.AccountID, name: c.Name, side: i / 2})
		}
		match := &pvpDuelMatch{division: testDivision, mode: 2, completed: completed, fighters: fighters, phase: wire.PvpDuelPhaseFight, id: 1}
		r.rt.pvpDuelFinish(match, 0, r.clock.NowMs())
		want := 0
		if completed {
			want = 1
		}
		if len(observer.keys) != want {
			t.Fatalf("completed %v: reports %v, want %d", completed, observer.keys, want)
		}
	}
}

/*
================
TestPvpDuelMatchKeySurvivesTheIdRestart

The boot's match id starts again at 1: the same id at another verdict
instant is another key.
================
*/
func TestPvpDuelMatchKeySurvivesTheIdRestart(t *testing.T) {
	match := &pvpDuelMatch{id: 1}
	before, after := pvpDuelMatchKey(match, 1_000_000_000), pvpDuelMatchKey(match, 1_000_000_001)
	if before == after {
		t.Fatalf("keys %q and %q collide", before, after)
	}
}

/*
================
TestPvpMatchObserverVoidDrawCounts

A match the round cap ends level is completed by the duel (a void
draw): it is reported like a win.
================
*/
func TestPvpMatchObserverVoidDrawCounts(t *testing.T) {
	r, observer := observedRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	r.rt.pvpDuel.mu.Lock()
	match.wins, match.round = [2]uint8{2, 2}, pvpDuelRoundCap
	r.rt.pvpDuel.mu.Unlock()
	duelRigKill(r.chars[0])
	duelRigKill(r.chars[1])
	r.tick(duelRigStepMs * time.Millisecond)
	if match.phase != wire.PvpDuelPhaseOver || match.verdict != pvpDuelVoid || len(observer.keys) != 1 {
		t.Fatalf("phase %d verdict %d reports %v, want a void draw reported once", match.phase, match.verdict, observer.keys)
	}
}
