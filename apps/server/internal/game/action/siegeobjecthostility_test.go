/*
===========================================================================

siegeobjecthostility_test.go - the siege-object rule toward a player (#4969)

A guard or tablet monster of guild 7 (in a union with guild 9; guild 8 is
at guild war with 7) judges one player under every guild relation, at
fortress war and in peace.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guildwar"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
siegeUnionStore

One stored union: guilds 7 and 9.
================
*/
type siegeUnionStore struct{ domain.AllianceStore }

/*
================
Alliances
================
*/
func (siegeUnionStore) Alliances(string) ([]domain.AllianceRecord, error) {
	return []domain.AllianceRecord{{AllianceID: 1, Guilds: [8]int64{7, 9}}}, nil
}

/*
================
TestSiegeObjectHostileToPlayer
================
*/
func TestSiegeObjectHostileToPlayer(t *testing.T) {
	const ownerGuild = 7
	for _, tc := range []struct {
		name     string
		war      bool
		guild    int64 // zero: guildless
		murderer bool
		body     bool
		owner    uint32
		want     bool
	}{
		{name: "war enemy guild", war: true, guild: 8, body: true, owner: ownerGuild, want: true},
		{name: "war guildless", war: true, body: true, owner: ownerGuild, want: true},
		{name: "war own guild", war: true, guild: 7, body: true, owner: ownerGuild},
		{name: "war union guild", war: true, guild: 9, body: true, owner: ownerGuild},
		{name: "war body refused", war: true, guild: 8, owner: ownerGuild},
		{name: "war no owner guild", war: true, guild: 8, body: true},
		{name: "peace plain player", guild: 10, body: true, owner: ownerGuild},
		{name: "peace murderer", guild: 10, murderer: true, owner: ownerGuild, want: true},
		{name: "peace guild war", guild: 8, owner: ownerGuild, want: true},
		{name: "peace union murderer", guild: 9, murderer: true, owner: ownerGuild},
		{name: "peace own guild murderer", guild: 7, murderer: true, owner: ownerGuild},
		{name: "peace no owner guild", guild: 8, murderer: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, _, _, player := newPvpPair(t)
			var err error
			if rt.GuildWars, err = guildwar.New(testDivision, warRelationStore{}); err != nil {
				t.Fatal(err)
			}
			rt.Unions = union.New()
			if err := rt.Unions.Restore(testDivision, siegeUnionStore{}); err != nil {
				t.Fatal(err)
			}
			rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
			if tc.war {
				rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
			}
			player.GuildID = nil
			if tc.guild != 0 {
				player.GuildID = testInt64(tc.guild)
			}
			player.PK = nil
			if tc.murderer {
				player.PK = &domain.PKRecord{Penalty: 10}
			}
			gid := enterworld.ObjectIDForCharacter(player)
			if got := rt.SiegeObjectHostile(testDivision, tc.owner, gid, tc.body); got != tc.want {
				t.Fatalf("hostile = %v, want %v", got, tc.want)
			}
		})
	}
}

/*
================
TestSiegeObjectHostileToMonster

A guard of guild 7 (in a union with guild 9) judges another guild's
siege object: at fortress war an enemy guild's object is hostile, its
own and its union's are not, and in peace no siege object is (#5095).
================
*/
func TestSiegeObjectHostileToMonster(t *testing.T) {
	for _, tc := range []struct {
		name      string
		war       bool
		owner     uint32
		candidate uint32
		body      bool
		want      bool
	}{
		{name: "war enemy guild", war: true, owner: 7, candidate: 8, body: true, want: true},
		{name: "war own guild", war: true, owner: 7, candidate: 7, body: true},
		{name: "war union guild", war: true, owner: 7, candidate: 9, body: true},
		{name: "war guildless object", war: true, owner: 7, candidate: 0, body: true},
		{name: "war body refused", war: true, owner: 7, candidate: 8},
		{name: "war no owner guild", war: true, owner: 0, candidate: 8, body: true},
		{name: "peace enemy guild", owner: 7, candidate: 8, body: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, _, _, _ := newPvpPair(t)
			rt.Unions = union.New()
			if err := rt.Unions.Restore(testDivision, siegeUnionStore{}); err != nil {
				t.Fatal(err)
			}
			rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
			if tc.war {
				rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
			}
			if got := rt.SiegeObjectHostileMonster(testDivision, tc.owner, tc.candidate, tc.body); got != tc.want {
				t.Fatalf("hostile = %v, want %v", got, tc.want)
			}
		})
	}
}

