package simulation

import (
	"slices"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestKillCreditsReadTheLedgerBeforeTheKill

The credits read before the fatal hit name what the fatal result carries:
the damage rows, the ledger's party by its key and its solo entry by its
player.
================
*/
func TestKillCreditsReadTheLedgerBeforeTheKill(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	state.SetEnragedEntryResolver(func(_ string, gid uint32) uint64 {
		if gid == enragedTestPlayer {
			return ledgerPartyA
		}
		return 0
	})
	gid := spawnEnragedForTest(t, state, lease, nil)
	hit(t, state, gid, 3000, 500, enragedTestPlayer)
	hit(t, state, gid, 2500, 400, ledgerSecondPlayer)
	credits := state.KillCredits(enragedTestDivision, gid)
	if credits.Population != lease {
		t.Fatalf("population = %+v, want %+v", credits.Population, lease)
	}
	if !slices.Equal(credits.Parties, []uint64{ledgerPartyA}) {
		t.Fatalf("ledger parties = %v, want %d", credits.Parties, ledgerPartyA)
	}
	for _, player := range []uint32{enragedTestPlayer, ledgerSecondPlayer} {
		if !slices.Contains(credits.GIDs, player) {
			t.Fatalf("credits = %v, want player %d", credits.GIDs, player)
		}
	}
}

/*
================
TestKillCreditsFollowTheLinkedBody

A god's death kills its body, so the body's damage rows count on the god;
the god's never count on the body, whose death strikes nobody.
================
*/
func TestKillCreditsFollowTheLinkedBody(t *testing.T) {
	const bodyStriker = linkedKillerGID + 1
	s, god, _, _ := templeGodFixture(t, "MOB_GOD_TEST", "MOB_BODY_TEST")
	state := s.populationForObject("summon", god.Gid)
	body := monster.Instance{Gid: god.Gid + 1}
	state.linkSummonedPair(god.Gid, body.Gid)
	state.recordContribution(god.Gid, linkedKillerGID, 5)
	state.recordContribution(body.Gid, bodyStriker, 5)
	if got := s.KillCredits("summon", god.Gid).GIDs; !slices.Equal(got, []uint32{linkedKillerGID, bodyStriker}) {
		t.Fatalf("the god's credits = %v, want its own striker and the body's", got)
	}
}

/*
================
TestAbnormalPlanCanKillMatchesTheCommit
================
*/
func TestAbnormalPlanCanKillMatchesTheCommit(t *testing.T) {
	for _, test := range []struct {
		hp     uint32
		damage []uint32
		want   bool
	}{{100, nil, false}, {100, []uint32{40, 59}, false}, {100, []uint32{40, 60}, true}, {100, []uint32{1 << 31, 1 << 31}, true}} {
		plan := MonsterAbnormalPlan{beforeHP: test.hp}
		for _, damage := range test.damage {
			plan.Effects.Hits = append(plan.Effects.Hits, MonsterAbnormalHit{Damage: damage})
		}
		if got := plan.CanKill(); got != test.want {
			t.Errorf("HP %d, ticks %v: CanKill = %v, want %v", test.hp, test.damage, got, test.want)
		}
	}
}
