package guild_test

// Handler pins for guild BREAK (0x766E -> 0xB66E + 0x3B29 subOp 1) and
// the grants: name grant (0x72BC -> 0xB2BC + 0x3B29 subOp 6 &0x20) and
// fortress-position grant (0x765F -> 0xB65F + subOp 6 &0x40), over the
// REAL authority store (the mutators_test.go fixtures). Every success
// frame is byte-compared against a HAND-ROLLED encoding/binary oracle -
// never the production encoders - and every refusal arm proves the wire
// stays silent (nil payloads: no break/grant trigger->code pair is
// pinned for Legend, so result=2 is never composed).

import (
	"bytes"
	"fmt"
	"strings"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/world/fortress"
)

func mutatorBreakPayload(selectedTargetGid uint32) []byte {
	p := &mutatorPayload{}
	p.u32(selectedTargetGid)
	return p.buf.Bytes()
}

func mutatorNameGrantPayload(targetJID uint32, name string) []byte {
	p := &mutatorPayload{}
	p.u32(targetJID)
	p.str(name)
	return p.buf.Bytes()
}

func mutatorPositionGrantPayload(targetJID uint32, position uint8) []byte {
	p := &mutatorPayload{}
	p.u32(targetJID)
	p.buf.WriteByte(position)
	return p.buf.Bytes()
}

// raiseGuildLevel lifts the fixture guild past the pinned name-grant
// gate (the created guild starts at the DECISION level 1, below the
// client's level-4 arm @0x005e20f6).
func raiseGuildLevel(deps *enterworld.Deps, actorID int64, level uint8) {
	updateGuildForTest(deps.Guilds, mutatorDivision, actorID, "guild-level-test", func(record enterworld.GuildRecord, members []enterworld.GuildMemberRecord) (enterworld.GuildRecord, []enterworld.GuildMemberRecord) {
		record.Level = level
		return record, members
	})
}

// TestHandleBreakDissolves pins the leader's success path: the 0xB66E
// ack is exactly {01}, the subOp-1 push is exactly {01} (the client's
// break arm reads zero wire fields), MemberNames carries the WHOLE
// pre-dissolve roster including the leader, and the store afterwards
// holds no guild, no membership resolution and cleared FKs on BOTH
// member characters.
func TestHandleBreakDissolves(t *testing.T) {
	t.Parallel()
	deps, _, alfa, berk, guildID := newTwoMemberGuildFixture(t)

	outcome := guild.HandleBreak(deps, mutatorDivision, alfa, mutatorBreakPayload(0x00C40001), "", nil)
	if outcome.Refusal != "" {
		t.Fatalf("leader break refused: %s", outcome.Refusal)
	}
	if !bytes.Equal(outcome.AckPayload, []byte{0x01}) {
		t.Errorf("0xB66E ack = % X, want [01]", outcome.AckPayload)
	}
	if !bytes.Equal(outcome.PushPayload, []byte{0x01}) {
		t.Errorf("subOp-1 push = % X, want [01]", outcome.PushPayload)
	}
	if len(outcome.MemberNames) != 2 || outcome.MemberNames[0] != "Alfa" || outcome.MemberNames[1] != "Berk" {
		t.Errorf("MemberNames = %v, want the pre-dissolve roster [Alfa Berk]", outcome.MemberNames)
	}
	if outcome.SelectedTargetGid != 0x00C40001 {
		t.Errorf("SelectedTargetGid = %#x, want the decoded 0x%08X", outcome.SelectedTargetGid, 0x00C40001)
	}
	if _, _, ok := deps.Guilds.Guild(mutatorDivision, guildID); ok {
		t.Error("guild still stored after the dissolution door")
	}
	if _, ok := deps.Guilds.GuildOfCharacter(mutatorDivision, alfa.ID); ok {
		t.Error("leader still resolves to a guild membership")
	}
	if alfa.GuildID != nil || berk.GuildID != nil {
		t.Errorf("FKs after dissolve = %v/%v, want both nil", alfa.GuildID, berk.GuildID)
	}
}

