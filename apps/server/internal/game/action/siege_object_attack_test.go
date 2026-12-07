/*
===========================================================================

siege_object_attack_test.go - a player's attack on a siege object (#5328)

A guard of guild 7 (in a union with guild 9; guild 8 is at guild war
with 7) under attack by players of every relation, at fortress war and
in peace, plus the flag's basic-attack rules at admission and at the
damage planner.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guildwar"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
siegeAttackFixture

A runtime with the siege relations of siegeobjecthostility_test.go:
guilds 7 and 9 in one union, guilds 7 and 8 at guild war, one fortress
whose war the test starts. The returned player is the attacker.
================
*/
func siegeAttackFixture(t *testing.T) (*Runtime, *enterworld.Character) {
	t.Helper()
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
	return rt, player
}

/*
================
siegeGuardTarget

A standing guard of the owner guild (zero owns nothing).
================
*/
func siegeGuardTarget(owner uint32) monster.Instance {
	return monster.Instance{Gid: 41, CurrentHP: 1000, SiegeGuildID: owner,
		Ref: monster.MonsterRef{TidWord: testGuardTidWord, TypeID4: testGuardTypeID4}}
}

/*
================
siegeFlagTarget

A flag of the owner guild.
================
*/
func siegeFlagTarget(owner uint32) monster.Instance {
	return monster.Instance{Gid: 42, CurrentHP: 1000, SiegeGuildID: owner,
		Ref: monster.MonsterRef{TidWord: testGuardTidWord, TypeID4: monster.SiegeFlagTID4}}
}

/*
================
siegeAttacker

The fixture player with a guild and a record: guild zero is guildless,
a penalty makes a murderer.
================
*/
func siegeAttacker(player *enterworld.Character, guild int64, murderer bool) *enterworld.Character {
	player.GuildID = nil
	if guild != 0 {
		player.GuildID = &guild
	}
	player.PK = nil
	if murderer {
		player.PK = &domain.PKRecord{Penalty: 1}
	}
	return player
}

/*
================
TestSiegeObjectAttackDuringWar

During the war the owner's guild and union refuse 0x303C, an enemy is
admitted, and a failed line of sight refuses 0x3042 - except to a flag.
================
*/
func TestSiegeObjectAttackDuringWar(t *testing.T) {
	for _, tc := range []struct {
		name     string
		guild    int64
		owner    uint32
		flag     bool
		lineSeen bool
		want     uint16
	}{
		{name: "own guild guard", guild: 7, owner: 7, lineSeen: true, want: siegeAllyRefused},
		{name: "union guard", guild: 9, owner: 7, lineSeen: true, want: siegeAllyRefused},
		{name: "enemy guard", guild: 10, owner: 7, lineSeen: true},
		{name: "guildless on enemy guard", owner: 7, lineSeen: true},
		{name: "enemy on ownerless guard", guild: 10, lineSeen: true},
		{name: "blocked enemy guard", guild: 10, owner: 7, want: siegeObjectTerrainRefused},
		{name: "blocked enemy flag", guild: 10, owner: 7, flag: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, player := siegeAttackFixture(t)
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
			if !tc.lineSeen {
				rt.LineOfSight = func(simulation.Spawn, simulation.NavOwner, simulation.Spawn) bool { return false }
			}
			target := siegeGuardTarget(tc.owner)
			if tc.flag {
				target = siegeFlagTarget(tc.owner)
			}
			attacker := siegeAttacker(player, tc.guild, false)
			if code := rt.monsterTargetRefusal(testDivision, attacker, target, 0); code != tc.want {
				t.Fatalf("attack answered %#x, want %#x", code, tc.want)
			}
		})
	}
}

