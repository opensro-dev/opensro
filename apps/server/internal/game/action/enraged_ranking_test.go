/*
===========================================================================

enraged_ranking_test.go - who an Enraged unique's death rewards

Entries rank by the damage their hits removed, the first to hit winning
a tie. A party member is rewarded after the tenure, near the death on
the flat, in its world, alive or freshly dead; a player alone needs no
tenure. Each character is rewarded once, by its best entry; an entry
left with nobody gives its place up; no more places than the event
rewards.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// rankRegion is the outdoor region every test pose stands in.
	rankRegion = 0x62A8
	// rankWorld is the kill's world.
	rankWorld = 1
	// rankNow is the death instant.
	rankNow = 1_000_000
	// rankPartyA, rankPartyB are two party keys.
	rankPartyA = 11
	rankPartyB = 12
)

/*
================
rankFixture

A roster of characters by id, their poses, and their parties.
================
*/
type rankFixture struct {
	roster rewardRoster
	poses  map[uint32]simulation.Spawn
}

/*
================
newRankFixture
================
*/
func newRankFixture() *rankFixture {
	return &rankFixture{roster: rewardRoster{division: "d", actors: map[uint32]rewardActor{}}, poses: map[uint32]simulation.Spawn{}}
}

/*
================
rankFixture.add

A character standing x units east of the death, in the kill's world;
returns its gid.
================
*/
func (f *rankFixture) add(id int64, x float64) uint32 {
	c := &enterworld.Character{ID: id, Name: "c" + string(rune('A'+id))}
	gid := enterworld.ObjectIDForCharacter(c)
	f.roster.actors[gid] = rewardActor{world: rankWorld, character: c}
	f.poses[gid] = simulation.Spawn{RegionID: rankRegion, X: 500 + x, Z: 500}
	return gid
}

/*
================
rankFixture.party

Puts the members in a party of key, joined at the given instants;
options carries the item-share bit when share.
================
*/
func (f *rankFixture) party(key uint64, share bool, members []uint32, joined []int64) {
	p := &RewardParty{Key: key, Order: key, Members: members, JoinedAtMs: joined}
	if share {
		p.Options = sharedLootOption
	}
	for _, gid := range members {
		a := f.roster.actors[gid]
		a.party = p
		f.roster.actors[gid] = a
	}
}

/*
================
rankFixture.rank
================
*/
func (f *rankFixture) rank(ledger []simulation.EnragedTally, ranks int) []enragedPlace {
	return f.rankWith(ledger, ranks, 0)
}

/*
================
rankFixture.rankWith

rank with a minimum share, in basis points.
================
*/
func (f *rankFixture) rankWith(ledger []simulation.EnragedTally, ranks int, minShareBP uint32) []enragedPlace {
	return rankEnraged(enragedRankInput{
		ledger: ledger, roster: f.roster, ranks: ranks, world: rankWorld, nowMs: rankNow, minShareBP: minShareBP,
		died:   simulation.Spawn{RegionID: rankRegion, X: 500, Z: 500},
		rules:  EnragedEligibility{TenureMs: 60_000, RangeUnits: 1000, DeadGraceMs: 120_000},
		poseOf: func(a rewardActor) simulation.Spawn { return f.poses[enterworld.ObjectIDForCharacter(a.character)] },
	})
}

/*
================
tally
================
*/
func tally(entry simulation.EnragedEntry, damage uint64, first int64, by map[uint32]uint64) simulation.EnragedTally {
	return simulation.EnragedTally{Entry: entry, Damage: damage, FirstHitMs: first, ByCredit: by}
}

/*
================
gidsOf
================
*/
func gidsOf(place enragedPlace) map[uint32]bool {
	out := map[uint32]bool{}
	for _, a := range place.beneficiaries {
		out[enterworld.ObjectIDForCharacter(a.character)] = true
	}
	return out
}