// TestHandleBreakRefusals proves every break refusal is wire-silent
// (BreakOutcome carries no error slot at all): non-leader, guildless,
// nil character, delete-pending and malformed bodies.
func TestHandleBreakRefusals(t *testing.T) {
	t.Parallel()
	deps, authority, alfa, berk, guildID := newTwoMemberGuildFixture(t)

	cases := []struct {
		name    string
		actor   *enterworld.Character
		payload []byte
		want    string
	}{
		{"non-leader", berk, mutatorBreakPayload(0), "cannot dissolve"},
		{"nil character", nil, mutatorBreakPayload(0), "characterNotFound"},
		{"malformed short", alfa, []byte{0x01}, ""},
		{"malformed trailing", alfa, append(mutatorBreakPayload(0), 0x00), ""},
	}
	for _, tc := range cases {
		outcome := guild.HandleBreak(deps, mutatorDivision, tc.actor, tc.payload, "", nil)
		if outcome.Refusal == "" {
			t.Errorf("%s: not refused", tc.name)
			continue
		}
		if tc.want != "" && !strings.Contains(outcome.Refusal, tc.want) {
			t.Errorf("%s: refusal %q missing %q", tc.name, outcome.Refusal, tc.want)
		}
		if outcome.AckPayload != nil || outcome.PushPayload != nil {
			t.Errorf("%s: refusal carries frames (ack % X push % X)", tc.name, outcome.AckPayload, outcome.PushPayload)
		}
	}
	if _, _, ok := deps.Guilds.Guild(mutatorDivision, guildID); !ok {
		t.Fatal("guild vanished on a refused break")
	}

	// The guildless arm needs a character with no FK.
	loner := mutatorCharacter("Cale", 3)
	if err := authority.CreateCharacter(mutatorDivision, "test-account", loner); err != nil {
		t.Fatalf("CreateCharacter(%s): %v", loner.Name, err)
	}
	if outcome := guild.HandleBreak(deps, mutatorDivision, loner, mutatorBreakPayload(0), "", nil); !strings.Contains(outcome.Refusal, "not in a guild") {
		t.Errorf("guildless refusal = %q, want not-in-a-guild", outcome.Refusal)
	}
}

// nameGrantAckOracle hand-rolls the 0xB2BC success body: {u8 1} then
// the jid twice (the client discards the first dword) and the sized
// title.
func nameGrantAckOracle(jid uint32, name string) []byte {
	p := &mutatorPayload{}
	p.buf.WriteByte(0x01)
	p.u32(jid)
	p.u32(jid)
	p.str(name)
	return p.buf.Bytes()
}

// TestHandleNameGrantPersistsAndAnswers pins the leader's success path
// on a level-4 guild: the 0xB2BC ack matches the hand-rolled oracle, the
// other members are re-seeded with the guild block (never the subOp-6
// &0x20 delta, which the v1.150 client applies to the member NAME), the
// fan-out names EXCLUDE the acting granter, and the store's member row
// carries the granted title under its unchanged name.
func TestHandleNameGrantPersistsAndAnswers(t *testing.T) {
	t.Parallel()
	deps, _, alfa, _, guildID := newTwoMemberGuildFixture(t)
	raiseGuildLevel(deps, alfa.ID, 4)

	outcome := guild.HandleNameGrant(deps, mutatorDivision, alfa, mutatorNameGrantPayload(mutatorBerkJID, "Warden"))
	if outcome.Refusal != "" {
		t.Fatalf("name grant refused: %s", outcome.Refusal)
	}
	if want := nameGrantAckOracle(mutatorBerkJID, "Warden"); !bytes.Equal(outcome.AckPayload, want) {
		t.Errorf("0xB2BC = % X, want % X", outcome.AckPayload, want)
	}
	if outcome.PushPayload != nil || !outcome.Reseed {
		t.Errorf("push = % X, reseed = %v; want no member delta and a 0x32C4 re-seed", outcome.PushPayload, outcome.Reseed)
	}
	seeded, ok := memberRowByJID(outcome.Members, mutatorBerkJID)
	if !ok || seeded.GrantName != "Warden" || seeded.Name != "Berk" {
		t.Errorf("re-seeded row = %+v (found=%v), want Berk granted Warden", seeded, ok)
	}
	if len(outcome.MemberNames) != 1 || outcome.MemberNames[0] != "Berk" {
		t.Errorf("MemberNames = %v, want [Berk] (the actor is excluded)", outcome.MemberNames)
	}
	_, members, _ := deps.Guilds.Guild(mutatorDivision, guildID)
	berkRow, ok := memberRowByJID(members, mutatorBerkJID)
	if !ok || berkRow.GrantName != "Warden" {
		t.Errorf("stored grant name = %q (found=%v), want Warden", berkRow.GrantName, ok)
	}
}

