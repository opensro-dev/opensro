/*
===========================================================================

enraged_honor_test.go - an Enraged unique's ranked Activity Honor

Every eligible member of a rank plans its rank's points under the
enraged-unique source, once per kill; the Devil's Spirit honor
(nasrun-unique) is not planned beside it; the payment credits the
weekly ranking; a rank without points plans none; a GM-spawned unique
pays nothing.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
enragedHonorFixture

The Enraged fixture as a Devil's Spirit unique with ranked honor 6 / 4 / 2.
================
*/
func enragedHonorFixture(t *testing.T) *enragedFixture {
	t.Helper()
	f := newEnragedFixture(t)
	f.mob.Ref.Codename, f.mob.Ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	f.rt.NasrunUniqueRewards = true
	f.killer.AccountID, f.rival.AccountID = "acct-killer", "acct-rival"
	answer := f.rt.EnragedUniqueKilled(EnragedKill{})
	answer.Honor = []int64{6, 4, 2}
	f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return answer }
	return f
}

/*
================
settleRivalFirst

The rival ranks first (900), the killer second (100).
================
*/
func (f *enragedFixture) settleRivalFirst() monsterSettlement {
	rival, killer := f.gid(f.rival), f.gid(f.killer)
	return f.settle([]simulation.EnragedTally{
		{Entry: simulation.EnragedEntry{Solo: killer}, Damage: 100, FirstHitMs: 1, ByCredit: map[uint32]uint64{killer: 100}},
		{Entry: simulation.EnragedEntry{Solo: rival}, Damage: 900, FirstHitMs: 2, ByCredit: map[uint32]uint64{rival: 900}},
	})
}

/*
================
honorByCharacter

The settlement's planned points by character, per source.
================
*/
func honorByCharacter(plans []killHonorPlan) map[string]map[int64]int64 {
	out := map[string]map[int64]int64{}
	for _, plan := range plans {
		if out[plan.source] == nil {
			out[plan.source] = map[int64]int64{}
		}
		out[plan.source][plan.character.ID] += plan.points
	}
	return out
}

/*
================
pointsIn

Every planned point of one source.
================
*/
func pointsIn(byCharacter map[int64]int64) int64 {
	var total int64
	for _, points := range byCharacter {
		total += points
	}
	return total
}

/*
================
TestEnragedRanksPlanTheirHonor
================
*/
func TestEnragedRanksPlanTheirHonor(t *testing.T) {
	f := enragedHonorFixture(t)
	out := f.settleRivalFirst()
	planned := honorByCharacter(out.uniqueHonor)
	if planned[honor.SourceNasrunUnique] != nil {
		t.Fatalf("the Devil's Spirit honor was planned beside the ranked honor: %v", planned[honor.SourceNasrunUnique])
	}
	ranked := planned[honor.SourceEnragedUnique]
	if ranked[f.rival.ID] != 6 || ranked[f.killer.ID] != 4 || len(ranked) != 2 {
		t.Fatalf("ranked honor = %v, want rival 6 and killer 4", ranked)
	}
	refs := map[string]bool{}
	for _, plan := range out.uniqueHonor {
		refs[plan.ref] = true
	}
	if len(refs) != 1 {
		t.Fatalf("one kill planned %d references", len(refs))
	}
}

/*
================
TestEnragedHonorPaysAnAccountOnce

Two characters of one account rank first and second: the account earns
its best rank's points once, and both are still told their rank.
================
*/
func TestEnragedHonorPaysAnAccountOnce(t *testing.T) {
	f := enragedHonorFixture(t)
	f.killer.AccountID, f.rival.AccountID = "shared", "shared"
	out := f.settleRivalFirst()
	ranked := honorByCharacter(out.uniqueHonor)[honor.SourceEnragedUnique]
	if ranked[f.rival.ID] != 6 || ranked[f.killer.ID] != 0 {
		t.Fatalf("ranked honor = %v, want 6 for the account's best rank alone", ranked)
	}
	if len(out.uniqueHonor) != 2 {
		t.Fatalf("%d plans, want both characters told", len(out.uniqueHonor))
	}
}

/*
================
TestEnragedHonorPaysThePartysTopCharacterOfAnAccount

Inside one party the account's character that struck the most earns.
================
*/
func TestEnragedHonorPaysThePartysTopCharacterOfAnAccount(t *testing.T) {
	f := enragedHonorFixture(t)
	f.killer.AccountID, f.rival.AccountID = "shared", "shared"
	key := formKillerParty(t, f)
	out := f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Party: key}, Damage: 900, FirstHitMs: 1,
		ByCredit: map[uint32]uint64{f.gid(f.rival): 900}}})
	ranked := honorByCharacter(out.uniqueHonor)[honor.SourceEnragedUnique]
	if ranked[f.rival.ID] != 6 || ranked[f.killer.ID] != 0 {
		t.Fatalf("ranked honor = %v, want the striking character alone", ranked)
	}
}

/*
================
TestEnragedHonorPaysTheWeeklyRanking

The ranked honor reaches the weekly ranking (not unranked), once per
member: a second payment of the same kill is a duplicate.
================
*/
func TestEnragedHonorPaysTheWeeklyRanking(t *testing.T) {
	f := enragedHonorFixture(t)
	awards := &fakeHonorAwards{}
	f.rt.HonorAwards = awards
	out := f.settleRivalFirst()
	again := out
	again.uniqueHonor = append([]killHonorPlan(nil), out.uniqueHonor...)
	f.rt.payNasrunUniqueHonor(f.killer, &out, f.clock.NowMs())
	f.rt.payNasrunUniqueHonor(f.killer, &again, f.clock.NowMs())
	if len(awards.awards) != 2 {
		t.Fatalf("awards = %+v, want one per member", awards.awards)
	}
	for _, a := range awards.awards {
		if a.Unranked || a.Source != honor.SourceEnragedUnique {
			t.Fatalf("award %+v: want the ranked enraged-unique source", a)
		}
	}
}

/*
================
TestEnragedHonorSkipsRanksWithoutPoints

No honor rule, or a GM-spawned unique: no ranked point is planned.
================
*/
func TestEnragedHonorSkipsRanksWithoutPoints(t *testing.T) {
	f := enragedHonorFixture(t)
	answer := f.rt.EnragedUniqueKilled(EnragedKill{})
	answer.Honor = nil
	f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return answer }
	if planned := honorByCharacter(f.settleRivalFirst().uniqueHonor)[honor.SourceEnragedUnique]; pointsIn(planned) != 0 {
		t.Fatalf("no honor rule planned %v", planned)
	}
	g := enragedHonorFixture(t)
	g.mob.GMSpawned = true
	if planned := honorByCharacter(g.settleRivalFirst().uniqueHonor)[honor.SourceEnragedUnique]; pointsIn(planned) != 0 {
		t.Fatalf("a GM-spawned unique planned %v", planned)
	}
}

/*
================
TestNativeEnragedDeathKeepsTheDevilsSpiritHonor

Nobody ranked (no answer): the death is native and keeps the
Devil's Spirit honor, so the ranked death's absence of it is the
neutralisation, not a fixture that never pays it.
================
*/
func TestNativeEnragedDeathKeepsTheDevilsSpiritHonor(t *testing.T) {
	f := enragedHonorFixture(t)
	f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return EnragedRewards{} }
	planned := honorByCharacter(f.settleRivalFirst().uniqueHonor)
	if pointsIn(planned[honor.SourceNasrunUnique]) == 0 || pointsIn(planned[honor.SourceEnragedUnique]) != 0 {
		t.Fatalf("a native Enraged death planned %v, want the Devil's Spirit honor only", planned)
	}
}
