/*
===========================================================================

fortress_apply_native_test.go - the reference server's war application rules

The checks where the port once differed from the reference server (#5329):
the fee asked of attackers only, the temporary holder counted as holding a
fortress, the check order, and a withdrawal that ignores the kind byte.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// A fortress after the shipped catalogue, for "another fortress" cases.
const secondFortressID uint32 = 99

/*
================
twoFortressFixture

officialFixture with a second fortress beside Jangan (fortress 1), the
request period open, and an empty union table.
================
*/
func twoFortressFixture(t *testing.T) (*Runtime, *enterworld.Character) {
	t.Helper()
	rt, c := officialFixture(t)
	catalog, err := loadFortressCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	rt.Fortresses = fortress.New(append(catalog, fortress.Catalog{ID: secondFortressID, CodeName: "FORTRESS_SECOND"}))
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodRequest, true)
	rt.Unions = union.New()
	rt.PushCharacterFrames = func(string, string, []wire.Frame) {}
	return rt, c
}

/*
================
refused
================
*/
func refused(t *testing.T, out OpResult, subtype, code uint8) {
	t.Helper()
	if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, []byte{subtype, 2, code}) {
		t.Fatalf("answer %+v, want [%d 2 %#x]", out.Frames, subtype, code)
	}
}

/*
================
TestDefendingAllyIsNotAskedForTheFee

Reference server: only an attack application tests the master's gold
against RequestFee; a defending ally short of it is admitted and pays
nothing, while an attacker short of it is refused 0x0F.
================
*/
func TestDefendingAllyIsNotAskedForTheFee(t *testing.T) {
	rt, c := twoFortressFixture(t)
	holder := int64(90)
	rt.Fortresses.Occupy(testDivision, 1, holder)
	if _, err := rt.Unions.Join(testDivision, holder, *c.GuildID); err != nil {
		t.Fatal(err)
	}
	gold := int64(1000)
	c.Gold = &gold
	out := rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 1))
	if len(out.Frames) == 0 || out.Frames[0].Payload[1] != 1 || *c.Gold != 1000 {
		t.Fatalf("defending ally answered %+v, gold %d", out.Frames, *c.Gold)
	}
	if record, _ := rt.Fortresses.Get(testDivision, 1); record.Applicants[*c.GuildID] != fortress.RequestAlly {
		t.Fatalf("ally not registered: %+v", record.Applicants)
	}

	rt, c = twoFortressFixture(t)
	c.Gold = &gold
	refused(t, rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 0)), fortressApply, fortressErrGold)
}

/*
================
TestTemporaryHolderCountsAsHolding

Reference server: the "holds a fortress" test (0x11) and the alliance test
(0x12) read the temporary holder while one exists, else the owner.
================
*/
func TestTemporaryHolderCountsAsHolding(t *testing.T) {
	rt, c := twoFortressFixture(t)
	if !rt.Fortresses.Capture(testDivision, secondFortressID, *c.GuildID, 0) {
		t.Fatal("capture refused")
	}
	refused(t, rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 0)), fortressApply, fortressErrOwns)

	// Jangan is owned by one guild and temporarily held by another: an ally
	// of the holder defends, an ally of the owner alone may not.
	owner, temp := int64(80), int64(81)
	for _, tc := range []struct {
		name   string
		allyOf int64
		kind   uint8
		code   uint8
	}{
		{"ally of the temporary holder defends", temp, 1, 0},
		{"ally of the temporary holder may not attack", temp, 0, fortressErrAlliance},
		{"ally of the owner alone may not defend", owner, 1, fortressErrAlliance},
		{"ally of the owner alone attacks", owner, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, c := twoFortressFixture(t)
			rt.Fortresses.Occupy(testDivision, 1, owner)
			rt.Fortresses.Capture(testDivision, 1, temp, 0)
			if _, err := rt.Unions.Join(testDivision, tc.allyOf, *c.GuildID); err != nil {
				t.Fatal(err)
			}
			out := rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, tc.kind))
			if tc.code != 0 {
				refused(t, out, fortressApply, tc.code)
				return
			}
			if len(out.Frames) == 0 || out.Frames[0].Payload[1] != 1 {
				t.Fatalf("answer %+v, want admitted", out.Frames)
			}
		})
	}
}

/*
================
TestApplicationChecksAllianceBeforeMaster

Reference server order: holder (0x11) and alliance (0x12) before the
master (0x07); a kind byte past 1 is the alliance refusal.
================
*/
func TestApplicationChecksAllianceBeforeMaster(t *testing.T) {
	rt, c := twoFortressFixture(t)
	guilds := rt.Guilds.(fortressGuilds)
	guilds.members[0].Grade = 2
	refused(t, rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 1)), fortressApply, fortressErrAlliance)
	rt, c = twoFortressFixture(t)
	refused(t, rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 2)), fortressApply, fortressErrAlliance)
}

/*
================
TestWithdrawalIgnoresTheKind

Reference server: a withdrawal never reads the kind byte, answers 3 for a
request at another fortress, and 0x3B for another NPC.
================
*/
func TestWithdrawalIgnoresTheKind(t *testing.T) {
	rt, c := twoFortressFixture(t)
	rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 0))
	out := rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressWithdraw, 1))
	want := wire.NewWriter(7).U8(fortressWithdraw).U8(1).U32(1).U8(0).Payload()
	if len(out.Frames) == 0 || !bytes.Equal(out.Frames[0].Payload, want) {
		t.Fatalf("withdraw with the other kind answered %+v", out.Frames)
	}
	if record, _ := rt.Fortresses.Get(testDivision, 1); len(record.Applicants) != 0 {
		t.Fatal("withdrawal kept the registration")
	}

	rt, c = twoFortressFixture(t)
	if !rt.Fortresses.SetApplication(testDivision, secondFortressID, *c.GuildID, fortress.RequestAttack, true) {
		t.Fatal("application refused")
	}
	refused(t, rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressWithdraw, 0)), fortressWithdraw, fortressErrInvalid)

	rt.Selected.Set(testDivision, c.Name, 1)
	refused(t, rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressWithdraw, 0)), fortressWithdraw, fortressErrWithdrawNpc)
}
