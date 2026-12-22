/*
===========================================================================

enraged_ranking.go - who an Enraged unique's death rewards

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
owner, 2026-12-22). The simulation's ledger (enraged_ledger.go) holds
each entry's damage as it was struck: a party by its key, or a player
alone. At the death the entries rank by the HP their hits removed, the
entry that hit first winning a tie (F18), and each is filled with the
members the event's rules admit:

  - a party entry: the party's current members (the live roster; a
    member who left no longer belongs to it, F21) after a continuous
    tenure (party/identity.go: a rejoin starts over);
  - a player alone: that player, with no tenure;
  - both: in the kill's world, within the range of the death on the
    flat (the native party-share measure), alive or dead for at most
    the grace (Character.SiegeDeathAtMs, stamped at every death).

An entry that struck less than the event's minimum share of all the
damage (every entry's, eligible or not) never ranks (owner, Phase 4).
A character is rewarded once, by the best entry that admits it; an
entry left with nobody gives its place up and the ranks close up
(F20-F22), so nobody holds two places by changing parties. Support
members who struck nothing are rewarded with their party. The
representative, whose level the native loot planner reads and whose
gid the ground items carry, is the beneficiary who struck the most.

===========================================================================
*/
package action

import (
	"math"
	"sort"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
enragedRankInput

Everything the ranking reads: the ledger, the live roster (with each
party's key and join times), the rules, how many places the event
rewards, and the death's world, point and instant. poseOf reads an
actor's live position.
================
*/
type enragedRankInput struct {
	ledger []simulation.EnragedTally
	roster rewardRoster
	rules  EnragedEligibility
	ranks  int
	world  uint32
	died   simulation.Spawn
	nowMs  int64
	poseOf func(rewardActor) simulation.Spawn
	// minShareBP is the share of all the damage struck, in basis
	// points, an entry needs to rank at all.
	minShareBP uint32
}

/*
================
enragedPlace

One rewarded place: its rank (1 best), its entry and damage, the
members it rewards in roster order, its representative, and whether
the party shared items at the kill (the reservation keeps that mode).
================
*/
type enragedPlace struct {
	rank           int
	entry          simulation.EnragedEntry
	damage         uint64
	beneficiaries  []rewardActor
	representative rewardActor
	share          bool
	byCredit       map[uint32]uint64
	// taken and healedBy are the entry's healing (simulation
	// enraged_healing.go); no rank reads them.
	taken    uint64
	healedBy map[uint32]uint64
	// label names the entry in the chat (enraged_notices.go): its
	// leader's party, or the player alone.
	label string
	// sharePermille is the entry's share of all the damage struck.
	sharePermille uint64
}

/*
================
rankEnraged

The rewarded places, best first; none when no entry admits anybody.
================
*/
func rankEnraged(in enragedRankInput) []enragedPlace {
	tallies := append([]simulation.EnragedTally(nil), in.ledger...)
	sort.SliceStable(tallies, func(i, j int) bool {
		if tallies[i].Damage != tallies[j].Damage {
			return tallies[i].Damage > tallies[j].Damage
		}
		return tallies[i].FirstHitMs < tallies[j].FirstHitMs
	})
	parties := partiesByKey(in.roster)
	rewarded := map[uint32]bool{}
	total := ledgerTotal(in.ledger)
	var places []enragedPlace
	for _, tally := range tallies {
		if len(places) >= in.ranks {
			break
		}
		if tally.Damage*basisPointsWhole < total*uint64(in.minShareBP) {
			continue
		}
		place, ok := fillEnragedPlace(in, parties, rewarded, tally)
		if !ok {
			continue
		}
		place.rank = len(places) + 1
		if total > 0 {
			place.sharePermille = tally.Damage * permilleWhole / total
		}
		places = append(places, place)
	}
	return places
}

/*
================
ledgerTotal

All the damage struck, every entry's (owner, Phase 4: the minimum share
counts the entries the rules then leave out).
================
*/
func ledgerTotal(ledger []simulation.EnragedTally) uint64 {
	var total uint64
	for _, tally := range ledger {
		total += tally.Damage
	}
	return total
}

/*
================
fillEnragedPlace

The entry's eligible members not yet rewarded by a better entry, marked
rewarded; false when none is left.
================
*/
func fillEnragedPlace(in enragedRankInput, parties map[uint64]*RewardParty, rewarded map[uint32]bool, tally simulation.EnragedTally) (enragedPlace, bool) {
	place := enragedPlace{entry: tally.Entry, damage: tally.Damage, byCredit: tally.ByCredit, taken: tally.Taken, healedBy: tally.HealedBy}
	for _, gid := range enragedCandidates(in, parties, tally.Entry) {
		if rewarded[gid] {
			continue
		}
		rewarded[gid] = true
		place.beneficiaries = append(place.beneficiaries, in.roster.actors[gid])
	}
	if len(place.beneficiaries) == 0 {
		return place, false
	}
	if p := parties[tally.Entry.Party]; tally.Entry.Party != 0 && p != nil {
		place.share = p.Options&sharedLootOption != 0
	}
	place.representative = topContributor(place.beneficiaries, tally.ByCredit)
	place.label = enragedEntryLabel(in, parties[tally.Entry.Party], place)
	return place, true
}

/*
================
enragedCandidates

The entry's members the rules admit, in roster order: the party's
current members past their tenure, or the player alone.
================
*/
func enragedCandidates(in enragedRankInput, parties map[uint64]*RewardParty, entry simulation.EnragedEntry) []uint32 {
	if entry.Party == 0 {
		if a, ok := in.roster.actors[entry.Solo]; ok && enragedPresent(in, a) {
			return []uint32{entry.Solo}
		}
		return nil
	}
	p := parties[entry.Party]
	if p == nil {
		return nil
	}
	var out []uint32
	for i, gid := range p.Members {
		a, ok := in.roster.actors[gid]
		if !ok || i >= len(p.JoinedAtMs) || in.nowMs-p.JoinedAtMs[i] < in.rules.TenureMs || !enragedPresent(in, a) {
			continue
		}
		out = append(out, gid)
	}
	return out
}

/*
================
enragedPresent

In the kill's world, within range of the death on the flat, alive or
dead for at most the grace (and still in range).
================
*/
func enragedPresent(in enragedRankInput, a rewardActor) bool {
	if a.character == nil || a.world != in.world {
		return false
	}
	if !enterworld.CharacterAlive(a.character) && in.nowMs-a.character.SiegeDeathAtMs > in.rules.DeadGraceMs {
		return false
	}
	distance, ok := planarRewardDistance(in.died, in.poseOf(a))
	return ok && distance <= in.rules.RangeUnits
}

/*
================
partiesByKey

The roster's parties by their key.
================
*/
func partiesByKey(roster rewardRoster) map[uint64]*RewardParty {
	out := map[uint64]*RewardParty{}
	for _, a := range roster.actors {
		if a.party != nil && a.party.Key != 0 {
			out[a.party.Key] = a.party
		}
	}
	return out
}

/*
================
topContributor

The beneficiary who struck the most (the lower gid on a tie), else the
first one: a party of supports still has a representative.
================
*/
func topContributor(beneficiaries []rewardActor, byCredit map[uint32]uint64) rewardActor {
	best := beneficiaries[0]
	var bestDamage uint64
	bestGid := uint32(math.MaxUint32)
	for _, a := range beneficiaries {
		gid := enterworld.ObjectIDForCharacter(a.character)
		damage := byCredit[gid]
		if damage == 0 || damage < bestDamage || (damage == bestDamage && gid > bestGid) {
			continue
		}
		best, bestDamage, bestGid = a, damage, gid
	}
	return best
}
