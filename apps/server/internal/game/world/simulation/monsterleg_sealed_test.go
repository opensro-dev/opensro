/*
===========================================================================

monsterleg_sealed_test.go - a sealed player is out of every monster's sight

Port-only, custom (SRO_PVP_QUEUE): a ranked duel's fighter is sealed
from monsters (MonsterMoverOps.PlayerSealed). The leg's player list is
what acquisition, chase and area candidates read, so a sealed player
and their companions must not be in it.

===========================================================================
*/

package simulation

import (
	"slices"
	"testing"

	"opensro.online/server/internal/game/world/instance"
)

// sealedTestDivision is the test sessions' division.
const sealedTestDivision = "sealed"

/*
================
TestLegPlayersLeaveTheSealedOut
================
*/
func TestLegPlayersLeaveTheSealedOut(t *testing.T) {
	var sessions []SessionSnapshot
	for _, id := range []int64{1, 2} {
		sessions = append(sessions, SessionSnapshot{DivisionID: sealedTestDivision, CharacterID: id, CombatEligible: true,
			World: WorldState{Spawn: Spawn{RegionID: 25000, X: 100, Z: 100}, SpawnSet: true}})
	}
	fighter := PlayerObjectID(2)
	ops := &MonsterMoverOps{Companions: func(_ string, owner uint32, _ int64) []CompanionTarget {
		return []CompanionTarget{{Gid: owner + 1}}
	}}
	gids := func() []uint32 {
		var out []uint32
		for _, p := range ops.legPlayers(sealedTestDivision, instance.Lease{}, sessions, 0) {
			out = append(out, p.Gid)
		}
		return out
	}
	everyone := []uint32{PlayerObjectID(1), PlayerObjectID(1) + 1, fighter, fighter + 1}
	if got := gids(); !slices.Equal(got, everyone) {
		t.Fatalf("with no seal the leg weighs %v, want %v", got, everyone)
	}
	ops.PlayerSealed = func(_ string, gid uint32) bool { return gid == fighter }
	if got, want := gids(), everyone[:2]; !slices.Equal(got, want) {
		t.Fatalf("with the fighter sealed the leg weighs %v, want %v", got, want)
	}
}
