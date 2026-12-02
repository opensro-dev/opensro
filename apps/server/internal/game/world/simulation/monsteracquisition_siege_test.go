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

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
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
	judge := func(candidate siegeCandidate, body bool) bool { return hostile[candidate.Gid] && body }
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
	friendly := func(siegeCandidate, bool) bool { return false }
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

/*
================
TestSiegeObjectQueryTakesNearestHostileSiegeObject

The siege-object half of mask 0x11: an enemy guild's tablet monster
nearer than its guard wins over both, an own-guild guard and a friendly
player nearer still are passed over, and a hostile player nearer than
every siege object wins the mixed ranking (#5095).
================
*/
func TestSiegeObjectQueryTakesNearestHostileSiegeObject(t *testing.T) {
	from := monster.Pose{RegionID: monsterTestRegion, X: 1000, Z: 1000}
	actor := siegeTestActor()
	at := func(x, y float64) Spawn { return Spawn{RegionID: monsterTestRegion, X: 1000 + x, Y: y, Z: 1000} }
	view := []playerPose{
		{Gid: 1, Pose: at(5, 0)}, // a friendly player, nearest of all
		{Gid: 101, Pose: at(10, 0), SiegeMonster: true, SiegeGuildID: 7},
		{Gid: 102, Pose: at(20, 0), SiegeMonster: true, SiegeGuildID: 9},
		{Gid: 103, Pose: at(30, 0), SiegeMonster: true, SiegeGuildID: 8},
		{Gid: 104, Pose: at(1, 200), SiegeMonster: true, SiegeGuildID: 8}, // out of 3D sight
	}
	judge := func(candidate siegeCandidate, body bool) bool {
		return candidate.Monster && body && candidate.GuildID != 7
	}
	if got, ok := nearestEligiblePlayer(&actor, from, view, 115, judge); !ok || got.Gid != 102 {
		t.Fatalf("took %d (%v), want the enemy tablet monster 102", got.Gid, ok)
	}
	// A body the war branch refuses passes the judge false: the next wins.
	view[2].NativeBodyStatus = 3
	if got, ok := nearestEligiblePlayer(&actor, from, view, 115, judge); !ok || got.Gid != 103 {
		t.Fatalf("took %d (%v), want 103 past a protected body", got.Gid, ok)
	}
	mixed := func(candidate siegeCandidate, body bool) bool {
		if candidate.Monster {
			return body && candidate.GuildID != 7
		}
		return candidate.Gid == 1
	}
	if got, ok := nearestEligiblePlayer(&actor, from, view, 115, mixed); !ok || got.Gid != 1 {
		t.Fatalf("took %d (%v), want the nearer hostile player 1", got.Gid, ok)
	}
}

/*
================
TestSiegeFoesProjectsOnlySiegeObjects

The foe projection of the siege view: enemy guards and tablet monsters
of the actor's own population, never a siege flag, a dead siege object
or the actor itself; the object it already fights joins wherever it
stands (#5095).
================
*/
func TestSiegeFoesProjectsOnlySiegeObjects(t *testing.T) {
	const division = "siege"
	refs := map[uint32]monster.MonsterRef{
		11: {RefObjID: 11, Codename: "COS_GUARD_TEST", TidWord: 0x246, TypeID4: 1, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20, BodyRadius: 4},
		12: {RefObjID: 12, Codename: "MOB_FW_TEST", TidWord: 0x246, TypeID4: 3, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20, BodyRadius: 4},
		13: {RefObjID: 13, Codename: "FW_FLAG_TEST", TidWord: 0x246, TypeID4: 2, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20, BodyRadius: 4},
	}
	state := NewMonsterState(monster.TemplateFromParts(refs, []monster.NestRow{{
		SpawnPoint: monster.SpawnPoint{RefObjID: 11, RegionID: 0x655e, X: 5000, Y: 20, Z: 5000},
		MaxCount:   1,
	}}))
	state.SetRandomSource(func() float64 { return 0.5 })
	state.StartDivision(division)
	state.AdvancePopulation(state.CurrentTimeMillis())
	lease, exists := state.PopulationLease(division, instance.ID(domain.DefaultWorldInstance))
	if !exists {
		t.Fatal("the default population is absent")
	}
	spawn := func(code string, x float64, guild uint32) uint32 {
		t.Helper()
		gid, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{
			Division: division, Population: lease, Codename: code,
			Position: Spawn{RegionID: 0x655e, X: x, Y: 20, Z: 450}, FixedPosition: true,
			NowMs: 1000, SiegeGuildID: guild,
		})
		if !ok {
			t.Fatalf("spawn %s refused", code)
		}
		return gid
	}
	seeker := spawn("COS_GUARD_TEST", 900, 7)
	enemyGuard := spawn("COS_GUARD_TEST", 910, 8)
	enemyTablet := spawn("MOB_FW_TEST", 920, 8)
	spawn("FW_FLAG_TEST", 905, 8)
	farEnemy := spawn("COS_GUARD_TEST", 1500, 8)
	deadEnemy := spawn("COS_GUARD_TEST", 915, 8)
	if _, ok := state.ApplyDamage(division, deadEnemy, 100000); !ok {
		t.Fatal("the dead foe's damage was refused")
	}
	from := monster.Pose{RegionID: 0x655e, X: 900, Y: 20, Z: 450}
	foes := state.siegeFoes(division, seeker, from, 0, 200, 2000)
	got := map[uint32]playerPose{}
	for _, foe := range foes {
		got[foe.Gid] = foe
	}
	if len(got) != 2 || !got[enemyGuard].SiegeMonster || !got[enemyTablet].SiegeMonster ||
		got[enemyGuard].SiegeGuildID != 8 || got[enemyTablet].SiegeGuildID != 8 {
		t.Fatalf("foes %+v, want only the enemy guard %d and tablet %d of guild 8", foes, enemyGuard, enemyTablet)
	}
	foes = state.siegeFoes(division, seeker, from, farEnemy, 200, 2000)
	found := false
	for _, foe := range foes {
		found = found || foe.Gid == farEnemy
	}
	if !found {
		t.Fatalf("current foe %d missing from %+v", farEnemy, foes)
	}
}
