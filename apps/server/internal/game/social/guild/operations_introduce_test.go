/*
===========================================================================

operations_introduce_test.go - the About Guild edit and GP history
read (#3917), against the real authority store

The leader (full permission mask) writes the About text and the
update fans out; a member without the guild-text bit is refused with
the family's permission code; the 120-character cap counts decoded
characters, so 120 double-byte characters pass and 121 do not; an
empty text clears a standing About. The history read answers the
recorded spends in the native entry layout, and a guildless ask is
refused with the not-member code.

===========================================================================
*/
package guild_test

import (
	"bytes"
	"encoding/binary"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guild"
)

// introducePayload composes the port-only edit body {u16-len ANSI text}.
func introducePayload(text string) []byte {
	buf := &bytes.Buffer{}
	_ = binary.Write(buf, binary.LittleEndian, uint16(len(text)))
	buf.WriteString(text)
	return buf.Bytes()
}

// introduceUpdateOracle hand-rolls the update frame {u16-len ANSI text}.
func introduceUpdateOracle(text string) []byte {
	return introducePayload(text)
}

// recentTestMs is the wall clock the history window measures against:
// spends stamped near it stay readable, as on a live shard.
func recentTestMs() int64 {
	return time.Now().UnixMilli()
}

func TestHandleIntroduceEditWritesAndFansOut(t *testing.T) {
	deps, authority, alfa, _, guildID := newTwoMemberGuildFixture(t)

	outcome := guild.HandleIntroduceEdit(deps, mutatorDivision, alfa, introducePayload("Hold the west gate"))
	if outcome.Refusal != "" {
		t.Fatalf("leader introduce edit refused: %s", outcome.Refusal)
	}
	if !bytes.Equal(outcome.AckPayload, []byte{1}) {
		t.Fatalf("ack = %v, want {1}", outcome.AckPayload)
	}
	if !bytes.Equal(outcome.PushPayload, introduceUpdateOracle("Hold the west gate")) {
		t.Fatalf("push = %v, want the update oracle", outcome.PushPayload)
	}
	if len(outcome.MemberNames) != 2 {
		t.Fatalf("member names = %v, want both members", outcome.MemberNames)
	}
	record, _, ok := authority.Guilds().Guild(mutatorDivision, guildID)
	if !ok || record.Introduce != "Hold the west gate" {
		t.Fatalf("stored introduce = %q (ok %v), want the written text", record.Introduce, ok)
	}

	// An empty edit clears the standing text.
	outcome = guild.HandleIntroduceEdit(deps, mutatorDivision, alfa, introducePayload(""))
	if outcome.Refusal != "" {
		t.Fatalf("clearing introduce edit refused: %s", outcome.Refusal)
	}
	record, _, _ = authority.Guilds().Guild(mutatorDivision, guildID)
	if record.Introduce != "" {
		t.Fatalf("stored introduce = %q, want cleared", record.Introduce)
	}
}

func TestHandleIntroduceEditRefusals(t *testing.T) {
	deps, authority, alfa, berk, guildID := newTwoMemberGuildFixture(t)

	// Berk holds the kick bit only: the guild-text bit refuses him
	// with the family's permission code and nothing is written.
	outcome := guild.HandleIntroduceEdit(deps, mutatorDivision, berk, introducePayload("Berk was here"))
	if !bytes.Equal(outcome.ErrorPayload, []byte{2, guild.GuildErrPermissionDenied}) {
		t.Fatalf("member edit error = %v, want {2, permission}", outcome.ErrorPayload)
	}
	if record, _, _ := authority.Guilds().Guild(mutatorDivision, guildID); record.Introduce != "" {
		t.Fatalf("refused edit wrote %q", record.Introduce)
	}

	// The cap counts characters: exactly 120 pass, 121 refuse
	// silently (no error frame, as the notice's client limits do).
	if outcome := guild.HandleIntroduceEdit(deps, mutatorDivision, alfa, introducePayload(strings.Repeat("a", 120))); outcome.Refusal != "" {
		t.Fatalf("120-char edit refused: %s", outcome.Refusal)
	}
	outcome = guild.HandleIntroduceEdit(deps, mutatorDivision, alfa, introducePayload(strings.Repeat("a", 121)))
	if outcome.Refusal == "" || outcome.ErrorPayload != nil {
		t.Fatalf("121-char edit = (%q, %v), want a silent refusal", outcome.Refusal, outcome.ErrorPayload)
	}

	// Wide text counts once per character: 120 three-byte characters
	// (360 wire bytes) pass, 121 refuse.
	if outcome := guild.HandleIntroduceEdit(deps, mutatorDivision, alfa, introducePayload(strings.Repeat("\uac00", 120))); outcome.Refusal != "" {
		t.Fatalf("120 wide-char edit refused: %s", outcome.Refusal)
	}
	if outcome := guild.HandleIntroduceEdit(deps, mutatorDivision, alfa, introducePayload(strings.Repeat("\uac00", 121))); outcome.Refusal == "" {
		t.Fatal("121 wide-char edit accepted")
	}
}