/*
================
TestEnragedRankingOrdersByDamageThenFirstHit
================
*/
func TestEnragedRankingOrdersByDamageThenFirstHit(t *testing.T) {
	f := newRankFixture()
	a1, a2 := f.add(1, 0), f.add(2, 10)
	b1, b2 := f.add(3, 20), f.add(4, 30)
	solo := f.add(5, 40)
	f.party(rankPartyA, true, []uint32{a1, a2}, []int64{0, 0})
	f.party(rankPartyB, false, []uint32{b1, b2}, []int64{0, 0})
	places := f.rank([]simulation.EnragedTally{
		tally(simulation.EnragedEntry{Solo: solo}, 900, 300, map[uint32]uint64{solo: 900}),
		tally(simulation.EnragedEntry{Party: rankPartyB}, 500, 200, map[uint32]uint64{b2: 500}),
		tally(simulation.EnragedEntry{Party: rankPartyA}, 500, 100, map[uint32]uint64{a1: 100, a2: 400}),
	}, 3)
	if len(places) != 3 {
		t.Fatalf("%d places, want 3", len(places))
	}
	if places[0].entry.Solo != solo || places[1].entry.Party != rankPartyA || places[2].entry.Party != rankPartyB {
		t.Fatalf("order = %+v / %+v / %+v; want solo, A (first to hit), B", places[0].entry, places[1].entry, places[2].entry)
	}
	if !places[1].share || places[2].share || places[0].share {
		t.Fatal("the item-share snapshot is wrong")
	}
	if got := enterworld.ObjectIDForCharacter(places[1].representative.character); got != a2 {
		t.Fatalf("A's representative %d, want the top contributor %d", got, a2)
	}
	if g := gidsOf(places[1]); !g[a1] || !g[a2] || len(g) != 2 {
		t.Fatalf("A's beneficiaries = %v", g)
	}
	if one := f.rank([]simulation.EnragedTally{tally(simulation.EnragedEntry{Solo: solo}, 1, 1, nil),
		tally(simulation.EnragedEntry{Party: rankPartyA}, 2, 2, nil)}, 1); len(one) != 1 || one[0].entry.Party != rankPartyA {
		t.Fatalf("one rank = %+v", one)
	}
}

/*
================
TestEnragedRankingEligibility

Short tenure, far away, other world, dead too long are left out; dead
within the grace and the support who struck nothing stay; a player
alone needs no tenure.
================
*/
func TestEnragedRankingEligibility(t *testing.T) {
	f := newRankFixture()
	veteran, fresh := f.add(1, 0), f.add(2, 0)
	far, elsewhere := f.add(3, 1001), f.add(4, 0)
	deadLong, deadFresh, support := f.add(5, 0), f.add(6, 0), f.add(7, 0)
	other := f.roster.actors[elsewhere]
	other.world = rankWorld + 1
	f.roster.actors[elsewhere] = other
	zero, gone := int64(0), int64(0)
	f.roster.actors[deadLong].character.CurrentHP = &zero
	f.roster.actors[deadLong].character.SiegeDeathAtMs = rankNow - 120_001
	f.roster.actors[deadFresh].character.CurrentHP = &gone
	f.roster.actors[deadFresh].character.SiegeDeathAtMs = rankNow - 120_000
	members := []uint32{veteran, fresh, far, elsewhere, deadLong, deadFresh, support}
	joined := []int64{0, rankNow - 59_999, 0, 0, 0, 0, 0}
	f.party(rankPartyA, false, members, joined)
	alone := f.add(8, 0)
	places := f.rank([]simulation.EnragedTally{
		tally(simulation.EnragedEntry{Party: rankPartyA}, 900, 1, map[uint32]uint64{veteran: 900}),
		tally(simulation.EnragedEntry{Solo: alone}, 100, 2, map[uint32]uint64{alone: 100}),
	}, 3)
	if len(places) != 2 {
		t.Fatalf("%d places, want 2", len(places))
	}
	got := gidsOf(places[0])
	want := map[uint32]bool{veteran: true, deadFresh: true, support: true}
	if len(got) != len(want) || !got[veteran] || !got[deadFresh] || !got[support] {
		t.Fatalf("party beneficiaries = %v, want veteran, freshly dead and support", got)
	}
	if g := gidsOf(places[1]); !g[alone] {
		t.Fatalf("the player alone was not rewarded: %v", g)
	}
}