// TestHandleNameGrantRefusals proves every name-grant refusal is
// wire-silent: non-leader actor, guild below the level-4 gate, unknown
// target jid, empty and over-cap titles, malformed bodies.
func TestHandleNameGrantRefusals(t *testing.T) {
	t.Parallel()
	deps, _, alfa, berk, guildID := newTwoMemberGuildFixture(t)

	// Below the level gate first (the created guild is level 1).
	if outcome := guild.HandleNameGrant(deps, mutatorDivision, alfa, mutatorNameGrantPayload(mutatorBerkJID, "Warden")); !strings.Contains(outcome.Refusal, "name-grant gate") {
		t.Errorf("level-gate refusal = %q", outcome.Refusal)
	}
	raiseGuildLevel(deps, alfa.ID, 4)

	cases := []struct {
		name    string
		actor   *enterworld.Character
		payload []byte
		want    string
	}{
		{"non-leader", berk, mutatorNameGrantPayload(mutatorBerkJID, "Warden"), "cannot grant"},
		{"unknown jid", alfa, mutatorNameGrantPayload(999999, "Warden"), "no member with jid"},
		{"empty title", alfa, mutatorNameGrantPayload(mutatorBerkJID, ""), "empty grant name"},
		{"over-cap title", alfa, mutatorNameGrantPayload(mutatorBerkJID, "ThirteenChars"), "exceeds"},
		{"malformed", alfa, []byte{0x01}, ""},
	}
	for _, tc := range cases {
		outcome := guild.HandleNameGrant(deps, mutatorDivision, tc.actor, tc.payload)
		if outcome.Refusal == "" {
			t.Errorf("%s: not refused", tc.name)
			continue
		}
		if tc.want != "" && !strings.Contains(outcome.Refusal, tc.want) {
			t.Errorf("%s: refusal %q missing %q", tc.name, outcome.Refusal, tc.want)
		}
		if outcome.AckPayload != nil || outcome.PushPayload != nil || outcome.ErrorPayload != nil {
			t.Errorf("%s: refusal carries frames", tc.name)
		}
	}
	_, members, _ := deps.Guilds.Guild(mutatorDivision, guildID)
	if row, _ := memberRowByJID(members, mutatorBerkJID); row.GrantName != "" {
		t.Errorf("refused grants mutated the stored title to %q", row.GrantName)
	}
}

// positionGrantAckOracle hand-rolls the 0xB65F success body.
func positionGrantAckOracle(jid uint32, role uint8) []byte {
	p := &mutatorPayload{}
	p.buf.WriteByte(0x01)
	p.u32(jid)
	p.u32(jid)
	p.buf.WriteByte(role)
	return p.buf.Bytes()
}

// positionGrantPushOracle hand-rolls the subOp-6 &0x40 delta.
func positionGrantPushOracle(jid uint32, role uint8) []byte {
	p := &mutatorPayload{}
	p.buf.WriteByte(0x06)
	p.u32(jid)
	p.buf.WriteByte(0x40)
	p.buf.WriteByte(role)
	return p.buf.Bytes()
}

