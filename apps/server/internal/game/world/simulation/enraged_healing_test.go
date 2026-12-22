/*
===========================================================================

enraged_healing_test.go - the healing that counts in an Enraged fight

A heal is credited once, to a party member of a fighter the unique
wounded, up to what the unique took and below the HP it was struck at.

===========================================================================
*/
package simulation

import "testing"

const (
	// healTestFighter strikes the unique; healTestHealer heals it.
	healTestFighter = enragedTestPlayer
	healTestHealer  = enragedTestPlayer + 2
	// healTestStart is the test unique's whole HP.
	healTestStart = 3000
	// healTestFull and healTestStruck are the fighter's HP before and
	// after the unique's strike.
	healTestFull   = 1000
	healTestStruck = 500
)

/*
================
healTestFight

Fighter and healer in party A; the fighter has struck the unique for
100 and it struck the fighter from full to healTestStruck.
================
*/
func healTestFight(t *testing.T) (*MonsterState, uint32, map[uint32]uint64) {
	t.Helper()
	state, lease := enragedTestState(t, 22)
	parties := map[uint32]uint64{healTestFighter: ledgerPartyA, healTestHealer: ledgerPartyA}
	state.SetEnragedEntryResolver(func(_ string, gid uint32) uint64 { return parties[gid] })
	gid := spawnEnragedForTest(t, state, lease, nil)
	hit(t, state, gid, healTestStart, 100, healTestFighter)
	state.RecordEnragedWound(enragedTestDivision, gid, healTestFighter, healTestFull, healTestStruck)
	return state, gid, parties
}

/*
================
healTestHeal
================
*/
func healTestHeal(state *MonsterState, healer, patient uint32, before, restored uint64) {
	state.RecordEnragedHeal(EnragedHeal{Division: enragedTestDivision, Healer: healer, Patient: patient, Before: before, Restored: restored})
}

/*
================
healTestCredit

Kills the unique and reads what party A's healer was credited.
================
*/
func healTestCredit(t *testing.T, state *MonsterState, gid uint32) (healed, taken uint64) {
	t.Helper()
	fatal := hit(t, state, gid, healTestStart-100, healTestStart, healTestFighter)
	tally := ledgerTally(fatal.EnragedLedger, EnragedEntry{Party: ledgerPartyA})
	if tally.Damage != healTestStart || tally.wounds != nil {
		t.Fatalf("party A = %+v, want %d damage and no wounds handed over", tally, healTestStart)
	}
	return tally.HealedBy[healTestHealer], tally.Taken
}

/*
================
TestEnragedHealIsCreditedOnce

Every way a heal earns less than it restored.
================
*/
func TestEnragedHealIsCreditedOnce(t *testing.T) {
	for _, test := range []struct {
		name string
		heal func(state *MonsterState, parties map[uint32]uint64)
		want uint64
	}{
		{"no heal", func(*MonsterState, map[uint32]uint64) {}, 0},
		{"part of the wound", func(s *MonsterState, _ map[uint32]uint64) {
			healTestHeal(s, healTestHealer, healTestFighter, healTestStruck, 200)
		}, 200},
		{"never past the wound", func(s *MonsterState, _ map[uint32]uint64) {
			healTestHeal(s, healTestHealer, healTestFighter, healTestStruck, 900)
			healTestHeal(s, healTestHealer, healTestFighter, healTestStruck, 300)
		}, 500},
		{"a potion closed most of it", func(s *MonsterState, _ map[uint32]uint64) {
			healTestHeal(s, healTestHealer, healTestFighter, healTestFull-100, 100)
			healTestHeal(s, healTestHealer, healTestFighter, healTestStruck, 400)
		}, 100},
		{"an ordinary monster reopened a potion's gap", func(s *MonsterState, _ map[uint32]uint64) {
			s.CloseEnragedWounds(enragedTestDivision, healTestFighter, healTestFull)
			healTestHeal(s, healTestHealer, healTestFighter, healTestStruck, 500)
		}, 0},
		{"a larger maximum HP after a potion", func(s *MonsterState, _ map[uint32]uint64) {
			healTestHeal(s, healTestHealer, healTestFighter, healTestFull, 500)
		}, 0},
		{"a larger maximum HP and an ordinary monster", func(s *MonsterState, _ map[uint32]uint64) {
			s.CloseEnragedWounds(enragedTestDivision, healTestFighter, healTestFull+300)
			healTestHeal(s, healTestHealer, healTestFighter, healTestStruck, 800)
		}, 0},
		{"an ordinary monster widened the gap", func(s *MonsterState, _ map[uint32]uint64) {
			s.CloseEnragedWounds(enragedTestDivision, healTestFighter, healTestFull-300)
			healTestHeal(s, healTestHealer, healTestFighter, 200, 800)
		}, 300},
		{"self", func(s *MonsterState, _ map[uint32]uint64) {
			healTestHeal(s, healTestFighter, healTestFighter, healTestStruck, 500)
		}, 0},
		{"another party", func(s *MonsterState, parties map[uint32]uint64) {
			parties[healTestHealer] = ledgerPartyB
			healTestHeal(s, healTestHealer, healTestFighter, healTestStruck, 500)
		}, 0},
		{"no party", func(s *MonsterState, parties map[uint32]uint64) {
			delete(parties, healTestHealer)
			healTestHeal(s, healTestHealer, healTestFighter, healTestStruck, 500)
		}, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			state, gid, parties := healTestFight(t)
			test.heal(state, parties)
			parties[healTestHealer] = ledgerPartyA
			if healed, taken := healTestCredit(t, state, gid); healed != test.want || taken != 500 {
				t.Fatalf("credited %d of %d taken, want %d of 500", healed, taken, test.want)
			}
		})
	}
}

/*
================
TestEnragedWoundNeedsAFighter

A member that never struck the unique is no fighter: healing it earns
nothing and its wounds are not the party's.
================
*/
func TestEnragedWoundNeedsAFighter(t *testing.T) {
	const idle = healTestHealer + 1
	state, gid, parties := healTestFight(t)
	parties[idle] = ledgerPartyA
	state.RecordEnragedWound(enragedTestDivision, gid, idle, healTestFull, 300)
	healTestHeal(state, healTestHealer, idle, 300, 700)
	if healed, taken := healTestCredit(t, state, gid); healed != 0 || taken != 500 {
		t.Fatalf("credited %d of %d taken, want 0 of 500", healed, taken)
	}
}

/*
================
TestOneHealIsSharedBetweenTwoUniques

Two uniques struck the fighter one after the other: a heal over both
wounds is credited what they took together, never twice.
================
*/
func TestOneHealIsSharedBetweenTwoUniques(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	state.SetEnragedEntryResolver(func(string, uint32) uint64 { return ledgerPartyA })
	gids := []uint32{spawnEnragedAt(t, state, lease, 1000, nil), spawnEnragedAt(t, state, lease, 1200, nil)}
	hp := uint64(healTestFull)
	for _, gid := range gids {
		hit(t, state, gid, healTestStart, 100, healTestFighter)
		state.CloseEnragedWounds(enragedTestDivision, healTestFighter, hp)
		state.RecordEnragedWound(enragedTestDivision, gid, healTestFighter, hp, hp-400)
		hp -= 400
	}
	healTestHeal(state, healTestHealer, healTestFighter, hp, healTestFull)
	var total uint64
	for _, gid := range gids {
		healed, _ := healTestCredit(t, state, gid)
		total += healed
	}
	if total != 800 {
		t.Fatalf("the heal was credited %d, want the 800 taken", total)
	}
}
