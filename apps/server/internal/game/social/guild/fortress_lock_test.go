package guild_test

// Fortress-war membership locks (#5330): a guild tied to a fortress -
// holding one (owner or temporary holder) or applied for its war -
// cannot be dissolved at ANY time (the leader hears the worded disband
// refusals: the war word 0x74 tested before the holder word 0x70), and
// while the war runs no member can be kicked (the kicker hears 0x73)
// or leave (#5701: the leaver hears the band's shared word 0x72, ahead
// of the holder and vote arms). Handler pins over the real authority
// store with the real fortress authority as the war-status provider;
// the invite arm rides the wire suite (fortress_invite_lock_test.go),
// the storage arm the action suite.

import (
	"bytes"
	"fmt"
	"testing"

	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/world/fortress"
)

// fortressLockWars is one fortress the cases stake guilds on.
func fortressLockWars() *fortress.Authority {
	return fortress.New([]fortress.Catalog{{ID: 1}})
}

func stakeFortressOwner(wars *fortress.Authority, guildID int64) {
	wars.Occupy(mutatorDivision, 1, guildID)
}

func stakeFortressApplicant(wars *fortress.Authority, guildID int64) {
	wars.Occupy(mutatorDivision, 1, 999)
	wars.SetApplication(mutatorDivision, 1, guildID, fortress.RequestAttack, true)
}

func stakeFortressTempHolderOnRequest(wars *fortress.Authority, guildID int64) {
	stakeFortressApplicant(wars, guildID)
	wars.Capture(mutatorDivision, 1, guildID, 0)
}

func stakeFortressDisplacedOwner(wars *fortress.Authority, guildID int64) {
	wars.Occupy(mutatorDivision, 1, guildID)
	wars.Capture(mutatorDivision, 1, 999, 0)
}

func stakeFortressTempHolder(wars *fortress.Authority, guildID int64) {
	wars.Occupy(mutatorDivision, 1, 999)
	wars.Capture(mutatorDivision, 1, guildID, 0)
}

// assertFortressBreakLock runs ONE disband case against a fresh
// two-member guild: want is the refusal's low byte (0 = dissolves).
func assertFortressBreakLock(t *testing.T, label string, stake func(*fortress.Authority, int64), war bool, want uint8) {
	t.Helper()
	deps, _, alfa, _, guildID := newTwoMemberGuildFixture(t)
	wars := fortressLockWars()
	if stake != nil {
		stake(wars, guildID)
	}
	wars.SetPeriod(mutatorDivision, fortress.PeriodWar, war)
	outcome := guild.HandleBreak(deps, mutatorDivision, alfa, mutatorBreakPayload(0), "", wars)
	_, _, stored := deps.Guilds.Guild(mutatorDivision, guildID)
	if want == 0 {
		if outcome.Refusal != "" || stored {
			t.Fatalf("%s (war %v): unstaked break = %+v, stored %v", label, war, outcome, stored)
		}
		return
	}
	if !bytes.Equal(outcome.AckPayload, []byte{2, want}) || !stored {
		t.Fatalf("%s (war %v): break answered % X stored %v, want [02 %02X] with the guild kept",
			label, war, outcome.AckPayload, stored, want)
	}
}

// The disband locks are NOT war-gated: every staked shape is refused
// with the war running and without it, the war word (owner, applicant,
// temporary holder riding its request) before the holder word (a
// temporary holder without a request).
func TestFortressTiedGuildCannotDisband(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name  string
		stake func(*fortress.Authority, int64)
		want  uint8
	}{
		{"unstaked disbands", nil, 0},
		{"owner hears the war word", stakeFortressOwner, 0x74},
		{"applicant hears the war word", stakeFortressApplicant, 0x74},
		{"temporary holder on its request hears the war word", stakeFortressTempHolderOnRequest, 0x74},
		{"temporary holder without a request hears the holder word", stakeFortressTempHolder, 0x70},
	}
	for i, tc := range cases {
		for _, war := range []bool{false, true} {
			assertFortressBreakLock(t, fmt.Sprintf("case %d %s", i, tc.name), tc.stake, war, tc.want)
		}
	}
}

