/*
===========================================================================

fortress_intro_test.go - the fortress introduction at the manager

The tax fixture's held fortress with the feature on: the holder's
members read the text, its master alone writes it, and every refusal
lands in the later server's order (#5341). Off, the actions name no
fortress the shard serves, exactly as a stock client could only meet.

===========================================================================
*/
package action

import (
	"bytes"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
)

/*
================
introManagerFixture

The fortress-tax fixture with the introduction switched on and the
character standing as a member of the holding guild.
================
*/
func introManagerFixture(t *testing.T) *doorRuntime {
	t.Helper()
	t.Setenv(fortress.EnvFortIntroduction, "on")
	d := fortressTaxFixture(t)
	record, ok := d.rt.Fortresses.Get(testDivision, fortressTaxTestID)
	if !ok {
		t.Fatal("the tax fixture's fortress is not served")
	}
	holder := record.Holder()
	d.character.GuildID = &holder
	return d
}

/*
================
introAnswer

One introduction request through the dispatcher, returning the
answer's payload bytes.
================
*/
func introAnswer(t *testing.T, d *doorRuntime, action uint8, fortressID uint32, text string) []byte {
	t.Helper()
	w := wire.NewWriter(16).U32(fortressTaxTestNPC).U8(action).U32(fortressID)
	if action == siege.ActionIntroSet {
		w.U16(uint16(len(text))).Bytes([]byte(text))
	}
	return forgeReply(t, d.rt.HandleFortressInteraction(testDivision, d.character, w.Payload()))
}

/*
================
TestIntroManagerRoundTrip
================
*/
func TestIntroManagerRoundTrip(t *testing.T) {
	d := introManagerFixture(t)
	empty := []byte{siege.ActionIntroQuery, 1, 1, 0, 0, 0, 0, 0}
	if got := introAnswer(t, d, siege.ActionIntroQuery, fortressTaxTestID, ""); !bytes.Equal(got, empty) {
		t.Fatalf("unwritten query = %x, want %x", got, empty)
	}
	written := []byte{siege.ActionIntroSet, 1, 1, 0, 0, 0}
	if got := introAnswer(t, d, siege.ActionIntroSet, fortressTaxTestID, "The Wolves hold this fort."); !bytes.Equal(got, written) {
		t.Fatalf("master set = %x, want %x", got, written)
	}
	text := "The Wolves hold this fort."
	filled := append([]byte{siege.ActionIntroQuery, 1, 1, 0, 0, 0, byte(len(text)), 0}, text...)
	if got := introAnswer(t, d, siege.ActionIntroQuery, fortressTaxTestID, ""); !bytes.Equal(got, filled) {
		t.Fatalf("written query = %x, want %x", got, filled)
	}
	record, _ := d.rt.Fortresses.Get(testDivision, fortressTaxTestID)
	if record.Introduction != "The Wolves hold this fort." {
		t.Fatalf("live introduction = %q, want the set text", record.Introduction)
	}
	rows, _, err := d.authority.Fortresses().FortressState(testDivision)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Introduction != "The Wolves hold this fort." {
		t.Fatalf("stored row after the set = %+v, want the text on the row", rows)
	}
	// Writing the same text again still answers success (the native
	// update runs either way).
	if got := introAnswer(t, d, siege.ActionIntroSet, fortressTaxTestID, "The Wolves hold this fort."); !bytes.Equal(got, written) {
		t.Fatalf("unchanged set = %x, want %x", got, written)
	}
}