/*
================
TestSiegeObjectAttackInPeace

Outside the war an ownerless guard refuses everyone 0x3043, the owner's
guild and union refuse 0x3042, and only a murderer or a guild-war enemy
of the owner is admitted.
================
*/
func TestSiegeObjectAttackInPeace(t *testing.T) {
	for _, tc := range []struct {
		name     string
		guild    int64
		murderer bool
		owner    uint32
		want     uint16
	}{
		{name: "ownerless guard, bystander", guild: 10, want: siegeObjectStrangerRefused},
		{name: "own guild", guild: 7, owner: 7, want: siegeObjectOwnSideRefused},
		{name: "union guild", guild: 9, owner: 7, want: siegeObjectOwnSideRefused},
		{name: "bystander", guild: 10, owner: 7, want: siegeObjectStrangerRefused},
		{name: "guildless bystander", owner: 7, want: siegeObjectStrangerRefused},
		{name: "murderer", guild: 10, murderer: true, owner: 7},
		{name: "guild war enemy", guild: 8, owner: 7},
		{name: "union murderer stays refused", guild: 9, murderer: true, owner: 7, want: siegeObjectOwnSideRefused},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, player := siegeAttackFixture(t)
			attacker := siegeAttacker(player, tc.guild, tc.murderer)
			if code := rt.monsterTargetRefusal(testDivision, attacker, siegeGuardTarget(tc.owner), 0); code != tc.want {
				t.Fatalf("attack answered %#x, want %#x", code, tc.want)
			}
		})
	}
}

/*
================
TestSiegeFlagTakesOnlyBasicAttacks

During the war a skill aimed at an enemy flag refuses 0x3006 while the
basic attack is admitted; the damage planner gives a flag to no hit but
a player's own basic attack, from any lane.
================
*/
func TestSiegeFlagTakesOnlyBasicAttacks(t *testing.T) {
	textdataDir := gamedatatest.TextdataDir(t)
	rt := NewRuntime(&enterworld.Deps{
		Items:  enterworld.NewTextdataItems(textdataDir),
		Skills: enterworld.NewTextdataSkills(textdataDir),
	}, nil)
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
	c := shippedEuropeanSwordsman()
	basic, _, why := rt.resolveBasicAttack(c)
	if why != "" {
		t.Fatalf("no basic attack: %s", why)
	}
	flag := siegeFlagTarget(8)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	if code := rt.siegeFlagSkillRefusal(testDivision, c, flag, basic.ID+1); code != siegeFlagSkillRefused {
		t.Fatalf("a skill on a flag = %#x, want %#x", code, siegeFlagSkillRefused)
	}
	if code := rt.siegeFlagSkillRefusal(testDivision, c, flag, basic.ID); code != 0 {
		t.Fatalf("a basic attack on a flag = %#x, want admitted", code)
	}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
	if code := rt.siegeFlagSkillRefusal(testDivision, c, flag, basic.ID+1); code != 0 {
		t.Fatalf("a skill on a flag in peace = %#x, want admitted (the hit rule takes the damage)", code)
	}
	player := monsterImpactCaster{character: c}
	if rt.siegeFlagImpactRefused(player, basic, flag) {
		t.Fatal("the player's basic attack was refused a plan")
	}
	if !rt.siegeFlagImpactRefused(player, enterworld.SkillRow{ID: basic.ID + 1}, flag) {
		t.Fatal("a player's skill planned damage on a flag")
	}
	if !rt.siegeFlagImpactRefused(monsterImpactCaster{owner: c}, basic, flag) {
		t.Fatal("a companion's hit planned damage on a flag")
	}
	if !rt.siegeFlagImpactRefused(monsterImpactCaster{}, basic, flag) {
		t.Fatal("an unattributed hit planned damage on a flag")
	}
	if rt.siegeFlagImpactRefused(player, enterworld.SkillRow{ID: basic.ID + 1}, siegeGuardTarget(8)) {
		t.Fatal("a guard was refused skill damage")
	}
}

/*
================
TestSiegeFlagPlansNoSkillDamage

The planner itself: a skill plans nothing against a flag standing in
the population, while the same skill plans against a guard.
================
*/
func TestSiegeFlagPlansNoSkillDamage(t *testing.T) {
	tuneFlag := func(ref *monster.MonsterRef) {
		ref.TidWord = testGuardTidWord
		ref.TypeID4 = monster.SiegeFlagTID4
	}
	rt, clock, character, flag := newCombatTestRuntimeMonsterTuned(t, 100, 1, 0, tuneFlag)
	if _, planned := rt.planMonsterImpacts(testDivision, character, enterworld.SkillRow{}, flag,
		[]combat.Result{{Damage: 10}}, clock.NowMs()); planned {
		t.Fatal("a skill planned damage on a flag")
	}
	rt, clock, character, guard := newCombatTestRuntimeMonsterTuned(t, 100, 1, testGuardTypeID4, nil)
	if _, planned := rt.planMonsterImpacts(testDivision, character, enterworld.SkillRow{}, guard,
		[]combat.Result{{Damage: 10}}, clock.NowMs()); !planned {
		t.Fatal("a skill planned no damage on a guard")
	}
}