// TestHandlePositionGrantPersistsAndAnswers pins the leader's success
// path (NO level gate on this arm) plus the role-0 CLEAR, byte-compared
// against the oracles; the fan-out excludes the actor and the store row
// carries the role.
func TestHandlePositionGrantPersistsAndAnswers(t *testing.T) {
	t.Parallel()
	deps, _, alfa, _, guildID := newTwoMemberGuildFixture(t)
	wars := fortressLockWars()
	stakeFortressOwner(wars, guildID)

	outcome := guild.HandlePositionGrant(deps, mutatorDivision, alfa, mutatorPositionGrantPayload(mutatorBerkJID, 0x10), wars)
	if outcome.Refusal != "" {
		t.Fatalf("position grant refused: %s", outcome.Refusal)
	}
	if want := positionGrantAckOracle(mutatorBerkJID, 0x10); !bytes.Equal(outcome.AckPayload, want) {
		t.Errorf("0xB65F = % X, want % X", outcome.AckPayload, want)
	}
	if want := positionGrantPushOracle(mutatorBerkJID, 0x10); !bytes.Equal(outcome.PushPayload, want) {
		t.Errorf("subOp-6 &0x40 = % X, want % X", outcome.PushPayload, want)
	}
	if len(outcome.MemberNames) != 1 || outcome.MemberNames[0] != "Berk" {
		t.Errorf("MemberNames = %v, want [Berk]", outcome.MemberNames)
	}
	_, members, _ := deps.Guilds.Guild(mutatorDivision, guildID)
	if row, _ := memberRowByJID(members, mutatorBerkJID); row.FortressRole != 0x10 {
		t.Errorf("stored fortress role = %#x, want 0x10", row.FortressRole)
	}

	// Role 0 clears (the client's case-0 empty-title arm).
	clear := guild.HandlePositionGrant(deps, mutatorDivision, alfa, mutatorPositionGrantPayload(mutatorBerkJID, 0), wars)
	if clear.Refusal != "" {
		t.Fatalf("role-0 clear refused: %s", clear.Refusal)
	}
	_, members, _ = deps.Guilds.Guild(mutatorDivision, guildID)
	if row, _ := memberRowByJID(members, mutatorBerkJID); row.FortressRole != 0 {
		t.Errorf("stored fortress role after clear = %#x, want 0", row.FortressRole)
	}
}

// TestHandlePositionGrantRefusals proves the silent refusal arms:
// non-leader actor, a role byte outside the pinned domain, unknown
// target jid and malformed bodies.
func TestHandlePositionGrantRefusals(t *testing.T) {
	t.Parallel()
	deps, _, alfa, berk, guildID := newTwoMemberGuildFixture(t)

	cases := []struct {
		name    string
		actor   *enterworld.Character
		payload []byte
		want    string
	}{
		{"non-leader", berk, mutatorPositionGrantPayload(mutatorBerkJID, 2), "cannot grant"},
		{"role outside domain", alfa, mutatorPositionGrantPayload(mutatorBerkJID, 3), "outside the pinned domain"},
		{"unknown jid", alfa, mutatorPositionGrantPayload(999999, 2), "no member with jid"},
		{"malformed", alfa, []byte{0x01}, ""},
	}
	for _, tc := range cases {
		outcome := guild.HandlePositionGrant(deps, mutatorDivision, tc.actor, tc.payload, nil)
		if outcome.Refusal == "" {
			t.Errorf("%s: not refused", tc.name)
			continue
		}
		if tc.want != "" && !strings.Contains(outcome.Refusal, tc.want) {
			t.Errorf("%s: refusal %q missing %q", tc.name, outcome.Refusal, tc.want)
		}
		if outcome.AckPayload != nil || outcome.PushPayload != nil || outcome.ErrorPayload != nil {
			t.Errorf("%s: refusal carries frames", tc.name)
		}
	}
	_, members, _ := deps.Guilds.Guild(mutatorDivision, guildID)
	if row, _ := memberRowByJID(members, mutatorBerkJID); row.FortressRole != 0 {
		t.Errorf("refused grants mutated the stored role to %#x", row.FortressRole)
	}
	if row, _ := memberRowByJID(members, guild.GuildJID(alfa.ID)); row.FortressRole != guild.FortressRoleCommander {
		t.Errorf("the master's stored role = %#x, want the commander's", row.FortressRole)
	}
}