func TestHandleGpHistoryAnswersRecordedSpends(t *testing.T) {
	deps, authority, _, berk, guildID := newTwoMemberGuildFixture(t)

	// Inside the thirty-day window the read keeps: the store read
	// hides spends older than it, as the reference read does.
	recent := recentTestMs()
	spends := []domain.GuildGPHistoryEntry{
		{CharacterID: berk.ID, Name: "Berk", Amount: 300, Category: domain.GuildGPHistoryStructures, AtMs: recent - 1000},
		{CharacterID: berk.ID, Name: "Berk", Amount: 50, Category: domain.GuildGPHistoryItemBuy, AtMs: recent},
	}
	for _, spend := range spends {
		if !authority.Guilds().RecordGuildGPSpend(mutatorDivision, guildID, spend) {
			t.Fatalf("recording spend %+v refused", spend)
		}
	}

	outcome := guild.HandleGpHistory(deps, mutatorDivision, berk)
	if outcome.Refusal != "" {
		t.Fatalf("member history read refused: %s", outcome.Refusal)
	}
	// Newest first: the item buy (later stamp) precedes the structure.
	oracle := &bytes.Buffer{}
	oracle.WriteByte(1)
	oracle.WriteByte(2)
	for _, spend := range []domain.GuildGPHistoryEntry{spends[1], spends[0]} {
		_ = binary.Write(oracle, binary.LittleEndian, uint32(spend.AtMs/1000))
		_ = binary.Write(oracle, binary.LittleEndian, uint16(len(spend.Name)))
		oracle.WriteString(spend.Name)
		_ = binary.Write(oracle, binary.LittleEndian, spend.Amount)
		oracle.WriteByte(uint8(spend.Category))
	}
	if !bytes.Equal(outcome.AckPayload, oracle.Bytes()) {
		t.Fatalf("history ack = %v, want the native-layout oracle %v", outcome.AckPayload, oracle.Bytes())
	}
}

func TestHandleGpHistoryRefusesTheGuildless(t *testing.T) {
	deps, _, alfa, _ := newMutatorFixture(t)

	outcome := guild.HandleGpHistory(deps, mutatorDivision, alfa)
	if !bytes.Equal(outcome.ErrorPayload, []byte{2, guild.GuildErrNotMember}) {
		t.Fatalf("guildless read error = %v, want {2, not-member}", outcome.ErrorPayload)
	}
}

func TestSeedFrameCarriesAStandingIntroduce(t *testing.T) {
	guildID := int64(42)
	withText := staticGuildStore{
		division: enterworld.DefaultDivisionID,
		guildID:  guildID,
		guild:    enterworld.GuildRecord{ID: guildID, Name: "NightWatch", Introduce: "Hold the west gate"},
		members:  []enterworld.GuildMemberRecord{{CharID: 7, Name: "guilded"}},
	}
	frames := guild.AppendSeedFrame(nil, withText, nil, enterworld.DefaultDivisionID, guildSeedCharacter(guildID))
	var seed []byte
	for _, frame := range frames {
		if frame.NativeOpcode == guild.OpGuildIntroduceUpdate {
			seed = frame.Payload
		}
	}
	if !bytes.Equal(seed, introduceUpdateOracle("Hold the west gate")) {
		t.Fatalf("seeded introduce frame = %v, want the update oracle", seed)
	}

	// A guild that never wrote an About sends no frame at all.
	withoutText := withText
	withoutText.guild.Introduce = ""
	for _, frame := range guild.AppendSeedFrame(nil, withoutText, nil, enterworld.DefaultDivisionID, guildSeedCharacter(guildID)) {
		if frame.NativeOpcode == guild.OpGuildIntroduceUpdate {
			t.Fatal("an empty About seeded an introduce frame")
		}
	}
}
