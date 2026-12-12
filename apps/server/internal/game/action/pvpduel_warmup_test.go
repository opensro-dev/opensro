/*
===========================================================================

pvpduel_warmup_test.go - the warmup waits for both arrivals; the duel
revives its own fallen

Owner, 2026-12-12: "lot of time other player is connecting (loading
screen) so this 30 sec warmup should be when they both connected", and
the rebirth box a fallen fighter saw. The first warmup is held until
both sides' scenes have loaded after the trip out (at most
pvpDuelArrivalWaitMs), and a fallen fighter of any level stands up in
place when the pause ends (pvpduel_match.go).

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// duelRigHighLevel is a fighter's highest level past the beginner's
// present-point revival (rebirth.go beginnerRebirthMaxLevel).
const duelRigHighLevel = 59

/*
================
duelRigScenes

A fake of the wiring's CharacterScene: each name's revision and whether
it is live.
================
*/
type duelRigScenes map[string]duelRigScene

/*
================
duelRigScene
================
*/
type duelRigScene struct {
	revision uint64
	live     bool
}

/*
================
duelRigScenes.install
================
*/
func (scenes duelRigScenes) install(r *duelRig) {
	r.rt.CharacterScene = func(_, name string) (uint64, bool, bool) {
		scene, ok := scenes[name]
		return scene.revision, scene.live, ok
	}
}

/*
================
TestPvpDuelWarmupWaitsForBothArrivals
================
*/
func TestPvpDuelWarmupWaitsForBothArrivals(t *testing.T) {
	r := newDuelRig(t)
	scenes := duelRigScenes{}
	for _, c := range r.chars[:2] {
		scenes[c.Name] = duelRigScene{1, true}
	}
	scenes.install(r)
	match := r.startOneVsOne(t)
	// The trip out: Duel1 loads at once, Duel2 is still on the loading screen.
	scenes[r.chars[0].Name] = duelRigScene{2, true}
	scenes[r.chars[1].Name] = duelRigScene{2, false}
	r.tick(pvpDuelCountdownMs * time.Millisecond)
	if match.phase != wire.PvpDuelPhaseCountdown || match.phaseEndMs != 0 {
		t.Fatalf("phase %d end %d while Duel2 loads, want the warmup held", match.phase, match.phaseEndMs)
	}
	scenes[r.chars[1].Name] = duelRigScene{2, true}
	r.tick(duelRigStepMs * time.Millisecond)
	if want := r.clock.NowMs() + pvpDuelCountdownMs; match.phaseEndMs != want {
		t.Fatalf("warmup ends %d once both arrived, want a full %d ms from now (%d)", match.phaseEndMs, pvpDuelCountdownMs, want)
	}
}

/*
================
TestPvpDuelWarmupStartsAfterTheArrivalWait

A client stuck loading does not hold the match for good.
================
*/
func TestPvpDuelWarmupStartsAfterTheArrivalWait(t *testing.T) {
	r := newDuelRig(t)
	scenes := duelRigScenes{}
	for _, c := range r.chars[:2] {
		scenes[c.Name] = duelRigScene{1, true}
	}
	scenes.install(r)
	match := r.startOneVsOne(t)
	r.tick(pvpDuelArrivalWaitMs * time.Millisecond)
	if match.phase != wire.PvpDuelPhaseCountdown || match.phaseEndMs == 0 {
		t.Fatalf("phase %d end %d past the arrival wait, want the warmup running", match.phase, match.phaseEndMs)
	}
}

/*
================
TestPvpDuelRevivesItsFallenAtAnyLevel

The rig's fighters record a highest level of 1, which the beginner's
present-point revival admits; a level-59 fighter's death that is no
team death (the shard's town rule, or any other kind) was refused, and
the fallen lay there with the rebirth box. The duel stands them up.
================
*/
func TestPvpDuelRevivesItsFallenAtAnyLevel(t *testing.T) {
	r := newDuelRig(t)
	r.rt.TeamDeathTownRule = true
	high := int64(duelRigHighLevel)
	for _, c := range r.chars[:2] {
		c.MaxLevel = &high
	}
	match := r.startOneVsOne(t)
	r.fight(t, match)
	duelRigKill(r.chars[1])
	r.tick(duelRigStepMs * time.Millisecond)
	r.tick(pvpDuelResetMs * time.Millisecond)
	if !enterworld.CharacterAlive(r.chars[1]) {
		t.Fatal("the duel left its level-59 fallen lying after the pause")
	}
}
