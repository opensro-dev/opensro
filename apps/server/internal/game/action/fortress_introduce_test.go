/*
===========================================================================

fortress_introduce_test.go - the holder About text's fortress frames (#3917)

The world-map fortress tooltip names the holder guild's About text
while it holds one (UIIT_STT_MAP_FORTRESS_GUILD_INTRODUCE). The texts
reach a client at the moments holder names already do: with the
fortress list at every world entry, and beside the conquest frame when
a fortress changes hands. Nobody pushes on an edit.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/siege"
)

/*
================
TestTheConquestNamesTheNewHoldersAboutText

The conquest frame leads and the new holder's 0x13 About row follows:
clients end the old holder's text at the conquest and read the new
holder's from this frame. A holder that wrote none sends the conquest
alone.
================
*/
func TestTheConquestNamesTheNewHoldersAboutText(t *testing.T) {
	rt := &Runtime{Guilds: fortressGuilds{guild: domain.GuildRecord{ID: 77, Name: "Raiders", Introduce: "Hold the west gate"}}}
	out := rt.conquestFrames(testDivision, 1, 77)
	if len(out) != 1 || len(out[0].Frames) != 2 {
		t.Fatalf("conquest frames %+v", out)
	}
	if out[0].Frames[0].Payload[0] != siege.SubtypeConquest {
		t.Fatalf("the conquest frame does not lead: %x", out[0].Frames[0].Payload)
	}
	want := []byte{0x13, 1, 1, 0, 0, 0, byte(len("Hold the west gate")), 0}
	want = append(want, "Hold the west gate"...)
	if !bytes.Equal(out[0].Frames[1].Payload, want) {
		t.Fatalf("introduce frame\n got %x\nwant %x", out[0].Frames[1].Payload, want)
	}
	rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: 78, Name: "Quiet"}}
	if out := rt.conquestFrames(testDivision, 1, 78); len(out) != 1 || len(out[0].Frames) != 1 {
		t.Fatalf("an unwritten conquest sent %+v", out)
	}
}

/*
================
TestEntryCarriesTheHolderAboutRowsWithTheFortressList

At every world entry the 0x13 rows ride right after the subtype-0
list, so a viewer reads current holders and their texts together; a
nil payload (no wiring, no text) adds nothing.
================
*/
func TestEntryCarriesTheHolderAboutRowsWithTheFortressList(t *testing.T) {
	rt, c, _ := fortressFixtureWithClock(t, testFieldFortGate)
	introduces := []byte{0x13, 1}
	rt.FortressList = func(int64) []byte { return []byte{0} }
	rt.FortressIntroduces = func() []byte { return introduces }
	var payloads [][]byte
	for _, frame := range rt.FortressEntryFrames(testDivision, c) {
		if frame.Opcode == opFortressWarState {
			payloads = append(payloads, frame.Payload)
		}
	}
	if len(payloads) < 2 || !bytes.Equal(payloads[0], []byte{0}) || !bytes.Equal(payloads[1], introduces) {
		t.Fatalf("entry payloads % X", payloads)
	}
	rt.FortressIntroduces = func() []byte { return nil }
	for _, frame := range rt.FortressEntryFrames(testDivision, c) {
		if frame.Opcode == opFortressWarState && bytes.Equal(frame.Payload, introduces) {
			t.Fatalf("a nil introduce payload still rode: % X", frame.Payload)
		}
	}
}
