/*
===========================================================================

pvpduel_ready_test.go - the ready button and a timed-out round's winner

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/platform/pvprating"
)

// duelReadyFlags is the status ask's flags byte of today's client.
const duelReadyFlags = wire.PvpDuelStatusLobby | wire.PvpDuelStatusReady

/*
================
TestPvpDuelReadyShortensTheWarmup

One fighter changes nothing; the last one leaves a few seconds. Only a
client that knows the count hears it. The next warmup is whole again.
================
*/
func TestPvpDuelReadyShortensTheWarmup(t *testing.T) {
	r := newDuelRig(t)
	first, second := r.chars[0], r.chars[1]
	r.request(first, wire.PvpDuelStatus, duelReadyFlags)
	r.request(second, wire.PvpDuelStatus, wire.PvpDuelStatusLobby)
	match := r.startOneVsOne(t)
	r.request(first, wire.PvpDuelReady)
	if first := match.fighters[0]; first.readyRound != 0 {
		t.Fatal("a fighter was ready before everyone had arrived")
	}
	r.tick(pvpDuelAskGapMs * time.Millisecond)
	whole := match.phaseEndMs
	r.request(first, wire.PvpDuelReady)
	if match.phaseEndMs != whole {
		t.Fatal("one ready fighter shortened the other's warmup")
	}
	r.request(second, wire.PvpDuelReady)
	if want := r.clock.NowMs() + pvpDuelReadyLeadMs; match.phaseEndMs != want {
		t.Fatalf("warmup ends at %d with both ready, want %d", match.phaseEndMs, want)
	}
	told := r.events(first.Name, wire.PvpDuelEventReady)
	want := [][]byte{{wire.PvpDuelEventReady, 1, 1, 2}, {wire.PvpDuelEventReady, 1, 2, 2}}
	if len(told) != len(want) || !bytes.Equal(told[0], want[0]) || !bytes.Equal(told[1], want[1]) {
		t.Fatalf("the first fighter heard %v, want %v", told, want)
	}
	if old := r.events(second.Name, wire.PvpDuelEventReady); len(old) != 0 {
		t.Fatalf("a client older than the count heard %v", old)
	}
	r.tick(pvpDuelReadyLeadMs * time.Millisecond)
	if match.phase != wire.PvpDuelPhaseFight {
		t.Fatalf("phase %d, want the fight", match.phase)
	}
	duelRigKill(second)
	r.tick(duelRigStepMs * time.Millisecond)
	r.tick(pvpDuelResetMs * time.Millisecond)
	if want := r.clock.NowMs() + pvpDuelCountdownMs; match.phaseEndMs != want {
		t.Fatalf("the next warmup ends at %d, want a whole one (%d)", match.phaseEndMs, want)
	}
}

/*
================
TestPvpDuelReadyNeverLengthens

Everyone ready with less than the lead left: the warmup ends when it
would have. A press in the fight or by an outsider does nothing.
================
*/
func TestPvpDuelReadyNeverLengthens(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.tick(duelRigStepMs * time.Millisecond)
	r.tick((pvpDuelCountdownMs - pvpDuelReadyLeadMs/2) * time.Millisecond)
	whole := match.phaseEndMs
	for _, c := range r.chars[:3] {
		r.request(c, wire.PvpDuelReady)
	}
	if match.phaseEndMs != whole {
		t.Fatalf("warmup ends at %d, want it left at %d", match.phaseEndMs, whole)
	}
	r.tick(pvpDuelReadyLeadMs * time.Millisecond)
	end := match.phaseEndMs
	r.request(r.chars[0], wire.PvpDuelReady)
	if match.phase != wire.PvpDuelPhaseFight || match.phaseEndMs != end {
		t.Fatal("a press in the fight moved its clock")
	}
}

/*
================
TestPvpDuelTimeoutWinner
================
*/
func TestPvpDuelTimeoutWinner(t *testing.T) {
	cases := []struct {
		name   string
		mode   int
		share  [pvpDuelSides]uint16
		damage [pvpDuelSides]uint32
		want   int
	}{
		{"healthier by far, less damage", pvprating.Mode1v1, [2]uint16{80, 69}, [2]uint32{1, 9000}, 0},
		{"within the margin: damage", pvprating.Mode1v1, [2]uint16{80, 70}, [2]uint32{1, 9000}, 1},
		{"both healed full: damage", pvprating.Mode1v1, [2]uint16{100, 100}, [2]uint32{30000, 29999}, 0},
		{"close, equal damage: health", pvprating.Mode1v1, [2]uint16{70, 75}, [2]uint32{500, 500}, 1},
		{"nothing between them", pvprating.Mode1v1, [2]uint16{100, 100}, [2]uint32{}, pvpDuelVoid},
		{"2v2 margin is per fighter", pvprating.Mode2v2, [2]uint16{180, 160}, [2]uint32{1, 9000}, 1},
		{"2v2 past the margin", pvprating.Mode2v2, [2]uint16{181, 160}, [2]uint32{1, 9000}, 0},
	}
	for _, c := range cases {
		if got := pvpDuelTimeoutWinner(c.share, c.damage, c.mode); got != c.want {
			t.Errorf("%s: side %d, want %d", c.name, got, c.want)
		}
	}
}

/*
================
TestPvpDuelTimeoutCountsTheRoundsDamage

A whole timed-out round: both stand full again and the one who struck
more takes it.
================
*/
func TestPvpDuelTimeoutCountsTheRoundsDamage(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	r.rt.noteDuelEffort(r.chars[1], r.chars[0], contestedDamage, duelAttack)
	r.tick(pvpDuelRoundMaxMs * time.Millisecond)
	if match.wins != [2]uint8{0, 1} {
		t.Fatalf("wins %v, want the round for the one who dealt damage", match.wins)
	}
}
