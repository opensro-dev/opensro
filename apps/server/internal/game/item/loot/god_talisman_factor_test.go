/*
===========================================================================

god_talisman_factor_test.go - the beta's talisman factor scales the one
talisman roll of a Forgotten World kill, caps at a sure drop and leaves
every other rule at its authored chance (port-only, not native)

===========================================================================
*/

package loot

import (
	"math"
	"math/rand/v2"
	"testing"
)

// betaTalismanFactor is the factor the beta passes (progression's
// BetaTalismanFactor); loot does not import progression.
const betaTalismanFactor = 3

/*
================
millionDraws

The two rand() words rollMillion turns into the million-roll v, low word
first.
================
*/
func millionDraws(v uint32) []uint32 {
	return []uint32{v & 0x7fff, v >> 15}
}

/*
================
sequenceRoll

Answers the given draws in order, then zero: the count and group picks
after a chance roll take the first choice.
================
*/
func sequenceRoll(draws ...uint32) func() (uint32, error) {
	at := 0
	return func() (uint32, error) {
		if at >= len(draws) {
			return 0, nil
		}
		at++
		return draws[at-1], nil
	}
}

/*
================
singleRuleCatalogue

One random rule of the given chance over a one-member group.
================
*/
func singleRuleCatalogue(t *testing.T, codename string, probability float32) consumableCatalog {
	t.Helper()
	return talismanTestCatalogue(t, consumableSource{
		Version: 2,
		Random:  []assignedRandom{{Monster: godBox, Group: 3000008, Min: 1, Max: 1, Probability: probability}},
		Groups:  map[int][]groupDrop{3000008: {{Codename: codename, Probability: 1}}},
	})
}

/*
================
plannedOnRoll

How many items one pass plans when its chance roll is v.
================
*/
func plannedOnRoll(pass AssignedPass, v uint32) int {
	return len(AssignedRound(pass, sequenceRoll(millionDraws(v)...)))
}

/*
================
TestTalismanFactorScalesTheNativeRoll

A 20% talisman rule admits rolls 0..200000. Under the beta factor the same
rule admits 0..600000, so a roll of 599999 drops that natively would not,
and 600001 still does not. A beta round after the native one stays out.
================
*/
func TestTalismanFactorScalesTheNativeRoll(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = singleRuleCatalogue(t, godTalisman(), 0.2)

	native := AssignedPass{Monster: godBox, Round: 0, Limit: 8}
	beta := native
	beta.TalismanFactor = betaTalismanFactor
	if got := plannedOnRoll(native, 599999); got != 0 {
		t.Fatalf("native roll 599999 on a 20%% rule planned %d, want 0", got)
	}
	if got := plannedOnRoll(beta, 599999); got != 1 {
		t.Fatalf("beta roll 599999 on a 20%% rule planned %d, want 1", got)
	}
	if got := plannedOnRoll(beta, 600001); got != 0 {
		t.Fatalf("beta roll 600001 on a 20%% rule planned %d, want 0", got)
	}
	later := beta
	later.Round = 1
	if got := plannedOnRoll(later, 0); got != 0 {
		t.Fatalf("a beta round rerolled the talisman rule: planned %d", got)
	}
}

/*
================
TestTalismanFactorCapsAtASureDrop

A 40% rule tripled is past certain: every roll, up to the highest the
million-roll gives, drops.
================
*/
func TestTalismanFactorCapsAtASureDrop(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = singleRuleCatalogue(t, godTalisman(), 0.4)

	pass := AssignedPass{Monster: godBox, Round: 0, Limit: 8, TalismanFactor: betaTalismanFactor}
	if got := plannedOnRoll(pass, 999999); got != 1 {
		t.Fatalf("roll 999999 on a tripled 40%% rule planned %d, want 1", got)
	}
}

/*
================
TestTalismanFactorLeavesOrdinaryRules

The factor is the talismans' alone: an ordinary 20% rule on the same pass
keeps its authored chance.
================
*/
func TestTalismanFactorLeavesOrdinaryRules(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = singleRuleCatalogue(t, godShield, 0.2)

	pass := AssignedPass{Monster: godBox, Round: 0, Limit: 8, TalismanFactor: betaTalismanFactor}
	if got := plannedOnRoll(pass, 599999); got != 0 {
		t.Fatalf("roll 599999 on an ordinary 20%% rule planned %d, want 0", got)
	}
	if got := plannedOnRoll(pass, 200000); got != 1 {
		t.Fatalf("roll 200000 on an ordinary 20%% rule planned %d, want 1", got)
	}
}

/*
================
TestTalismanFactorScalesFixedTalismans

A fixed talisman row rolls each item's chance after its count draw; the
factor scales that chance as it scales a group rule's.
================
*/
func TestTalismanFactorScalesFixedTalismans(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = talismanTestCatalogue(t, consumableSource{
		Version: 2,
		Fixed:   []assignedDrop{{Monster: godBox, Item: godTalisman(), Min: 1, Max: 1, Probability: 0.2}},
	})

	draws := append([]uint32{0}, millionDraws(599999)...)
	native := AssignedPass{Monster: godBox, Round: 0, Limit: 8}
	if got := AssignedRound(native, sequenceRoll(draws...)); len(got) != 0 {
		t.Fatalf("native roll 599999 on a 20%% fixed talisman: %+v, want none", got)
	}
	beta := native
	beta.TalismanFactor = betaTalismanFactor
	if got := AssignedRound(beta, sequenceRoll(draws...)); len(got) != 1 {
		t.Fatalf("beta roll 599999 on a 20%% fixed talisman: %+v, want the talisman", got)
	}
}

/*
================
TestAssignedChancesPublishTheTalismanRoll

The published odds are AssignedRound's: a 20% talisman rule is marked a
talisman, and its factored chance matches the share of 60000 seeded beta
rounds that plan it, within five standard errors; an ordinary rule is
not marked and keeps its chance at any factor.
================
*/
func TestAssignedChancesPublishTheTalismanRoll(t *testing.T) {
	const kills = 60000
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = singleRuleCatalogue(t, godTalisman(), 0.2)
	rows, err := AssignedDropChancesAt(godBox, betaTalismanFactor)
	if err != nil || len(rows) != 1 || !rows[0].Talisman {
		t.Fatalf("rows = %+v (%v), want one talisman row", rows, err)
	}
	random := rand.New(rand.NewPCG(1, 2))
	roll := func() (uint32, error) { return random.Uint32() & 0x7fff, nil }
	planned := 0
	for range kills {
		planned += len(AssignedRound(AssignedPass{Monster: godBox, Limit: 8, TalismanFactor: betaTalismanFactor}, roll))
	}
	share := float64(planned) / kills
	tolerance := 5 * math.Sqrt(share*(1-share)/kills)
	if math.Abs(share-rows[0].FactorPerKill) > tolerance || math.Abs(rows[0].PerKill-0.2) > 0.001 {
		t.Fatalf("published %v (native %v), planned %v of kills", rows[0].FactorPerKill, rows[0].PerKill, share)
	}
	consumables = singleRuleCatalogue(t, godShield, 0.2)
	rows, err = AssignedDropChancesAt(godBox, betaTalismanFactor)
	if err != nil || rows[0].Talisman || rows[0].FactorPerKill != rows[0].PerKill {
		t.Fatalf("ordinary rule = %+v (%v), want it unmarked at its own chance", rows, err)
	}
}
