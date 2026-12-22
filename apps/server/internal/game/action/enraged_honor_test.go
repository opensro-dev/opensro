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

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/simulation"
)

// noRankTenureMs is a party tenure no fixture party has.
const noRankTenureMs = 3_600_000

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
	answer.Honor, answer.HonorMinShareBP, answer.HonorMinHealBP = []int64{6, 4, 2}, 100, 500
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
TestEnragedHonorPaysTheBalanceOnce

The ranks' honor is the permanent balance's alone, as every unique's,
once per member: a second payment of the same kill is a duplicate.
================
*/
func TestEnragedHonorPaysTheBalanceOnce(t *testing.T) {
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
		if !a.Unranked || a.Source != honor.SourceEnragedUnique {
			t.Fatalf("award %+v: want the unranked enraged-unique source", a)
		}
	}
}

/*
================
TestEnragedHonorAsksForTheMembersOwnDamage

A party's member earns from exactly the minimum share of the party's
damage; one point under it, or idle, it earns nothing and stays ranked
(its loot does not ask).
================
*/
func TestEnragedHonorAsksForTheMembersOwnDamage(t *testing.T) {
	for _, test := range []struct {
		name         string
		dealt, total uint64
		earned       int64
	}{
		{"idle", 0, 1000, 0},
		{"just under", 9, 1000, 0},
		{"exactly", 10, 1000, 6},
		{"rounded up", 10, 1001, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := enragedHonorFixture(t)
			key := formKillerParty(t, f)
			out := f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Party: key}, Damage: test.total, FirstHitMs: 1,
				ByCredit: map[uint32]uint64{f.gid(f.killer): test.total - test.dealt, f.gid(f.rival): test.dealt}}})
			ranked := honorByCharacter(out.uniqueHonor)[honor.SourceEnragedUnique]
			if ranked[f.killer.ID] != 6 || ranked[f.rival.ID] != test.earned || len(out.uniqueHonor) != 2 {
				t.Fatalf("ranked honor = %v, want killer 6 and rival %d, both ranked", ranked, test.earned)
			}
		})
	}
}

/*
================
TestEnragedHonorPaysTheHealer

A member earns by healing 5% of what the unique took, or by damage and
healing that make 1% of the party's damage together; under both it earns
nothing.
================
*/
func TestEnragedHonorPaysTheHealer(t *testing.T) {
	for _, test := range []struct {
		name                 string
		dealt, healed, taken uint64
		earned               int64
	}{
		{"pure healer", 0, 5, 100, 6},
		{"healer just under", 0, 4, 100, 0},
		{"damage and healing together", 6, 4, 1000, 6},
		{"together just under", 5, 4, 1000, 0},
		{"the unique took nothing", 0, 0, 0, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := enragedHonorFixture(t)
			key := formKillerParty(t, f)
			out := f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Party: key}, Damage: 1000, FirstHitMs: 1,
				ByCredit: map[uint32]uint64{f.gid(f.killer): 1000 - test.dealt, f.gid(f.rival): test.dealt},
				Taken:    test.taken, HealedBy: map[uint32]uint64{f.gid(f.rival): test.healed}}})
			ranked := honorByCharacter(out.uniqueHonor)[honor.SourceEnragedUnique]
			if ranked[f.killer.ID] != 6 || ranked[f.rival.ID] != test.earned {
				t.Fatalf("ranked honor = %v, want killer 6 and rival %d", ranked, test.earned)
			}
		})
	}
}

/*
================
TestEnragedHonorIgnoresAnIdleAltRankedHigher

An account's idle character in the first rank takes nothing from its
fighting one in the second.
================
*/
func TestEnragedHonorIgnoresAnIdleAltRankedHigher(t *testing.T) {
	idle, fighter := enragedTestActor(1, "shared"), enragedTestActor(2, "shared")
	other := enragedTestActor(3, "other")
	gid := func(a rewardActor) uint32 { return enterworld.ObjectIDForCharacter(a.character) }
	places := []enragedPlace{
		{damage: 900, beneficiaries: []rewardActor{idle, other}, byCredit: map[uint32]uint64{gid(other): 900}},
		{damage: 100, beneficiaries: []rewardActor{fighter}, byCredit: map[uint32]uint64{gid(fighter): 100}},
	}
	earners := enragedHonorEarners(places, enragedHonorMinimum{damageBP: 100, healBP: 500})
	if len(earners) != 2 || !earners[other.character.ID] || !earners[fighter.character.ID] {
		t.Fatalf("earners = %v, want the two fighters", earners)
	}
}

/*
================
enragedTestActor
================
*/
func enragedTestActor(id int64, account string) rewardActor {
	c := &enterworld.Character{}
	c.ID, c.AccountID = id, account
	return rewardActor{character: c}
}

/*
================
TestEnragedHonorTableReplacesTheUniqueHonor

A rewards block without honorPoints keeps the Devil's Spirit honor on a
ranked death; with zeros nobody earns.
================
*/
func TestEnragedHonorTableReplacesTheUniqueHonor(t *testing.T) {
	for _, points := range [][]int64{nil, {0, 0, 0}} {
		f := enragedHonorFixture(t)
		answer := f.rt.EnragedUniqueKilled(EnragedKill{})
		answer.Honor = points
		f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return answer }
		planned := honorByCharacter(f.settleRivalFirst().uniqueHonor)
		if pointsIn(planned[honor.SourceEnragedUnique]) != 0 || (pointsIn(planned[honor.SourceNasrunUnique]) > 0) != (points == nil) {
			t.Fatalf("honor points %v planned %v", points, planned)
		}
	}
}

/*
================
TestUnrankedEnragedDeathPaysNoUniqueHonor

An honor table and nobody eligible: neither the ranks' honor nor the
Devil's Spirit honor, which would pay every contributor more than a rank
does. Without a table the death keeps the native honor.
================
*/
func TestUnrankedEnragedDeathPaysNoUniqueHonor(t *testing.T) {
	for _, table := range []bool{true, false} {
		f := enragedHonorFixture(t)
		answer := f.rt.EnragedUniqueKilled(EnragedKill{})
		answer.Eligibility.TenureMs = noRankTenureMs
		if !table {
			answer.Honor = nil
		}
		f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return answer }
		key := formKillerParty(t, f)
		out := f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Party: key}, Damage: 900, FirstHitMs: 1,
			ByCredit: map[uint32]uint64{f.gid(f.killer): 900}}})
		planned := honorByCharacter(out.uniqueHonor)
		if pointsIn(planned[honor.SourceEnragedUnique]) != 0 || (pointsIn(planned[honor.SourceNasrunUnique]) == 0) != table {
			t.Fatalf("honor table %v: planned %v", table, planned)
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