/*
================
TestSiegeMonsterFight

Two enemy guilds' guards stand in one population at fortress war: one
guard's attack lands on the other and the struck guard records it as
its opponent, while its own guild's guard is never a target (#5095).
================
*/
func TestSiegeMonsterFight(t *testing.T) {
	rt, clock, _, original := newCombatTestRuntime(t, 1000)
	skills := rt.deps.SkillData().(staticSkillSource)
	attack := skills[temptationAttackSkill]
	attack.Attack.Min, attack.Attack.Max, attack.Attack.Percent = 5, 5, 100
	skills[temptationAttackSkill] = attack
	ref := original.Ref
	ref.RefObjID, ref.Codename = 21, "COS_GUARD_TEST"
	ref.TidWord, ref.TypeID4 = 0x246, 1
	ref.DefaultSkillIDs = [10]uint32{temptationAttackSkill}
	state := simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{ref.RefObjID: ref}, nil))
	state.SetTimeSource(clock.Now)
	state.SetRandomSource(func() float64 { return 0 })
	state.SetAbnormalContext(monsterAbnormalContext{rt})
	rt.Monsters = state
	state.StartDivision(testDivision)
	lease, ok := state.PopulationLease(testDivision, instance.ID(domain.DefaultWorldInstance))
	if !ok {
		t.Fatal("the default population is absent")
	}
	spawn := func(offset float64, guild uint32) uint32 {
		t.Helper()
		gid, spawned := state.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
			Division: testDivision, Population: lease, Codename: ref.Codename,
			Position:      simulation.Spawn{RegionID: original.Spawn.RegionID, X: original.Spawn.X + offset, Y: original.Spawn.Y, Z: original.Spawn.Z},
			FixedPosition: true, NowMs: clock.NowMs(), SiegeGuildID: guild,
		})
		if !spawned {
			t.Fatal("the guard spawn was refused")
		}
		return gid
	}
	attackerGid, enemyGid, ownGid := spawn(0, 7), spawn(2, 8), spawn(4, 7)
	rt.Unions = union.New()
	if err := rt.Unions.Restore(testDivision, siegeUnionStore{}); err != nil {
		t.Fatal(err)
	}
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	attacker, ok := state.Get(testDivision, attackerGid)
	if !ok {
		t.Fatal("the attacking guard is absent")
	}
	now := clock.NowMs()
	if _, admitted := rt.monsterFightAdmitted(testDivision, attacker, enemyGid); !admitted {
		t.Fatal("the enemy guard was not admitted as a fight target")
	}
	if result := rt.MonsterBasicAttack(testDivision, attacker, enemyGid, temptationAttackSkill, now); !result.Accepted {
		t.Fatalf("the siege hit was not accepted: %+v", result)
	}
	enemy, _ := state.Get(testDivision, enemyGid)
	if enemy.CurrentHP >= enemy.EffectiveMaxHP() {
		t.Fatal("the enemy guard took no damage")
	}
	if enemy.Opponents[0].GID != attackerGid && enemy.Opponents[1].GID != attackerGid {
		t.Fatalf("the struck guard's opponents %+v do not name the attacker %d", enemy.Opponents, attackerGid)
	}
	if _, admitted := rt.monsterFightAdmitted(testDivision, attacker, ownGid); admitted {
		t.Fatal("its own guild's guard was admitted as a fight target")
	}
	before, _ := state.Get(testDivision, ownGid)
	if result := rt.MonsterBasicAttack(testDivision, attacker, ownGid, temptationAttackSkill, now); result.Accepted {
		t.Fatal("its own guild's guard was struck")
	}
	after, _ := state.Get(testDivision, ownGid)
	if after.CurrentHP != before.CurrentHP {
		t.Fatal("its own guild's guard lost HP")
	}
}