// memberRowByJID resolves a member row from a store copy by jid (test
// helper - the production resolve lives in register.go).
func memberRowByJID(members []enterworld.GuildMemberRecord, jid uint32) (enterworld.GuildMemberRecord, bool) {
	for _, member := range members {
		if member.JID == jid {
			return member, true
		}
	}
	return enterworld.GuildMemberRecord{}, false
}

// positionGrantMember is one extra guild member a grant case stakes a
// role on (created on its own account; it never logs in).
func positionGrantMember(t *testing.T, authority *store.Store, deps *enterworld.Deps, guildID int64, actorID int64, n int, role uint8) {
	t.Helper()
	extra := mutatorCharacter(fmt.Sprintf("Extra%d", n), 6)
	if err := authority.CreateCharacter(mutatorDivision, fmt.Sprintf("extra-account-%d", n), extra); err != nil {
		t.Fatalf("CreateCharacter(%s): %v", extra.Name, err)
	}
	member := enterworld.GuildMemberRecord{
		CharID: extra.ID, JID: uint32(9000 + n), Name: extra.Name, Grade: 3, Level: 6,
	}
	if !addGuildMemberForTest(deps.Guilds, mutatorDivision, guildID, actorID, member) {
		t.Fatalf("extra member %d join refused", n)
	}
	setMemberRoleForTest(deps, actorID, member.CharID, role)
}

// setMemberRoleForTest writes one member's stored fortress role.
func setMemberRoleForTest(deps *enterworld.Deps, actorID int64, charID int64, role uint8) {
	updateGuildForTest(deps.Guilds, mutatorDivision, actorID, "position-role-test", func(record enterworld.GuildRecord, members []enterworld.GuildMemberRecord) (enterworld.GuildRecord, []enterworld.GuildMemberRecord) {
		for i := range members {
			if members[i].CharID == charID {
				members[i].FortressRole = role
			}
		}
		return record, members
	})
}

// TestHandlePositionGrantNativeRefusals pins the reference server's
// position-grant refusals, one per rule in its order: each case answers
// the master with 0xB65F result 2 and its code, and leaves Berk's stored
// role as it was.
func TestHandlePositionGrantNativeRefusals(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name     string
		position uint8
		target   func(alfa *enterworld.Character) uint32
		berkRole uint8
		stake    func(*fortress.Authority, int64)
		war      bool
		extras   []uint8
		want     byte
	}{
		{name: "war lock, holder", position: 2, stake: stakeFortressOwner, war: true, want: 0x5D},
		{name: "war lock, applicant", position: 0, berkRole: 2, stake: stakeFortressApplicant, war: true, want: 0x5D},
		{name: "remove from the commander", position: 0, target: func(alfa *enterworld.Character) uint32 { return guild.GuildJID(alfa.ID) }, want: 0x58},
		{name: "remove from a member without one", position: 0, want: 0x5C},
		{name: "grant to a member who holds one", position: 0x20, berkRole: 2, want: 0x5A},
		{name: "grant the commander", position: 1, want: 0x58},
		{name: "battle manager without a fortress", position: 4, want: 0x5B},
		{name: "production manager without a fortress", position: 8, want: 0x5B},
		{name: "training manager without a fortress", position: 0x10, want: 0x5B},
		{name: "deputy limit 4", position: 2, extras: []uint8{2, 2, 2, 2}, want: 0x59},
		{name: "engineer limit 10", position: 0x20, extras: []uint8{0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20}, want: 0x59},
		{name: "battle manager limit 1", position: 4, stake: stakeFortressOwner, extras: []uint8{4}, want: 0x59},
		{name: "battle manager for a displaced owner in war", position: 4, stake: stakeFortressDisplacedOwner, war: true, want: 0x5B},
		{name: "production manager for a displaced owner in war", position: 8, stake: stakeFortressDisplacedOwner, war: true, want: 0x5B},
		{name: "training manager for a displaced owner in war", position: 0x10, stake: stakeFortressDisplacedOwner, war: true, want: 0x5B},
	}
	for _, tc := range cases {
		deps, authority, alfa, berk, guildID := newTwoMemberGuildFixture(t)
		wars := fortressLockWars()
		if tc.stake != nil {
			tc.stake(wars, guildID)
		}
		wars.SetPeriod(mutatorDivision, fortress.PeriodWar, tc.war)
		setMemberRoleForTest(deps, alfa.ID, berk.ID, tc.berkRole)
		for i, role := range tc.extras {
			positionGrantMember(t, authority, deps, guildID, alfa.ID, i, role)
		}
		target := uint32(mutatorBerkJID)
		if tc.target != nil {
			target = tc.target(alfa)
		}
		outcome := guild.HandlePositionGrant(deps, mutatorDivision, alfa, mutatorPositionGrantPayload(target, tc.position), wars)
		if !bytes.Equal(outcome.ErrorPayload, []byte{2, tc.want}) || outcome.AckPayload != nil || outcome.PushPayload != nil {
			t.Errorf("%s: answered error % X ack % X push % X, want [02 %02X] alone",
				tc.name, outcome.ErrorPayload, outcome.AckPayload, outcome.PushPayload, tc.want)
		}
		_, members, _ := deps.Guilds.Guild(mutatorDivision, guildID)
		if row, _ := memberRowByJID(members, mutatorBerkJID); row.FortressRole != tc.berkRole {
			t.Errorf("%s: Berk's stored role = %#x, want %#x", tc.name, row.FortressRole, tc.berkRole)
		}
	}
}

