/*
===========================================================================

enraged_ledger_test.go - the Enraged ranking's hit-time damage ledger

Every hit on an Enraged unique lands on the entry its credited player
stood in at that hit: the party's key, or the player alone. It counts
the HP removed (no overkill), keeps each entry's first hit and its
contributors, follows a player who changes party mid-fight, credits a
damage-over-time tick to its caster's entry, and is handed over with the
fatal result. An ordinary monster keeps none.

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
)

const (
	// ledgerSecondPlayer is another attacker's gid.
	ledgerSecondPlayer = enragedTestPlayer + 1
	// ledgerPartyA and ledgerPartyB are two party keys.
	ledgerPartyA = 7
	ledgerPartyB = 9
)

/*
================
ledgerTally

The tally the ledger holds for entry, or a zero one.
================
*/
func ledgerTally(ledger []EnragedTally, entry EnragedEntry) EnragedTally {
	for _, tally := range ledger {
		if tally.Entry == entry {
			return tally
		}
	}
	return EnragedTally{}
}

/*
================
setLedgerClock
================
*/
func setLedgerClock(state *MonsterState, ms int64) {
	state.SetTimeSource(func() time.Time { return time.UnixMilli(ms) })
}

/*
================
TestEnragedLedgerCountsEachHitForItsPartyAtTheHit

The first player hits in party A, then in party B; the second, alone,
lands the overkill: the ledger splits the first player's damage at the
change and counts the fatal hit's HP removed only.
================
*/
func TestEnragedLedgerCountsEachHitForItsPartyAtTheHit(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	parties := map[uint32]uint64{enragedTestPlayer: ledgerPartyA}
	state.SetEnragedEntryResolver(func(division string, gid uint32) uint64 {
		if division != enragedTestDivision {
			t.Fatalf("resolver asked for division %q", division)
		}
		return parties[gid]
	})
	gid := spawnEnragedForTest(t, state, lease, nil)
	setLedgerClock(state, 11000)
	hit(t, state, gid, 3000, 500, enragedTestPlayer)
	parties[enragedTestPlayer] = ledgerPartyB
	setLedgerClock(state, 12000)
	hit(t, state, gid, 2500, 400, enragedTestPlayer)
	setLedgerClock(state, 13000)
	fatal := hit(t, state, gid, 2100, 2500, ledgerSecondPlayer)
	if !fatal.Fatal {
		t.Fatal("the last hit was not fatal")
	}
	a := ledgerTally(fatal.EnragedLedger, EnragedEntry{Party: ledgerPartyA})
	b := ledgerTally(fatal.EnragedLedger, EnragedEntry{Party: ledgerPartyB})
	solo := ledgerTally(fatal.EnragedLedger, EnragedEntry{Solo: ledgerSecondPlayer})
	if a.Damage != 500 || a.FirstHitMs != 11000 || a.ByCredit[enragedTestPlayer] != 500 {
		t.Fatalf("party A = %+v, want 500 from 11000", a)
	}
	if b.Damage != 400 || b.FirstHitMs != 12000 || b.ByCredit[enragedTestPlayer] != 400 {
		t.Fatalf("party B = %+v, want 400 from 12000", b)
	}
	if solo.Damage != 2100 || solo.FirstHitMs != 13000 {
		t.Fatalf("the solo overkill = %+v, want the 2100 HP it removed", solo)
	}
	if len(fatal.EnragedLedger) != 3 {
		t.Fatalf("ledger = %+v, want three entries", fatal.EnragedLedger)
	}
}

/*
================
TestEnragedLedgerCreditsADamageTickToItsCaster

A burn laid by a party member and ticking the unique to death counts
for that member's party.
================
*/
func TestEnragedLedgerCreditsADamageTickToItsCaster(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	state.SetAbnormalContext(testAbnormalContext{})
	state.SetEnragedEntryResolver(func(string, uint32) uint64 { return ledgerPartyA })
	gid := spawnEnragedForTest(t, state, lease, nil)
	burn := abnormal.Record{Status: abnormal.Burn, Level: 30, DurationMs: 30 * 750, Rate24: 100, Scale20: 1,
		SourceGID: enragedTestPlayer, SourceName: "source"}
	applyRecords(t, state, enragedTestDivision, gid, enragedTestPlayer, 2999, burn)
	plan, ok := state.PlanAbnormalUpdate(enragedTestDivision, gid, 14000)
	if !ok || len(plan.Effects.Hits) == 0 {
		t.Fatal("the burn planned no tick: the test proves nothing")
	}
	result, committed := state.CommitAbnormalUpdate(plan, 14000)
	if !committed || !result.Fatal {
		t.Fatalf("the tick did not kill the unique: %+v", result)
	}
	tally := ledgerTally(result.EnragedLedger, EnragedEntry{Party: ledgerPartyA})
	if tally.Damage != 3000 || tally.ByCredit[enragedTestPlayer] != 3000 {
		t.Fatalf("party A = %+v, want the hit's 2999 and the tick's last 1", tally)
	}
}

/*
================
TestOrdinaryMonsterKeepsNoLedger
================
*/
func TestOrdinaryMonsterKeepsNoLedger(t *testing.T) {
	state, _ := enragedTestState(t, 22)
	state.SetEnragedEntryResolver(func(string, uint32) uint64 { return ledgerPartyA })
	var ordinary uint32
	for _, m := range state.InstancesInRegions(enragedTestDivision, []uint16{monsterTestRegion}) {
		if m.Ref.RefObjID == enragedTestOrdinary {
			ordinary = m.Gid
		}
	}
	if ordinary == 0 {
		t.Fatal("the ordinary monster is absent")
	}
	fatal := hit(t, state, ordinary, 54, 100, enragedTestPlayer)
	if !fatal.Fatal || fatal.EnragedLedger != nil {
		t.Fatalf("an ordinary kill carried a ledger: %+v", fatal.EnragedLedger)
	}
}

/*
================
hit

One hit through the batch door; the test fails when it is refused.
================
*/
func hit(t *testing.T, state *MonsterState, gid, expectedHP, damage, credit uint32) MonsterDamageResult {
	t.Helper()
	results, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: gid, ExpectedHP: expectedHP, Damage: damage, CreditGID: credit}})
	if !ok || len(results) != 1 {
		t.Fatalf("the hit of %d on %d was refused", damage, gid)
	}
	return results[0]
}
