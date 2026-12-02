/*
===========================================================================

honor_test.go - the port's /HONOR on the GM lane

Port-only, not native (SRO_ACTIVITY_HONOR): subcmd 0xFE with u16-sized text.
The lane decodes it exactly, forwards the text to the owner and answers
the owner's line on both results; a non-GM sender is silent.

===========================================================================
*/
package gmcommand

import (
	"bytes"
	"testing"
)

// honorOwner records /HONOR calls and answers with ok and text.
type honorOwner struct {
	ok    bool
	text  string
	calls int
	gm    string
	typed string
}

func (o *honorOwner) ToggleGMBodyStatus(string, string, uint8) bool { return false }

func (o *honorOwner) HonorGM(_, gm, text string) (string, bool) {
	o.calls++
	o.gm, o.typed = gm, text
	return o.text, o.ok
}

/*
================
honorFrame
================
*/
func honorFrame(text string) []byte {
	return append([]byte{SubHonor, byte(len(text)), byte(len(text) >> 8)}, text...)
}

/*
================
TestHonorDecodesItsText
================
*/
func TestHonorDecodesItsText(t *testing.T) {
	request, err := DecodeGmCommand(honorFrame("Hero 250"))
	if err != nil || request.Text != "Hero 250" {
		t.Fatalf("decode = %+v, %v", request, err)
	}
	if _, err := DecodeGmCommand(append(honorFrame("eval"), 0)); err == nil {
		t.Fatal("trailing bytes were accepted")
	}
}

/*
================
TestHonorForwardsAndAnswers
================
*/
func TestHonorForwardsAndAnswers(t *testing.T) {
	gm := gmChar("Gm", true, 0x1000)
	owner := &honorOwner{ok: true, text: "Hero +250: week 250, balance 250"}
	out := HandleGmCommand(testDeps(gm), &stubPresence{}, testDivision, gm, honorFrame("Hero 250"), owner)
	if owner.calls != 1 || owner.gm != "Gm" || owner.typed != "Hero 250" {
		t.Fatalf("owner saw %+v", owner)
	}
	if want := EncodeModerationReply(AckResultOK, SubHonor, owner.text); !bytes.Equal(out.Ack, want) {
		t.Fatalf("ack % X, want % X", out.Ack, want)
	}
	owner.ok, owner.text = false, "activity honor is off (SRO_ACTIVITY_HONOR)"
	out = HandleGmCommand(testDeps(gm), &stubPresence{}, testDivision, gm, honorFrame("eval"), owner)
	if want := EncodeModerationReply(AckResultFail, SubHonor, owner.text); !bytes.Equal(out.Ack, want) || out.Refusal == "" {
		t.Fatalf("refused ack % X (%q), want % X with a reason", out.Ack, out.Refusal, want)
	}
	player := gmChar("Player", false, 0x1000)
	owner.calls = 0
	if out := HandleGmCommand(testDeps(player), &stubPresence{}, testDivision, player, honorFrame("eval"), owner); out.Ack != nil || owner.calls != 0 {
		t.Fatalf("non-GM got ack % X and %d call(s)", out.Ack, owner.calls)
	}
}
