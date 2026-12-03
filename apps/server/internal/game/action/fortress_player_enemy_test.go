/*
===========================================================================

fortress_player_enemy_test.go - the fortress world's enemy test in the attack check

During a fortress war a player of another guild outside the attacker's
union is an enemy in the fortress world, with no level floor; the attack
check admits it before the aggression map, the level floors and the PK
limits (#5109).

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
)

const (
	fortressEnemyOwnGuild    = int64(7) // the attacker's guild
	fortressEnemyOtherGuild  = int64(8) // an unallied guild
	fortressEnemyAlliedGuild = int64(9) // in the attacker's union
	fortressEnemyLowLevel    = int64(1) // under the normal level-20 floor
)

/*
================
fortressEnemyPair

Two neutral players in a fortress world, in different unallied guilds,
during an active fortress war. Guild 9 is in the attacker's union.
================
*/
func fortressEnemyPair(t *testing.T) (*Runtime, int64, *domain.Character, *domain.Character) {
	t.Helper()
	rt, clock, a, v := newPvpPair(t)
	packed := uint32(instance.Pack(2, 1))
	if world, found := instance.Lookup(instance.ID(packed).Definition()); !found || !world.Siege() {
		t.Fatal("fixture requires a siege world")
	}
	a.World.PackedInstance, v.World.PackedInstance = &packed, &packed
	a.GuildID, v.GuildID = testInt64(fortressEnemyOwnGuild), testInt64(fortressEnemyOtherGuild)
	a.Aggressions, v.Aggressions = nil, nil
	rt.Unions = union.New()
	if _, err := rt.Unions.Join(testDivision, fortressEnemyOwnGuild, fortressEnemyAlliedGuild); err != nil {
		t.Fatal(err)
	}
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	return rt, clock.NowMs(), a, v
}

/*
================
TestFortressWarAdmitsOpposingGuildPlayers

No level floor, no PK limit, and an area strikes the opposing player.
================
*/
func TestFortressWarAdmitsOpposingGuildPlayers(t *testing.T) {
	rt, now, a, v := fortressEnemyPair(t)
	a.Level, v.Level = testInt64(fortressEnemyLowLevel), testInt64(playerCombatMinimumLevel)
	if code := rt.playerAttackRefusal(testDivision, a, v, now, 0); code != 0 {
		t.Fatalf("a level-1 attacker was refused %#x", code)
	}
	a.Level, v.Level = v.Level, a.Level
	if code := rt.playerAttackRefusal(testDivision, a, v, now, 0); code != 0 {
		t.Fatalf("a level-1 target was refused %#x", code)
	}
	v.Level = testInt64(playerCombatMinimumLevel)
	for _, flags := range []uint8{playerAttackArea, petAttackArea} {
		if code := rt.playerAttackRefusal(testDivision, a, v, now, flags); code != 0 {
			t.Fatalf("an area (flags %d) spared the opposing player: %#x", flags, code)
		}
	}
	a.PK = &domain.PKRecord{Penalty: playerCombatMaxPenalty}
	if code := rt.playerAttackRefusal(testDivision, a, v, now, 0); code != 0 {
		t.Fatalf("the PK limit refused an enemy: %#x", code)
	}
}

/*
================
TestFortressWarSparesOwnSide

During the war the own guild and the union refuse a direct attack with
the ally code 0x303C (#5328), while an area still only spares them;
when no war runs or outside the fortress world everyone stays neutral
and the level floor refuses them as before.
================
*/
func TestFortressWarSparesOwnSide(t *testing.T) {
	cases := []struct {
		name   string
		setup  func(rt *Runtime, a, v *domain.Character)
		direct uint16
	}{
		{"same guild", func(_ *Runtime, _, v *domain.Character) { v.GuildID = testInt64(fortressEnemyOwnGuild) }, siegeAllyRefused},
		{"same union", func(_ *Runtime, _, v *domain.Character) { v.GuildID = testInt64(fortressEnemyAlliedGuild) }, siegeAllyRefused},
		{"no war", func(rt *Runtime, _, _ *domain.Character) {
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
		}, 0x3016},
		{"outside the fortress", func(_ *Runtime, a, v *domain.Character) {
			a.World.PackedInstance, v.World.PackedInstance = nil, nil
		}, 0x3016},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, now, a, v := fortressEnemyPair(t)
			tc.setup(rt, a, v)
			a.Level, v.Level = testInt64(fortressEnemyLowLevel), testInt64(playerCombatMinimumLevel)
			if code := rt.playerAttackRefusal(testDivision, a, v, now, 0); code != tc.direct {
				t.Fatalf("level-1 attacker answered %#x, want %#x", code, tc.direct)
			}
			a.Level = testInt64(playerCombatMinimumLevel)
			if code := rt.playerAttackRefusal(testDivision, a, v, now, playerAttackArea); code == 0 {
				t.Fatal("an area struck a neutral player")
			}
		})
	}
}
