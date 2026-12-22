/*
===========================================================================

identity_test.go - a party's stable key and each member's join time

A party keeps one key from its formation to its dissolution, whatever
its leader; a re-formed party is a new key; each member's join time is
the instant it entered, and KeyOf finds a member's party by gid.

===========================================================================
*/
package party

import "testing"

/*
================
clockedRegistry

A registry whose clock the test moves.
================
*/
func clockedRegistry(now *int64) *Registry {
	r := NewRegistry()
	r.Now = func() int64 { return *now }
	return r
}

/*
================
joinedAt

The join time a snapshot gives member gid, or -1.
================
*/
func joinedAt(s Snapshot, gid uint32) int64 {
	for i, m := range s.Members {
		if m.MemberID == gid {
			return s.JoinedAtMs[i]
		}
	}
	return -1
}

/*
================
TestPartyKeyAndJoinTimes
================
*/
func TestPartyKeyAndJoinTimes(t *testing.T) {
	now := int64(1000)
	r := clockedRegistry(&now)
	formed, refusal := r.Form(testDivision, testMember(1), testMember(2), PartyOptionExpShare)
	if refusal != "" || formed.Key == 0 {
		t.Fatalf("Form = %+v %q, want a nonzero key", formed, refusal)
	}
	if joinedAt(formed, testMember(1).MemberID) != 1000 || joinedAt(formed, testMember(2).MemberID) != 1000 {
		t.Fatalf("formation join times = %v, want both 1000", formed.JoinedAtMs)
	}
	now = 5000
	joined, _ := r.Join(testDivision, testMember(1).Name, testMember(3))
	if joined.Key != formed.Key || joinedAt(joined, testMember(3).MemberID) != 5000 || joinedAt(joined, testMember(1).MemberID) != 1000 {
		t.Fatalf("after Join = %+v, want the same key and member3 at 5000", joined)
	}
	if _, _, refusal := r.Appoint(testDivision, testMember(1).Name, testMember(2).MemberID); refusal != "" {
		t.Fatalf("Appoint: %s", refusal)
	}
	if outcome, _ := r.Leave(testDivision, testMember(2).Name); outcome.Dissolved {
		t.Fatal("a three-member party dissolved on one departure")
	}
	after, _ := r.PartyOf(testDivision, testMember(1).Name)
	if after.Key != formed.Key || joinedAt(after, testMember(1).MemberID) != 1000 {
		t.Fatalf("leader changes kept key %d -> %d, times %v", formed.Key, after.Key, after.JoinedAtMs)
	}
	if got := r.KeyOf(testDivision, testMember(3).MemberID); got != formed.Key {
		t.Fatalf("KeyOf(member3) = %d, want %d", got, formed.Key)
	}
	if got := r.KeyOf(testDivision, testMember(2).MemberID); got != 0 {
		t.Fatalf("KeyOf(departed member2) = %d, want 0", got)
	}
	if got := r.KeyOf("other-division", testMember(3).MemberID); got != 0 {
		t.Fatalf("KeyOf in another division = %d, want 0", got)
	}
}

/*
================
TestPartyReformedIsANewKey

A dissolved party's key is never reused: forming again with the same
two characters makes a new key, and a member who left and rejoined gets
a new join time.
================
*/
func TestPartyReformedIsANewKey(t *testing.T) {
	now := int64(1000)
	r := clockedRegistry(&now)
	first, _ := r.Form(testDivision, testMember(1), testMember(2), PartyOptionExpShare)
	if outcome, _ := r.Leave(testDivision, testMember(2).Name); !outcome.Dissolved {
		t.Fatal("a two-member party survived a departure")
	}
	now = 2000
	second, _ := r.Form(testDivision, testMember(1), testMember(2), PartyOptionExpShare)
	if second.Key == first.Key || second.Key == 0 {
		t.Fatalf("re-formed key %d, first %d: want a new one", second.Key, first.Key)
	}
	r.Join(testDivision, testMember(1).Name, testMember(3))
	r.Banish(testDivision, testMember(1).Name, testMember(3).MemberID)
	now = 9000
	back, _ := r.Join(testDivision, testMember(1).Name, testMember(3))
	if joinedAt(back, testMember(3).MemberID) != 9000 {
		t.Fatalf("rejoined member time = %d, want 9000", joinedAt(back, testMember(3).MemberID))
	}
}