/*
================
TestIntroManagerRefusals

Each refusal in the later server's order: fortress, holder, master,
length - with the boundary byte exactly at the cap admitted.
================
*/
func TestIntroManagerRefusals(t *testing.T) {
	refusal := func(action, code uint8) []byte { return []byte{action, 2, code} }

	d := introManagerFixture(t)
	if got := introAnswer(t, d, siege.ActionIntroQuery, 999, ""); !bytes.Equal(got, refusal(siege.ActionIntroQuery, fortressErrInvalid)) {
		t.Fatalf("unknown-fortress query = %x, want the invalid refusal", got)
	}
	if got := introAnswer(t, d, siege.ActionIntroSet, 999, "x"); !bytes.Equal(got, refusal(siege.ActionIntroSet, fortressErrInvalid)) {
		t.Fatalf("unknown-fortress set = %x, want the invalid refusal", got)
	}

	d = introManagerFixture(t)
	d.character.GuildID = nil
	if got := introAnswer(t, d, siege.ActionIntroQuery, fortressTaxTestID, ""); !bytes.Equal(got, refusal(siege.ActionIntroQuery, fortressErrNotHolder)) {
		t.Fatalf("guildless query = %x, want the not-holder refusal", got)
	}

	d = introManagerFixture(t)
	stranger := int64(777)
	d.character.GuildID = &stranger
	if got := introAnswer(t, d, siege.ActionIntroQuery, fortressTaxTestID, ""); !bytes.Equal(got, refusal(siege.ActionIntroQuery, fortressErrNotHolder)) {
		t.Fatalf("stranger query = %x, want the not-holder refusal", got)
	}
	if got := introAnswer(t, d, siege.ActionIntroSet, fortressTaxTestID, "x"); !bytes.Equal(got, refusal(siege.ActionIntroSet, fortressErrNotHolder)) {
		t.Fatalf("stranger set = %x, want the not-holder refusal", got)
	}

	// A member who is not the master reads but may not write.
	d = introManagerFixture(t)
	record, _ := d.rt.Fortresses.Get(testDivision, fortressTaxTestID)
	holder := record.Holder()
	d.rt.Guilds = &dungeonGuildStore{
		guild:   domain.GuildRecord{ID: holder},
		members: []domain.GuildMemberRecord{{CharID: d.character.ID, Name: d.character.Name, Grade: 1}},
	}
	if got := introAnswer(t, d, siege.ActionIntroSet, fortressTaxTestID, "x"); !bytes.Equal(got, refusal(siege.ActionIntroSet, fortressErrNotMaster)) {
		t.Fatalf("member set = %x, want the not-master refusal", got)
	}

	d = introManagerFixture(t)
	tooLong := strings.Repeat("a", fortress.MaxIntroductionBytes+1)
	if got := introAnswer(t, d, siege.ActionIntroSet, fortressTaxTestID, tooLong); !bytes.Equal(got, refusal(siege.ActionIntroSet, fortressErrIntroTooLong)) {
		t.Fatalf("over-long set = %x, want the length refusal", got)
	}
	atCap := strings.Repeat("a", fortress.MaxIntroductionBytes)
	written := []byte{siege.ActionIntroSet, 1, 1, 0, 0, 0}
	if got := introAnswer(t, d, siege.ActionIntroSet, fortressTaxTestID, atCap); !bytes.Equal(got, written) {
		t.Fatalf("at-cap set = %x, want %x", got, written)
	}
}

/*
================
TestIntroManagerOffByDefault

Without the shard switch the actions are refused as an unknown
fortress: a stock client sending nothing changes nothing, and a
modified one learns no new behaviour.
================
*/
func TestIntroManagerOffByDefault(t *testing.T) {
	d := fortressTaxFixture(t)
	record, ok := d.rt.Fortresses.Get(testDivision, fortressTaxTestID)
	if !ok {
		t.Fatal("the tax fixture's fortress is not served")
	}
	holder := record.Holder()
	d.character.GuildID = &holder
	refusal := func(action uint8) []byte { return []byte{action, 2, fortressErrInvalid} }
	if got := introAnswer(t, d, siege.ActionIntroQuery, fortressTaxTestID, ""); !bytes.Equal(got, refusal(siege.ActionIntroQuery)) {
		t.Fatalf("off query = %x, want the invalid refusal", got)
	}
	if got := introAnswer(t, d, siege.ActionIntroSet, fortressTaxTestID, "x"); !bytes.Equal(got, refusal(siege.ActionIntroSet)) {
		t.Fatalf("off set = %x, want the invalid refusal", got)
	}
	if record, _ := d.rt.Fortresses.Get(testDivision, fortressTaxTestID); record.Introduction != "" {
		t.Fatalf("introduction with the feature off = %q, want none written", record.Introduction)
	}
}
