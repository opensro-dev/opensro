/*
===========================================================================

job_ambush_test.go - multi-hit ambushes and player damage isolation

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"testing"
)

/*
================
TestJobWarAmbushBudget
================
*/
func TestJobWarAmbushBudget(t *testing.T) {
	ref := &enterworld.CharacterRef{MaxHP: 40000, TidWord: attackPetBand << 11}
	b := ambushBudget(true, ref)
	if b.debit(2000) != 2000 || b.debit(12000) != 8000 || b.debit(100) != 0 {
		t.Fatal("burst limit reset between impacts")
	}
	pvp := ambushBudget(false, ref)
	if pvp.debit(45000) != 45000 {
		t.Fatal("player damage reduced")
	}
}

func TestJobWarAmbushTargetsTradeVehicle(t *testing.T) {
	ref := &enterworld.CharacterRef{MaxHP: 80000, TidWord: 0x11c6}
	if !isVehicleCOS(ref.TidWord) {
		t.Fatal("invalid transport fixture")
	}
	b := ambushBudget(true, ref)
	if b.debit(40000) != 20000 {
		t.Fatal("no transport protection")
	}
	ref.TidWord = 0
	b = ambushBudget(true, ref)
	if b.debit(40000) != 40000 {
		t.Fatal("unrelated actor affected")
	}
}