/*
================
TestEnragedRankingPaysEachCharacterOnce

A player who struck alone, then in party A, and a party B that lost
every member to A: the player is A's only (its better place), B and
the emptied solo entry give their places up, and the ranks close up.
Two players cannot hold two places by changing parties.
================
*/
func TestEnragedRankingPaysEachCharacterOnce(t *testing.T) {
	f := newRankFixture()
	switcher, mate := f.add(1, 0), f.add(2, 0)
	third := f.add(3, 0)
	f.party(rankPartyA, false, []uint32{switcher, mate}, []int64{0, 0})
	places := f.rank([]simulation.EnragedTally{
		tally(simulation.EnragedEntry{Party: rankPartyA}, 1000, 1, map[uint32]uint64{switcher: 600, mate: 400}),
		tally(simulation.EnragedEntry{Solo: switcher}, 800, 2, map[uint32]uint64{switcher: 800}),
		tally(simulation.EnragedEntry{Party: rankPartyB}, 700, 3, map[uint32]uint64{mate: 700}),
		tally(simulation.EnragedEntry{Solo: third}, 100, 4, map[uint32]uint64{third: 100}),
	}, 3)
	if len(places) != 2 || places[0].entry.Party != rankPartyA || places[1].entry.Solo != third || places[1].rank != 2 {
		t.Fatalf("places = %+v, want A then the third player at rank 2", places)
	}
	seen := map[uint32]int{}
	for _, place := range places {
		for gid := range gidsOf(place) {
			seen[gid]++
		}
	}
	for gid, n := range seen {
		if n != 1 {
			t.Fatalf("character %d rewarded %d times", gid, n)
		}
	}
}

/*
================
TestEnragedRankingNobodyEligible

No eligible member anywhere: no place at all (the native rewards
apply).
================
*/
func TestEnragedRankingNobodyEligible(t *testing.T) {
	f := newRankFixture()
	far := f.add(1, 5000)
	if places := f.rank([]simulation.EnragedTally{tally(simulation.EnragedEntry{Solo: far}, 10, 1, nil)}, 3); len(places) != 0 {
		t.Fatalf("places = %+v, want none", places)
	}
	if places := f.rank(nil, 3); len(places) != 0 {
		t.Fatalf("an empty ledger ranked %+v", places)
	}
}

/*
================
TestEnragedRankingNeedsTheMinimumShare

An entry ranks with at least the minimum share of all the damage struck
(5 % here): 4.99 % is out, 5 % and 5.01 % are in. The share counts every
entry's damage, an ineligible one's too, and the ranks never renormalise.
================
*/
func TestEnragedRankingNeedsTheMinimumShare(t *testing.T) {
	cases := []struct {
		small uint64
		want  int
	}{{499, 1}, {500, 2}, {501, 2}}
	for _, c := range cases {
		f := newRankFixture()
		big, small := f.add(1, 0), f.add(2, 10)
		ledger := []simulation.EnragedTally{
			tally(simulation.EnragedEntry{Solo: big}, 10_000-c.small, 1, nil),
			tally(simulation.EnragedEntry{Solo: small}, c.small, 2, nil),
		}
		if places := f.rankWith(ledger, 3, 500); len(places) != c.want {
			t.Errorf("%d of 10000: %d places, want %d", c.small, len(places), c.want)
		}
	}
	f := newRankFixture()
	away, near := f.add(1, 5000), f.add(2, 10)
	for _, c := range []struct {
		near uint64
		want int
	}{{400, 0}, {500, 1}} {
		ledger := []simulation.EnragedTally{
			tally(simulation.EnragedEntry{Solo: away}, 10_000-c.near, 1, nil),
			tally(simulation.EnragedEntry{Solo: near}, c.near, 2, nil),
		}
		places := f.rankWith(ledger, 3, 500)
		if len(places) != c.want || (c.want == 1 && places[0].rank != 1) {
			t.Errorf("an eligible %d beside an absent %d: %+v", c.near, 10_000-c.near, places)
		}
	}
}
