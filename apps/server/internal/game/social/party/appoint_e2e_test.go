/*
===========================================================================

appoint_e2e_test.go - voluntary party master appoint over the wire

Port-only, later-native (v1.696): the leader's 0x706E {u32 memberId}
fans 0x3E58 type-9 LEADER DELEGATE to every member. Non-leaders and
bad targets are refused silently (no frame).

===========================================================================
*/
package party_test

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/social/party"
)

/*
================
TestPartyAppointDisabled
================
*/
func TestPartyAppointDisabled(t *testing.T) {
	server := startPartyServer(t, filepath.Join(t.TempDir(), "authority"), true)
	a := dialWS(t, server.srv)
	helloWS(t, a)
	enterWorld(t, a, e2eNameA)
	b := dialWS(t, server.srv)
	helloWS(t, b)
	enterWorld(t, b, e2eNameB)
	reg := server.runtime.Registry()
	if _, reason := reg.Form(e2eDivision, party.Member{MemberID: gidA, Name: e2eNameA}, party.Member{MemberID: gidB, Name: e2eNameB}, 0); reason != "" {
		t.Fatal(reason)
	}
	sendFrame(t, a, party.OpPartyAppointRequest, u32le(gidB))
	gameReadyBarrier(t, a, "no appointment on a native shard")
	if snap, ok := reg.PartyOf(e2eDivision, e2eNameB); !ok || snap.LeaderID != gidA {
		t.Fatalf("disabled shard changed leader: %+v", snap)
	}
}

// TestPartyAppointMasterOverWire checks all three clients after a transfer.
func TestPartyAppointMasterOverWire(t *testing.T) {
	server := startPartyServer(t, filepath.Join(t.TempDir(), "authority"), true, func(r *party.Runtime) { r.V1696Social = true })
	connA := dialWS(t, server.srv)
	helloWS(t, connA)
	enterWorld(t, connA, e2eNameA)
	connB := dialWS(t, server.srv)
	helloWS(t, connB)
	enterWorld(t, connB, e2eNameB)
	connC := dialWS(t, server.srv)
	helloWS(t, connC)
	enterWorld(t, connC, e2eNameC)
	registry := server.runtime.Registry()
	if _, reason := registry.Form(e2eDivision, party.Member{MemberID: gidA, Name: e2eNameA}, party.Member{MemberID: gidB, Name: e2eNameB}, 0); reason != "" {
		t.Fatal(reason)
	}
	if _, reason := registry.Join(e2eDivision, e2eNameA, party.Member{MemberID: gidC, Name: e2eNameC}); reason != "" {
		t.Fatal(reason)
	}

	// Non-leader appoint: silent.
	sendFrame(t, connB, party.OpPartyAppointRequest, u32le(gidC))
	gameReadyBarrier(t, connA, "non-leader appoint toward A")
	gameReadyBarrier(t, connB, "non-leader appoint toward B")
	if snapshot, ok := registry.PartyOf(e2eDivision, e2eNameA); !ok || snapshot.LeaderID != gidA {
		t.Fatalf("leader changed after non-leader appoint: %+v ok=%v", snapshot, ok)
	}

	// Unknown member: silent.
	sendFrame(t, connA, party.OpPartyAppointRequest, u32le(gidD))
	gameReadyBarrier(t, connA, "unknown appoint")
	if snapshot, ok := registry.PartyOf(e2eDivision, e2eNameA); !ok || snapshot.LeaderID != gidA {
		t.Fatalf("leader changed after unknown appoint: %+v ok=%v", snapshot, ok)
	}

	// Success: every member gets type-9 naming C.
	sendFrame(t, connA, party.OpPartyAppointRequest, u32le(gidC))
	delegate := party.EncodePartyDelegate3E58(gidC)
	expectExactFrame(t, connA, party.OpPartyUpdate, delegate, "A's appoint fan-out")
	expectExactFrame(t, connB, party.OpPartyUpdate, delegate, "B's appoint fan-out")
	expectExactFrame(t, connC, party.OpPartyUpdate, delegate, "C's appoint fan-out")

	snapshot, ok := registry.PartyOf(e2eDivision, e2eNameA)
	if !ok || snapshot.LeaderID != gidC || len(snapshot.Members) != 3 {
		t.Fatalf("party after appoint = %+v (ok=%v), want C leading three", snapshot, ok)
	}

	// The new leader's leader-only banish works.
	sendFrame(t, connC, party.OpPartyBanishRequest, u32le(gidB))
	booted := party.EncodePartyLeave3E58(gidB, party.PartyLeaveReasonBooted)
	expectExactFrame(t, connB, party.OpPartyUpdate, booted, "B's BOOTED push")
	expectExactFrame(t, connC, party.OpPartyUpdate, booted, "C's boot fan-out")
}