// TestHandlePositionGrantWithinNativeRules pins the grants the reference
// server lets through: deputy and engineer without a fortress, the
// fourth deputy, a fortress role for a holder out of war, and a removal
// while no war runs even though the guild is staked.
func TestHandlePositionGrantWithinNativeRules(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name     string
		position uint8
		berkRole uint8
		stake    func(*fortress.Authority, int64)
		war      bool
		extras   []uint8
	}{
		{name: "deputy without a fortress", position: 2},
		{name: "deputy in war without a holding or a request", position: 2, war: true},
		{name: "deputy for a displaced owner in war", position: 2, stake: stakeFortressDisplacedOwner, war: true},
		{name: "engineer for a displaced owner in war", position: 0x20, stake: stakeFortressDisplacedOwner, war: true},
		{name: "engineer without a fortress", position: 0x20},
		{name: "the fourth deputy", position: 2, extras: []uint8{2, 2, 2}},
		{name: "battle manager for a holder", position: 4, stake: stakeFortressOwner},
		{name: "training manager for a temporary holder", position: 0x10, stake: stakeFortressTempHolder},
		{name: "removal for a staked guild out of war", position: 0, berkRole: 2, stake: stakeFortressApplicant},
	}
	for _, tc := range cases {
		deps, authority, alfa, berk, guildID := newTwoMemberGuildFixture(t)
		wars := fortressLockWars()
		if tc.stake != nil {
			tc.stake(wars, guildID)
		}
		wars.SetPeriod(mutatorDivision, fortress.PeriodWar, tc.war)
		setMemberRoleForTest(deps, alfa.ID, berk.ID, tc.berkRole)
		for i, role := range tc.extras {
			positionGrantMember(t, authority, deps, guildID, alfa.ID, i, role)
		}
		outcome := guild.HandlePositionGrant(deps, mutatorDivision, alfa, mutatorPositionGrantPayload(mutatorBerkJID, tc.position), wars)
		if want := positionGrantAckOracle(mutatorBerkJID, tc.position); outcome.Refusal != "" || !bytes.Equal(outcome.AckPayload, want) {
			t.Errorf("%s: refusal %q ack % X, want % X", tc.name, outcome.Refusal, outcome.AckPayload, want)
		}
	}
}
