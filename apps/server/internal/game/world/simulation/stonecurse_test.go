/*
===========================================================================

stonecurse_test.go - the stone curse refuses a player to a monster

The native mob target checks refuse a player whose stone instance stands
(char+0xC44); the acquisition scan and the area hostility judge both
project that branch through ordinaryPlayerHostility.

===========================================================================
*/

package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestStoneCursedPlayerIsNotHostile

A petrified player is refused by the hostility judge, passed over by
acquisition (a free player beside him is chosen instead), and refused as
an area candidate.
================
*/
func TestStoneCursedPlayerIsNotHostile(t *testing.T) {
	actor := monster.Instance{Ref: monster.MonsterRef{TidWord: 0x1c6}}
	from := monster.Pose{RegionID: monsterTestRegion, X: 1000, Z: 1000}
	cursed := playerPose{Gid: 17, StoneCursed: true,
		Pose: Spawn{RegionID: monsterTestRegion, X: 1005, Z: 1000}}
	free := playerPose{Gid: 18,
		Pose: Spawn{RegionID: monsterTestRegion, X: 1010, Z: 1000}}

	if ordinaryPlayerHostility(&actor, cursed) {
		t.Fatal("the hostility judge accepted a petrified player")
	}
	if !ordinaryPlayerHostility(&actor, free) {
		t.Fatal("the hostility judge refused a free player")
	}
	if _, ok := ordinaryPlayerAcquisition(&actor, from, []playerPose{cursed}, 100); ok {
		t.Fatal("acquisition chose a petrified player")
	}
	chosen, ok := ordinaryPlayerAcquisition(&actor, from, []playerPose{cursed, free}, 100)
	if !ok || chosen.Gid != free.Gid {
		t.Fatalf("acquisition chose %+v ok %v, want the free player 18", chosen, ok)
	}
	if MonsterAreaStrikes(actor, MonsterAreaCandidate{Gid: 17, StoneCursed: true}) {
		t.Fatal("the area judge accepted a petrified player")
	}
	if !MonsterAreaStrikes(actor, MonsterAreaCandidate{Gid: 17}) {
		t.Fatal("the area judge refused a free player")
	}
}
