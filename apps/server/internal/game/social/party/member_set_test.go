/*
===========================================================================

member_set_test.go - live party membership for area skills

===========================================================================
*/
package party

import (
	"maps"
	"testing"
)

const (
	memberSetOtherDivision = "other"
	memberSetBenchParties  = 27
	memberSetBenchSize     = 8
)

/*
================
TestMemberSetTracksParty

The GID wins over stale names. Membership changes and caller edits must
not leak into other reads or across divisions.
================
*/
func TestMemberSetTracksParty(t *testing.T) {
	r := NewRegistry()
	a, b, c, d := testMember(1), testMember(2), testMember(3), testMember(4)
	if _, why := r.Form(testDivision, a, b, PartyOptionExpShare); why != "" {
		t.Fatal(why)
	}
	if _, why := r.Form(memberSetOtherDivision, a, d, PartyOptionExpShare); why != "" {
		t.Fatal(why)
	}
	first := r.MemberSetFor(testDivision, a.Name, a.MemberID)
	if !maps.Equal(first, map[uint32]bool{a.MemberID: true, b.MemberID: true}) {
		t.Fatal(first)
	}
	delete(first, b.MemberID)
	if got := r.MemberSetFor(testDivision, a.Name, d.MemberID); len(got) != 0 {
		t.Fatalf("wrong division or stale ID: %v", got)
	}
	if _, why := r.Join(testDivision, a.Name, c); why != "" {
		t.Fatal(why)
	}
	if _, why := r.Leave(testDivision, a.Name); why != "" {
		t.Fatal(why)
	}
	if got := r.MemberSetFor(testDivision, a.Name, a.MemberID); len(got) != 0 {
		t.Fatalf("former leader still grouped: %v", got)
	}
	if got := r.MemberSetFor(testDivision, a.Name, c.MemberID); !maps.Equal(got, map[uint32]bool{b.MemberID: true, c.MemberID: true}) {
		t.Fatalf("stale name did not resolve by ID: %v", got)
	}
	if len(first) != 1 || !first[a.MemberID] {
		t.Fatalf("earlier snapshot mutated: %v", first)
	}
}

/*
================
BenchmarkAuraRoster

Compare the old division snapshot alone, before its additional reward
conversion, with the complete targeted lookup at 216 players.
================
*/
func BenchmarkAuraRoster(b *testing.B) {
	r := NewRegistry()
	for i := range memberSetBenchParties {
		addAuraParty(b, r, i*memberSetBenchSize)
	}
	caster := testMember(1)
	b.Run("division", func(b *testing.B) {
		for b.Loop() {
			r.RewardSnapshots(testDivision)
		}
	})
	b.Run("caster", func(b *testing.B) {
		for b.Loop() {
			r.MemberSetFor(testDivision, caster.Name, caster.MemberID)
		}
	})
}

/*
================
addAuraParty

Build one full party through ordinary formation and join checks.
================
*/
func addAuraParty(b *testing.B, r *Registry, start int) {
	b.Helper()
	leader := testMember(start)
	if _, why := r.Form(testDivision, leader, testMember(start+1), PartyOptionExpShare); why != "" {
		b.Fatal(why)
	}
	for i := 2; i < memberSetBenchSize; i++ {
		if _, why := r.Join(testDivision, leader.Name, testMember(start+i)); why != "" {
			b.Fatal(why)
		}
	}
}
