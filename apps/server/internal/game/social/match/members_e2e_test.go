/*
===========================================================================

members_e2e_test.go - the v1.696 listing member card (port-only)

Driven over the real transport with the wiring.go seams
(startJoinServerWith). SRO_V1696_SOCIAL on answers 0x7FD7 with the
listing party's member records; off leaves it unregistered.

===========================================================================
*/
package match_test

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/match"
	"opensro.online/server/internal/game/social/party"
)

/*
================
membersSeeds
================
*/
func membersSeeds() []*enterworld.Character {
	seed := func(name string, level int64) *enterworld.Character {
		return &enterworld.Character{Name: name, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: e2eInt64(enterworld.RaceChina), Gender: e2eInt64(enterworld.GenderMale), Level: e2eInt64(level)}
	}
	return []*enterworld.Character{seed(e2eMiraName, 60), seed(e2eJackName, 20), seed(e2eKateName, 25)}
}

/*
================
TestPartyMembersCardListsTheListingParty

Mira lists partyless: Kate's request gets Mira's record alone. Jack
joins through the listing: the next answer carries both, leader first.
An id no listing holds is refused, and a malformed body is dropped.
================
*/
func TestPartyMembersCardListsTheListingParty(t *testing.T) {
	server := startJoinServerWith(t, filepath.Join(t.TempDir(), "authority"), membersSeeds(), func(runtime *match.Runtime) {
		runtime.V1696Social = true
	})
	mira := dialWS(t, server.srv)
	helloWS(t, mira)
	enterWorld(t, mira, e2eMiraName)
	jack := dialWS(t, server.srv)
	helloWS(t, jack)
	enterWorld(t, jack, e2eJackName)
	kate := dialWS(t, server.srv)
	helloWS(t, kate)
	enterWorld(t, kate, e2eKateName)

	sendFrame(t, mira, match.OpPartyRegisterRequest, partyRequest(0, 777, 5, 0, 1, 80, "mira party"))
	expectFrame(t, mira, match.OpPartyRegisterAck, "mira party register ack")
	miraRow := party.EncodeMaskedMemberRow(party.MemberRow{Name: e2eMiraName, Level: 60, ModelRefID: 1907, Masteries: true})
	sendFrame(t, kate, match.OpPartyMembersRequest, u32le(1))
	expectExactFrame(t, kate, match.OpPartyMembersReply, concat([]byte{1, 1}, miraRow), "partyless owner alone")

	sendFrame(t, jack, match.OpPartyJoinRequest, u32le(1))
	expectFrame(t, mira, match.OpPartyJoinRequest, "owner notify for jack")
	sendFrame(t, mira, match.OpPartyJoinAnswer, joinAnswer(1, 1, 1))
	formed := []party.MemberRow{chinaRow(gidMira, e2eMiraName, 60), chinaRow(gidJack, e2eJackName, 20)}
	expectJoinSeed(t, mira, gidMira, gidMira, 5, formed, "mira formed seed")
	expectJoinSeed(t, jack, gidJack, gidMira, 5, formed, "jack formed seed")
	expectExactFrame(t, jack, match.OpPartyJoinAck, []byte{1, 1}, "jack join complete")

	jackRow := party.EncodeMaskedMemberRow(party.MemberRow{Name: e2eJackName, Level: 20, ModelRefID: 1907, Masteries: true})
	sendFrame(t, kate, match.OpPartyMembersRequest, u32le(1))
	expectExactFrame(t, kate, match.OpPartyMembersReply, concat([]byte{1, 2}, miraRow, jackRow), "the formed party")

	sendFrame(t, kate, match.OpPartyMembersRequest, u32le(99))
	expectExactFrame(t, kate, match.OpPartyMembersReply, []byte{2, 2, 0}, "no such listing")
	sendFrame(t, kate, match.OpPartyJoinRequest, u32le(1))
	expectFrame(t, mira, match.OpPartyJoinRequest, "pending application")
	sendFrame(t, mira, party.OpPartyAppointRequest, u32le(gidJack))
	expectExactFrame(t, kate, match.OpPartyJoinAck, match.EncodeJoinAck(match.JoinAckNoReply), "pending applicant released")
	expectExactFrame(t, mira, match.OpPartyDeleteAck, match.EncodeDeleteAck(1), "former leader listing cleared")
	expectExactFrame(t, mira, party.OpPartyUpdate, party.EncodePartyDelegate3E58(gidJack), "old leader notified")
	expectExactFrame(t, jack, party.OpPartyUpdate, party.EncodePartyDelegate3E58(gidJack), "new leader notified")
	sendFrame(t, kate, match.OpPartyMembersRequest, u32le(1))
	expectExactFrame(t, kate, match.OpPartyMembersReply, []byte{2, 2, 0}, "obsolete listing removed")
	// A malformed body gets no answer: the next frame is the page.
	sendFrame(t, kate, match.OpPartyMembersRequest, []byte{1, 0})
	sendFrame(t, kate, match.OpPartyPageRequest, []byte{1})
	expectFrame(t, kate, match.OpPartyListingPage, "page after a malformed request")
}

/*
================
TestPartyMembersCardOffIsUnregistered

SRO_V1696_SOCIAL off (native): 0x7FD7 is dropped like any unknown
request; the next frame Kate sees is the page she asked for after it.
================
*/
func TestPartyMembersCardOffIsUnregistered(t *testing.T) {
	server := startJoinServer(t, filepath.Join(t.TempDir(), "authority"), membersSeeds())
	mira := dialWS(t, server.srv)
	helloWS(t, mira)
	enterWorld(t, mira, e2eMiraName)
	kate := dialWS(t, server.srv)
	helloWS(t, kate)
	enterWorld(t, kate, e2eKateName)

	sendFrame(t, mira, match.OpPartyRegisterRequest, partyRequest(0, 777, 5, 0, 1, 80, "mira party"))
	expectFrame(t, mira, match.OpPartyRegisterAck, "mira party register ack")
	sendFrame(t, kate, match.OpPartyMembersRequest, u32le(1))
	sendFrame(t, kate, match.OpPartyPageRequest, []byte{1})
	expectFrame(t, kate, match.OpPartyListingPage, "the page, with no member reply before it")
}

/*
================
TestEncodePartyMembersReplyCapsTheRoster
================
*/
func TestEncodePartyMembersReplyCapsTheRoster(t *testing.T) {
	rows := make([][]byte, 10)
	for i := range rows {
		rows[i] = []byte{byte(i)}
	}
	got := match.EncodePartyMembersReply(rows)
	want := []byte{1, 8, 0, 1, 2, 3, 4, 5, 6, 7}
	if string(got) != string(want) {
		t.Fatalf("reply = % x, want % x", got, want)
	}
}
