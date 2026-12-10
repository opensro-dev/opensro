/*
===========================================================================

fgw_honor_test.go - the Forgotten World boss honor

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// fgwTestWorld is INS_GOD_TOGUI_35_50_LEVEL_1, a Forgotten World layer.
	fgwTestWorld instance.DefinitionID = 63
	// fgwTestUniqueGrade is the grade-3 unique byte.
	fgwTestUniqueGrade = 3
	fgwTestKillMs      = 1_000_000
)

/*
================
fgwBossFixture

A party of four in a Forgotten World layer: a damage dealer, a healer,
a member who only stood by and a member who healed long before the
kill. The two healers' heals go through the real heal hook.
================
*/
func fgwBossFixture(t *testing.T) (*Runtime, *fakeHonorAwards, rewardRoster, simulation.MonsterDamageResult, simulation.Spawn, []*enterworld.Character) {
	t.Helper()
	layer := instance.Pack(fgwTestWorld, 1)
	party := []*enterworld.Character{
		instanceWorldTestCharacter(1, "Dealer"), instanceWorldTestCharacter(2, "Healer"),
		instanceWorldTestCharacter(3, "Idle"), instanceWorldTestCharacter(4, "Late"),
	}
	rt := NewRuntime(&enterworld.Deps{Characters: enterworld.StaticCharacterSource{testDivision: party}}, nil)
	awards := &fakeHonorAwards{rewards: map[string]int64{honor.SourceFGWBoss: 4}}
	rt.HonorAwards = awards
	members := RewardParty{LeaderID: enterworld.ObjectIDForCharacter(party[0])}
	roster := rewardRoster{division: testDivision, actors: map[uint32]rewardActor{}}
	for _, c := range party {
		packed := uint32(layer)
		c.World.PackedInstance = &packed
		gid := enterworld.ObjectIDForCharacter(c)
		members.Members = append(members.Members, gid)
		roster.actors[gid] = rewardActor{world: uint32(layer), character: c, party: &members}
	}
	rt.RewardParties = func(string) []RewardParty { return []RewardParty{members} }
	rt.noteFGWHeal(testDivision, party[1], party[0], fgwTestKillMs-1_000)
	rt.noteFGWHeal(testDivision, party[3], party[0], fgwTestKillMs-fgwBossHealWindowMs-1)

	boss := monster.Instance{Gid: 900}
	boss.Ref.Codename, boss.Ref.MonsterType = "MOB_FGW_TEST_BOSS", fgwTestUniqueGrade
	impact := simulation.MonsterDamageResult{Fatal: true, Population: instance.Lease{ID: layer}, Instance: boss,
		Contributions: []simulation.MonsterContribution{{CreditGID: enterworld.ObjectIDForCharacter(party[0]), Damage: 50}}}
	at := rt.liveSpawn(simulation.WorldKey(testDivision, party[0].Name), party[0], fgwTestKillMs)
	return rt, awards, roster, impact, at, party
}

/*
================
TestFGWBossKillPaysDealersAndFightHealers

The dealer and the healer who healed during the fight earn 4 each; the
member who stood by and the one whose heal fell outside the window earn
nothing, and nobody earns twice.
================
*/
func TestFGWBossKillPaysDealersAndFightHealers(t *testing.T) {
	rt, awards, roster, impact, at, party := fgwBossFixture(t)
	settlement := monsterSettlement{uniqueHonor: rt.planFGWBossHonor(testDivision, roster, impact, at, fgwTestKillMs)}
	rt.payNasrunUniqueHonor(nil, &settlement, fgwTestKillMs)
	rt.payNasrunUniqueHonor(nil, &settlement, fgwTestKillMs)

	want := map[int64]int64{party[0].ID: 4, party[1].ID: 4, party[2].ID: 0, party[3].ID: 0}
	for id, points := range want {
		got, count := honorPaid(awards, id, honor.SourceFGWBoss)
		if got != points || count > 1 {
			t.Fatalf("character %d earned %d in %d awards, want %d once", id, got, count, points)
		}
	}
}

/*
================
TestFGWBossHonorOnlyForForgottenWorldUniques

A unique outside a Forgotten World layer, a non-unique inside one and a
kill without the honor engine plan nothing.
================
*/
func TestFGWBossHonorOnlyForForgottenWorldUniques(t *testing.T) {
	rt, _, roster, impact, at, _ := fgwBossFixture(t)
	outside := impact
	outside.Population.ID = instance.ID(domain.DefaultWorldInstance)
	common := impact
	common.Instance.Ref.MonsterType = 0
	for name, kill := range map[string]simulation.MonsterDamageResult{"outside": outside, "common": common} {
		if plans := rt.planFGWBossHonor(testDivision, roster, kill, at, fgwTestKillMs); len(plans) != 0 {
			t.Fatalf("%s kill planned %d awards, want none", name, len(plans))
		}
	}
	rt.HonorAwards = nil
	if plans := rt.planFGWBossHonor(testDivision, roster, impact, at, fgwTestKillMs); len(plans) != 0 {
		t.Fatalf("a kill without the honor engine planned %d awards", len(plans))
	}
}
