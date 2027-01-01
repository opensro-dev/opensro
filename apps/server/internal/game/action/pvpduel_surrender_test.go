/*
===========================================================================

pvpduel_surrender_test.go - giving a duel up, and staying in its arena

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// duelPush is a push longer than the whole arena.
const duelPush = 2 * pvpDuelLeashRadius

/*
================
TestPvpDuelSurrenderForfeits

Nothing to give up in the first warmup or outside a match. After the
first fight began, standing, fallen or in a later warmup, the other side
wins; the match is a forfeit, so nothing counts it.
================
*/
func TestPvpDuelSurrenderForfeits(t *testing.T) {
	r := newDuelRig(t)
	r.request(r.chars[2], wire.PvpDuelSurrender)
	match := r.startOneVsOne(t)
	r.request(r.chars[1], wire.PvpDuelSurrender)
	if match.phase != wire.PvpDuelPhaseCountdown {
		t.Fatalf("phase %d, want the first warmup to go on", match.phase)
	}
	r.fight(t, match)
	r.winRound(t, match)
	r.tick(pvpDuelAskGapMs * time.Millisecond)
	r.request(r.chars[0], wire.PvpDuelSurrender)
	if match.phase != wire.PvpDuelPhaseOver || match.verdict != 1 || match.completed {
		t.Fatalf("phase %d verdict %d completed %v, want Duel2's side to win a forfeit", match.phase, match.verdict, match.completed)
	}
	if won := r.events(r.chars[1].Name, wire.PvpDuelEventResult); len(won) != 1 || won[0][1] != wire.PvpDuelWin {
		t.Fatalf("Duel2 heard %v, want one win", won)
	}
	r.tick(pvpDuelAskGapMs * time.Millisecond)
	r.request(r.chars[1], wire.PvpDuelSurrender)
	if match.verdict != 1 {
		t.Fatal("a surrender after the verdict changed it")
	}
}

/*
================
TestPvpDuelSurrenderOfTheFallen
================
*/
func TestPvpDuelSurrenderOfTheFallen(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	duelRigKill(r.chars[1])
	r.tick(duelRigStepMs * time.Millisecond)
	r.request(r.chars[1], wire.PvpDuelSurrender)
	if match.phase != wire.PvpDuelPhaseOver || match.verdict != 0 {
		t.Fatalf("phase %d verdict %d, want Duel1's side to win", match.phase, match.verdict)
	}
}

/*
================
TestPvpDuelPushEndsInside

A hit pushes a fighter to the arena's edge at most, wherever the push
starts and whichever way it goes; one who walked out stays there, and a
character outside a duel goes the whole way.
================
*/
func TestPvpDuelPushEndsInside(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	centre := pvpDuelSpots[match.spot]
	at := func(x, z float64) simulation.Spawn {
		p := centre
		p.X += x
		p.Z += z
		return simulation.NormalizeSpawnFrame(p)
	}
	cases := []struct {
		name       string
		who        *enterworld.Character
		from, to   simulation.Spawn
		whole      bool
		wantStayed bool
	}{
		{"short push", r.chars[0], at(0, 0), at(100, 0), true, false},
		{"from the middle", r.chars[0], at(0, 0), at(duelPush, 0), false, false},
		{"sideways near the edge", r.chars[1], at(480, 0), at(480, duelPush), false, false},
		{"across the arena", r.chars[1], at(-480, 0), at(duelPush, 0), false, false},
		{"already past the edge", r.chars[1], at(520, 0), at(duelPush, 0), false, true},
		{"an outsider", r.chars[2], at(0, 0), at(duelPush, 0), true, false},
	}
	for _, c := range cases {
		end := r.rt.pvpDuelPushEnd(c.who, c.from, c.to)
		out := simulation.WorldDistance2D(end, centre)
		switch {
		case c.whole && end != c.to:
			t.Errorf("%s: ended %.1f from the spot, want the whole push", c.name, out)
		case c.wantStayed && end != c.from:
			t.Errorf("%s: moved to %.1f from the spot", c.name, out)
		case !c.whole && !c.wantStayed && (out < pvpDuelPushRadius-0.1 || out > pvpDuelPushRadius+0.1):
			t.Errorf("%s: ended %.1f from the spot, want %d", c.name, out, pvpDuelPushRadius)
		}
	}
}

/*
================
TestPvpDuelKnockedFighterKeepsTheMatch

The committed knock-back itself, not only its arithmetic: the struck
fighter lands inside and hears no warning.
================
*/
func TestPvpDuelKnockedFighterKeepsTheMatch(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	victim := r.chars[1]
	goal := r.rt.LiveSpawnFor(testDivision, victim)
	goal.X += duelPush
	push := &playerDisplacement{pose: simulation.NormalizeSpawnFrame(goal), untilMs: r.rt.Now().UnixMilli() + knockbackHoldMs}
	if _, _, ok := r.rt.commitPlayerDisplacementInDoor(testDivision, victim, push); !ok {
		t.Fatal("the push was refused")
	}
	if out := simulation.WorldDistance2D(r.rt.LiveSpawnFor(testDivision, victim), pvpDuelSpots[match.spot]); out > pvpDuelLeashRadius {
		t.Fatalf("landed %.1f from the spot, outside the arena", out)
	}
	r.tick((pvpDuelLeashGraceMs + duelRigStepMs) * time.Millisecond)
	if match.phase != wire.PvpDuelPhaseFight || len(r.events(victim.Name, wire.PvpDuelEventLeash)) != 0 {
		t.Fatalf("phase %d, want the fight to go on without a warning", match.phase)
	}
}
