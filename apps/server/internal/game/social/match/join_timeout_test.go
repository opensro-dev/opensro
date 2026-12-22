package match_test

import (
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/match"
)

// The owner's client never answers: the joiner must still get its no-reply
// answer and be free to ask again, and the owner's late answer is void.
func TestUnansweredJoinExpiresWithNoReply(t *testing.T) {
	const waitMs, entry = 20_000, 1
	seed := func(name string, level int64) *enterworld.Character {
		return &enterworld.Character{Name: name, ModelCodename: "CHAR_CH_MAN_ADVENTURER",
			RaceIndex: e2eInt64(enterworld.RaceChina), Gender: e2eInt64(enterworld.GenderMale), Level: e2eInt64(level)}
	}
	server := startJoinServer(t, filepath.Join(t.TempDir(), "authority"),
		[]*enterworld.Character{seed(e2eMiraName, 60), seed(e2eJackName, 20)})
	mira, jack := dialWS(t, server.srv), dialWS(t, server.srv)
	helloWS(t, mira)
	enterWorld(t, mira, e2eMiraName)
	helloWS(t, jack)
	enterWorld(t, jack, e2eJackName)

	sendFrame(t, mira, match.OpPartyRegisterRequest, partyRequest(0, 777, 5, 0, 1, 80, "mira party"))
	expectFrame(t, mira, match.OpPartyRegisterAck, "match.OpPartyRegisterAck")
	parked := time.Now().UnixMilli()
	sendFrame(t, jack, match.OpPartyJoinRequest, u32le(entry))
	expectFrame(t, mira, match.OpPartyJoinRequest, "match.OpPartyJoinRequest")

	server.runtime.ExpireJoinRequests(parked + waitMs - 1)
	if count := server.runtime.PendingJoinCount(); count != 1 {
		t.Fatalf("%d requests before the deadline, want 1", count)
	}
	server.runtime.ExpireJoinRequests(time.Now().UnixMilli() + waitMs)
	expectExactFrame(t, jack, match.OpPartyJoinAck, []byte{1, match.JoinAckNoReply}, "unanswered join")

	sendFrame(t, mira, match.OpPartyJoinAnswer, joinAnswer(1, entry, match.JoinAnswerAccept))
	sendFrame(t, jack, match.OpPartyJoinRequest, u32le(entry))
	expectFrame(t, mira, match.OpPartyJoinRequest, "match.OpPartyJoinRequest")
	if _, partied := server.partyRt.Registry().PartyOf(e2eDivision, e2eJackName); partied {
		t.Fatal("a late accept formed a party")
	}
}
