/*
===========================================================================

pvpduel_berserk_test.go - no berserk in a ranked duel

Owner, 2026-12-12: "make sure no berserk mode can be used in the PVP".
A fighter's berserk ends on the trip out (relocation.go, as every
teleport ends it), and a request inside the match is refused with the
state code (berserk.go HandleBerserk).

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

// duelRigFullGauge is the berserk gauge one activation spends.
const duelRigFullGauge = 5

/*
================
TestPvpDuelAdmitsNoBerserk
================
*/
func TestPvpDuelAdmitsNoBerserk(t *testing.T) {
	r := newDuelRig(t)
	fighter := r.chars[0]
	fighter.BerserkPoints = duelRigFullGauge
	r.rt.HandleBerserk(testDivision, fighter, []byte{1})
	if fighter.NativeBodyStatus != 1 {
		t.Fatal("the rig's fighter did not go berserk before the queue")
	}
	match := r.startOneVsOne(t)
	if fighter.NativeBodyStatus != 0 || fighter.BerserkUntilMs != 0 {
		t.Fatalf("body %d until %d on the mark, want berserk ended by the trip out", fighter.NativeBodyStatus, fighter.BerserkUntilMs)
	}
	for _, phase := range []string{"warmup", "round"} {
		if phase == "round" {
			r.fight(t, match)
		}
		fighter.BerserkPoints = duelRigFullGauge
		result := r.rt.HandleBerserk(testDivision, fighter, []byte{1})
		refused := len(result.Frames) == 1 && result.Frames[0].Opcode == 0xb341 && result.Frames[0].Payload[1] == berserkStateRefusal
		if !refused || fighter.NativeBodyStatus != 0 || fighter.BerserkPoints != duelRigFullGauge {
			t.Fatalf("%s: frames %+v body %d gauge %d, want the state refusal and the gauge kept", phase, result.Frames, fighter.NativeBodyStatus, fighter.BerserkPoints)
		}
	}
	if match.phase != wire.PvpDuelPhaseFight {
		t.Fatalf("phase %d, want the round", match.phase)
	}
}
