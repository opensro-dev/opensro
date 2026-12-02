/*
===========================================================================

monsteracquisition_siege_test.go - target selector 5, the siege-object query

A fortress guard or tablet monster (tactics flag 0x100) takes the nearest
player its owner guild's rule calls hostile. Companions are not in the
query's type mask, the distance is the native 3D actor distance, and an
actor without the owner-guild rule picks nobody (#4969).

===========================================================================
*/

package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
siegeTestActor

A tablet monster's tactics word (MOB_FW_*, 0x110) owned by guild 7.
================
*/
func siegeTestActor() monster.Instance {
	actor := monster.Instance{SiegeGuildID: 7}
	actor.Nest.NativeTacticsFlags = 0x110
	return actor
}

/*
================
siegeTestPlayers

Gid 1 nearest (friendly), 2 next, 3 farther, 4 a companion of 2 nearer
than all, 5 above the actor and out of 3D sight.
================
*/
func siegeTestPlayers() []playerPose {
	at := func(x, y float64) Spawn { return Spawn{RegionID: monsterTestRegion, X: 1000 + x, Y: y, Z: 1000} }
	return []playerPose{
		{Gid: 1, Pose: at(10, 0)},
		{Gid: 2, Pose: at(30, 0)},
		{Gid: 3, Pose: at(60, 0)},
		{Gid: 4, Pose: at(5, 0), OwnerGid: 2},
		{Gid: 5, Pose: at(1, 200)},
	}
}

/*
================
TestSiegeObjectQueryTakesNearestHostilePlayer
================
*/
func TestSiegeObjectQueryTakesNearestHostilePlayer(t *testing.T) {
	from := monster.Pose{RegionID: monsterTestRegion, X: 1000, Z: 1000}
	hostile := map[uint32]bool{2: true, 3: true, 4: true, 5: true}
	judge := func(gid uint32, body bool) bool { return hostile[gid] && body }
	actor := siegeTestActor()
	players := siegeTestPlayers()
	if got, ok := nearestEligiblePlayer(&actor, from, players, 115, judge); !ok || got.Gid != 2 {
		t.Fatalf("took %d (%v), want the nearest hostile player 2", got.Gid, ok)
	}
	// A body the war branch refuses passes the judge false: the next wins.
	players[1].NativeBodyStatus = 3
	if got, ok := nearestEligiblePlayer(&actor, from, players, 115, judge); !ok || got.Gid != 3 {
		t.Fatalf("took %d (%v), want 3 past a protected body", got.Gid, ok)
	}
	if got, ok := nearestEligiblePlayer(&actor, from, players, 115, nil); ok {
		t.Fatalf("without the owner-guild rule took %d", got.Gid)
	}
}

/*
================
TestSiegeObjectQueryOnlyFriendsInSight

Every player in sight is friendly: the actor takes nobody, never the
ordinary monster rule's choice.
================
*/
func TestSiegeObjectQueryOnlyFriendsInSight(t *testing.T) {
	from := monster.Pose{RegionID: monsterTestRegion, X: 1000, Z: 1000}
	actor := siegeTestActor()
	friendly := func(uint32, bool) bool { return false }
	if got, ok := nearestEligiblePlayer(&actor, from, siegeTestPlayers(), 115, friendly); ok {
		t.Fatalf("took friendly player %d", got.Gid)
	}
}

/*
================
TestSiegeJudgeBindsDivisionAndOwnerGuild

The tactics acquisition asks the installed rule with its division and
the actor's owner guild.
================
*/
func TestSiegeJudgeBindsDivisionAndOwnerGuild(t *testing.T) {
	type ask struct {
		division     string
		guild, gid   uint32
		bodyAdmitted bool
	}
	var asked []ask
	ops := &MonsterMoverOps{SiegeObjectHostile: func(division string, guild, gid uint32, body bool) bool {
		asked = append(asked, ask{division, guild, gid, body})
		return gid == 3
	}}
	actor := siegeTestActor()
	from := monster.Pose{RegionID: monsterTestRegion, X: 1000, Z: 1000}
	got, ok := ops.acquireSightTarget(monsterTestDivision, &actor, from, siegeTestPlayers(), monster.Tactics{SightRange: 115})
	if !ok || got.Gid != 3 {
		t.Fatalf("took %d (%v), want 3", got.Gid, ok)
	}
	if len(asked) == 0 || asked[0] != (ask{monsterTestDivision, 7, asked[0].gid, true}) {
		t.Fatalf("asked %+v, want division %q and guild 7", asked, monsterTestDivision)
	}
	for _, a := range asked {
		if a.gid == 4 {
			t.Fatal("a companion was offered to the siege query")
		}
	}
}