// assertFortressKickLock kicks Berk out of a fresh two-member guild
// under one stake: refused hears [02 73] and keeps the member,
// admitted runs the standing kick.
func assertFortressKickLock(t *testing.T, label string, stake func(*fortress.Authority, int64), war bool, refused bool) {
	t.Helper()
	deps, _, alfa, berk, guildID := newTwoMemberGuildFixture(t)
	wars := fortressLockWars()
	stake(wars, guildID)
	wars.SetPeriod(mutatorDivision, fortress.PeriodWar, war)
	outcome := guild.HandleKick(deps, mutatorDivision, alfa, mutatorKickPayload("Berk"), "", wars)
	if refused {
		if !bytes.Equal(outcome.ErrorPayload, []byte{2, 0x73}) || berk.GuildID == nil {
			t.Fatalf("%s: war kick = %+v (berk guild %v), want [02 73] with the member kept", label, outcome, berk.GuildID)
		}
		return
	}
	if outcome.Refusal != "" || berk.GuildID != nil {
		t.Fatalf("%s: peacetime kick = %+v (berk guild %v)", label, outcome, berk.GuildID)
	}
}

// The kick lock IS war-gated: owner and applicant guilds keep every
// member while the war runs and kick as before once it ends.
func TestFortressWarKickRefused(t *testing.T) {
	t.Parallel()
	assertFortressKickLock(t, "owner at war", stakeFortressOwner, true, true)
	assertFortressKickLock(t, "applicant at war", stakeFortressApplicant, true, true)
	assertFortressKickLock(t, "owner at peace", stakeFortressOwner, false, false)
	assertFortressKickLock(t, "unstaked at war time", func(wars *fortress.Authority, guildID int64) {}, true, false)
}

// assertFortressLeaveLock has Berk walk out of a fresh two-member
// guild under one stake: refused hears [02 72] and keeps the member,
// admitted runs the standing leave.
func assertFortressLeaveLock(t *testing.T, label string, stake func(*fortress.Authority, int64), war bool, refused bool) {
	t.Helper()
	deps, _, _, berk, guildID := newTwoMemberGuildFixture(t)
	wars := fortressLockWars()
	stake(wars, guildID)
	wars.SetPeriod(mutatorDivision, fortress.PeriodWar, war)
	outcome := guild.HandleLeave(deps, mutatorDivision, berk, mutatorLeavePayload(0), "", wars)
	if refused {
		if !bytes.Equal(outcome.AckPayload, []byte{2, guild.GuildErrFortressLeaveWar}) || berk.GuildID == nil {
			t.Fatalf("%s: war leave = %+v (berk guild %v), want [02 72] with the member kept", label, outcome, berk.GuildID)
		}
		_, members, _ := deps.Guilds.Guild(mutatorDivision, guildID)
		if len(members) != 2 {
			t.Fatalf("%s: members after refused leave = %+v, want both kept", label, members)
		}
		return
	}
	if outcome.Refusal != "" || berk.GuildID != nil {
		t.Fatalf("%s: peacetime leave = %+v (berk guild %v)", label, outcome, berk.GuildID)
	}
}

// The leave lock is the kick lock's twin: tested ahead of the holder
// and vote arms, and only while the war runs.
func TestFortressWarLeaveRefused(t *testing.T) {
	t.Parallel()
	assertFortressLeaveLock(t, "owner at war", stakeFortressOwner, true, true)
	assertFortressLeaveLock(t, "applicant at war", stakeFortressApplicant, true, true)
	assertFortressLeaveLock(t, "owner at peace", stakeFortressOwner, false, false)
	assertFortressLeaveLock(t, "unstaked at war time", func(wars *fortress.Authority, guildID int64) {}, true, false)
}
