/*
===========================================================================

mission_test.go - the port's /MISSION on the GM lane

Port-only, custom (SRO_SERVER_MISSIONS): subcmd 0xED with u16-sized text.
The lane decodes it exactly, forwards the text to the owner and answers
the owner's line on both results; a non-GM sender is silent, and a lane
owner without the command answers unavailable.

===========================================================================
*/
package gmcommand

import (
	"bytes"
	"strings"
	"testing"
)

// missionOwner records /MISSION calls and answers with ok and text.
type missionOwner struct {
	ok    bool
	text  string
	calls int
	gm    string
	typed string
}

func (o *missionOwner) ToggleGMBodyStatus(string, string, uint8) bool { return false }

func (o *missionOwner) ServerMissionGM(_, gm, text string) (string, bool) {
	o.calls++
	o.gm, o.typed = gm, text
	return o.text, o.ok
}

/*
================
missionFrame
================
*/
func missionFrame(text string) []byte {
	return append([]byte{SubServerMission, byte(len(text)), byte(len(text) >> 8)}, text...)
}

/*
================
TestMissionDecodesItsText
================
*/
func TestMissionDecodesItsText(t *testing.T) {
	request, err := DecodeGmCommand(missionFrame("cancel 12"))
	if err != nil || request.Subcmd != SubServerMission || request.Text != "cancel 12" {
		t.Fatalf("decode = %+v, %v", request, err)
	}
	if _, err := DecodeGmCommand(append(missionFrame("status"), 0)); err == nil {
		t.Fatal("trailing bytes were accepted")
	}
	if _, err := DecodeGmCommand(missionFrame(strings.Repeat("x", ServerMissionTextMaxBytes+1))); err == nil {
		t.Fatal("an oversized text was accepted")
	}
}

/*
================
TestMissionForwardsAndAnswers
================
*/
func TestMissionForwardsAndAnswers(t *testing.T) {
	gm := gmChar("Gm", true, 0x1000)
	owner := &missionOwner{ok: true, text: "mission 3 completed; event instance 2 scheduled"}
	out := HandleGmCommand(testDeps(gm), &stubPresence{}, testDivision, gm, missionFrame("complete"), owner)
	if owner.calls != 1 || owner.gm != "Gm" || owner.typed != "complete" {
		t.Fatalf("owner saw %+v", owner)
	}
	if want := EncodeModerationReply(AckResultOK, SubServerMission, owner.text); !bytes.Equal(out.Ack, want) {
		t.Fatalf("ack % X, want % X", out.Ack, want)
	}
	owner.ok, owner.text = false, "server missions are off (SRO_SERVER_MISSIONS)"
	out = HandleGmCommand(testDeps(gm), &stubPresence{}, testDivision, gm, missionFrame("status"), owner)
	if want := EncodeModerationReply(AckResultFail, SubServerMission, owner.text); !bytes.Equal(out.Ack, want) || out.Refusal == "" {
		t.Fatalf("refused ack % X (%q), want % X with a reason", out.Ack, out.Refusal, want)
	}
	player := gmChar("Player", false, 0x1000)
	owner.calls = 0
	if out := HandleGmCommand(testDeps(player), &stubPresence{}, testDivision, player, missionFrame("status"), owner); out.Ack != nil || owner.calls != 0 {
		t.Fatalf("non-GM got ack % X and %d call(s)", out.Ack, owner.calls)
	}
	honorOnly := &honorOwner{}
	out = HandleGmCommand(testDeps(gm), &stubPresence{}, testDivision, gm, missionFrame("status"), honorOnly)
	if want := EncodeModerationReply(AckResultFail, SubServerMission, "server missions unavailable"); !bytes.Equal(out.Ack, want) {
		t.Fatalf("an owner without /MISSION answered % X, want % X", out.Ack, want)
	}
}
