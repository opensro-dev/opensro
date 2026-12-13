/*
===========================================================================

pvpduel_observer_test.go - the Server Mission observer at the verdict

A contested ranked match (both sides really fought, a real verdict) is
reported once, at its verdict, whatever Activity Honor does; rounds,
forfeits, void draws, the stop's void and uncontested matches are never
reported. The key stays unique when the match id starts again.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// observedEffort is one fighter's damage in one round: a rival's share.
const observedEffort = contestedDamage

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
duelRig.contest

Duel1 and Duel2 both land a rival's share of damage in the running round.
================
*/
func (r *duelRig) contest() {
	r.rt.noteDuelEffort(r.chars[0], r.chars[1], observedEffort, false)
	r.rt.noteDuelEffort(r.chars[1], r.chars[0], observedEffort, false)
}

/*
================
duelRig.playContested

A 3-0 match in which both sides fight every round.
================
*/
func (r *duelRig) playContested(t *testing.T, match *pvpDuelMatch, observer *recordingMatchObserver) {
	t.Helper()
	r.fight(t, match)
	for round := 0; round < pvpDuelWinsNeeded; round++ {
		r.contest()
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
TestPvpMatchObserverContestedOneVsOne

Activity Honor off: the effort is still counted and the 1v1 verdict is
reported once, after the last round only, with the verdict's instant.
================
*/
func TestPvpMatchObserverContestedOneVsOne(t *testing.T) {
	r, observer := observedRig(t)
	if r.rt.HonorAwards != nil {
		t.Fatal("the rig runs with Activity Honor")
	}
	match := r.startOneVsOne(t)
	r.playContested(t, match, observer)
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
	r.playContested(t, match, observer)
	if len(observer.keys) != 1 || len(awards.awards) != 0 {
		t.Fatalf("reports %v awards %v, want one report and no award", observer.keys, awards.awards)
	}
}

/*
================
TestPvpMatchObserverUncontested

A real verdict nobody fought for (no rival on a side) is not reported.
================
*/
func TestPvpMatchObserverUncontested(t *testing.T) {
	r, observer := observedRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	for round := 0; round < pvpDuelWinsNeeded; round++ {
		// Only Duel1 fights: Duel2's side has no rival.
		r.rt.noteDuelEffort(r.chars[0], r.chars[1], observedEffort, false)
		r.winRound(t, match)
	}
	if match.phase != wire.PvpDuelPhaseOver || len(observer.keys) != 0 {
		t.Fatalf("phase %d reports %v, want an unreported verdict", match.phase, observer.keys)
	}
}

/*
================
TestPvpMatchObserverForfeitsAndVoids

A leash forfeit, a logout forfeit, a void draw and the stop's void are
never reported, though both sides fought.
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
		"void draw": func(r *duelRig, match *pvpDuelMatch) {
			r.rt.pvpDuel.mu.Lock()
			match.wins, match.round = [2]uint8{2, 2}, pvpDuelRoundCap
			r.rt.pvpDuel.mu.Unlock()
			duelRigKill(r.chars[0])
			duelRigKill(r.chars[1])
			r.tick(duelRigStepMs * time.Millisecond)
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
			r.contest()
			r.winRound(t, match)
			r.contest()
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

A contested 2v2 is one report, whatever its four fighters; a 2v2 whose
second side never fought is none.
================
*/
func TestPvpMatchObserverTwoVsTwo(t *testing.T) {
	for _, contested := range []bool{true, false} {
		r, observer := observedRig(t)
		var fighters []*pvpDuelFighter
		for i, c := range r.chars {
			f := &pvpDuelFighter{id: c.ID, account: c.AccountID, name: c.Name, side: i / 2}
			if f.side == 0 || contested {
				f.activeRounds, f.damage = pvpDuelWinsNeeded, observedEffort
			}
			fighters = append(fighters, f)
		}
		match := &pvpDuelMatch{division: testDivision, mode: 2, completed: true, fighters: fighters, phase: wire.PvpDuelPhaseFight, id: 1}
		r.rt.pvpDuelFinish(match, 0, r.clock.NowMs())
		want := 0
		if contested {
			want = 1
		}
		if len(observer.keys) != want {
			t.Fatalf("contested %v: reports %v, want %d", contested, observer.keys, want)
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
TestDuelEffortUntrackedWhenNobodyReads

Neither Activity Honor nor the observer: the effort is not counted, as
before the mission existed. The observer alone counts it.
================
*/
func TestDuelEffortUntrackedWhenNobodyReads(t *testing.T) {
	a := &pvpDuelFighter{id: 1, account: "a"}
	b := &pvpDuelFighter{id: 2, account: "b", side: 1}
	m := &pvpDuelMatch{round: 1, phase: wire.PvpDuelPhaseFight, fighters: []*pvpDuelFighter{a, b}}
	rt := &Runtime{pvpDuel: &pvpDuelEvent{fighting: map[int64]*pvpDuelMatch{1: m, 2: m}}}
	rt.noteDuelEffort(honorCharacter(1, "a"), honorCharacter(2, "b"), observedEffort, false)
	if a.damage != 0 || a.activeRounds != 0 {
		t.Fatalf("effort counted with nobody reading it: %+v", a)
	}
	rt.PvpMatchObserver = &recordingMatchObserver{}
	rt.noteDuelEffort(honorCharacter(1, "a"), honorCharacter(2, "b"), observedEffort, false)
	if a.damage != observedEffort || a.activeRounds != 1 {
		t.Fatalf("effort not counted for the observer: %+v", a)
	}
}
