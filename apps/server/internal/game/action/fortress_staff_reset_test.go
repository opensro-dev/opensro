/*
===========================================================================

fortress_staff_reset_test.go - a war's end under a new owner takes the
former holder's staff positions and the fortress's production orders

The fixture is the production test's: the holder's guild, a running
smith order and the real authority store, so the checks read what was
persisted, not only the runtime's memory.

===========================================================================
*/
package action

import (
	"bytes"
	"fmt"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	staffResetCaptorGuild = int64(900) // a guild that is not the holder
)

/*
================
staffResetFixture

The holder's guild with a member in each position (the master
commander, a deputy, an engineer, a guard and an elite) and a running
smith order at the fortress. Returns the holder guild.
================
*/
func staffResetFixture(t *testing.T) (*doorRuntime, int64) {
	t.Helper()
	d, guildID := fortressForgeFixture(t)
	rt, c := d.rt, d.character
	gold := int64(400000)
	d.authority.MutateCharacter(c, "staff-reset-fixture", func() { c.Gold = &gold })
	setForgeGuild(t, d, 6000, 0)
	reply := forgeReply(t, rt.HandleFortressInteraction(testDivision, c, forgeRequest(siege.ActionSmithProduce, fortressTaxTestID, forgeTestSmithItem, 10)))
	if reply[1] != 1 {
		t.Fatalf("the smith order was refused: %x", reply)
	}
	roles := map[int64]uint8{c.ID: guild.FortressRoleCommander}
	for i, role := range []uint8{guild.FortressRoleDeputy, guild.FortressRoleEngineer, guild.FortressRoleGuard, guild.FortressRoleElite} {
		member := testCharacter()
		member.Name = fmt.Sprintf("Staff%d", i)
		if err := d.authority.CreateCharacter(testDivision, member.Name, member); err != nil {
			t.Fatal(err)
		}
		if _, refusal := rt.Guilds.AddGuildMemberAs(testDivision, guildID, c.ID, 0, domain.GuildMemberRecord{
			CharID: member.ID, JID: uint32(member.ID), Name: member.Name, Grade: guild.JoinerGrade, Level: 1, RefObjID: 1907,
		}); refusal.Refused() {
			t.Fatalf("fixture guild join: %v", refusal)
		}
		roles[member.ID] = role
	}
	_, refusal := rt.Guilds.UpdateGuildAs(testDivision, c.ID, "staff-reset-fixture", domain.GuildAuthorization{},
		func(g domain.GuildRecord, m []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
			for i := range m {
				m[i].FortressRole = roles[m[i].CharID]
			}
			return g, m, true
		})
	if refusal.Refused() {
		t.Fatal(refusal)
	}
	return d, guildID
}

/*
================
staffResetRoles

The stored fortress role of every member of a guild, by name.
================
*/
func staffResetRoles(t *testing.T, d *doorRuntime, guildID int64) map[string]uint8 {
	t.Helper()
	_, members, ok := d.authority.Guilds().Guild(testDivision, guildID)
	if !ok {
		t.Fatalf("no guild %d", guildID)
	}
	roles := map[string]uint8{}
	for _, member := range members {
		roles[member.Name] = member.FortressRole
	}
	return roles
}

/*
================
staffResetMembers

The jids of the named members of a guild, in the order named.
================
*/
func staffResetMembers(t *testing.T, d *doorRuntime, guildID int64, names ...string) []uint32 {
	t.Helper()
	_, members, _ := d.authority.Guilds().Guild(testDivision, guildID)
	jids := []uint32{}
	for _, name := range names {
		for _, member := range members {
			if member.Name == name {
				jids = append(jids, member.JID)
			}
		}
	}
	return jids
}

/*
================
staffResetOrders

The fortress's production orders, in the runtime and in the store.
================
*/
func staffResetOrders(t *testing.T, d *doorRuntime) (int, int) {
	t.Helper()
	isSmith := func(ref uint32) bool { return ref == forgeTestSmithItem }
	_, _, present, _ := d.rt.Fortresses.ItemForge(testDivision, fortressTaxTestID, isSmith)
	live := 0
	if present {
		live = 1
	}
	stored, err := d.authority.Fortresses().(domain.FortressItemForgeStore).FortressItemForges(testDivision)
	if err != nil {
		t.Fatal(err)
	}
	return live, len(stored)
}

/*
================
TestFortressStaffResetOnOwnerChange

Native war-end settle: a new owner drops every order and resets the
former holder's positions from the engineer up; the commander and the
deputy keep theirs. A temporary capture, and a war the holder keeps
(recaptured or never taken), change neither.
================
*/
func TestFortressStaffResetOnOwnerChange(t *testing.T) {
	for _, tc := range []struct {
		name    string
		captors []int64 // temporary holders in order, before the war's end
		settle  bool    // run the war-end settle
		changed bool
	}{
		{name: "new owner", captors: []int64{staffResetCaptorGuild}, settle: true, changed: true},
		{name: "temporary capture", captors: []int64{staffResetCaptorGuild}},
		{name: "defended", settle: true},
		{name: "recaptured", captors: []int64{staffResetCaptorGuild, 0}, settle: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, guildID := staffResetFixture(t)
			rt := d.rt
			heard := map[string][]byte{}
			rt.PushGuildFrames = func(_, name string, _ int64, frames []wire.Frame) {
				for _, frame := range frames {
					if frame.Opcode == guild.OpGuildUpdatePush {
						heard[name] = frame.Payload
					}
				}
			}
			now := rt.Now().UnixMilli()
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
			for _, captor := range tc.captors {
				if captor == 0 {
					captor = guildID
				}
				if !rt.Fortresses.Capture(testDivision, fortressTaxTestID, captor, now) {
					t.Fatalf("capture by %d refused", captor)
				}
			}
			if tc.settle {
				rt.settleFortressWar(testDivision, instance.Definition{}, fortressTaxTestID, now)
			}
			want := map[string]uint8{d.character.Name: guild.FortressRoleCommander, "Staff0": guild.FortressRoleDeputy,
				"Staff1": guild.FortressRoleEngineer, "Staff2": guild.FortressRoleGuard, "Staff3": guild.FortressRoleElite}
			wantOrders := 1
			wantHeard := 0
			if tc.changed {
				want["Staff1"], want["Staff2"], want["Staff3"] = 0, 0, 0
				wantOrders, wantHeard = 0, len(want)
			}
			// The whole guild hears one batch: {0x16}{3}{0x40} then each reset member's {jid}{0}.
			batch := wire.NewWriter(18).U8(0x16).U8(3).U8(0x40)
			for _, member := range staffResetMembers(t, d, guildID, "Staff1", "Staff2", "Staff3") {
				batch.U32(member).U8(0)
			}
			if len(heard) != wantHeard {
				t.Fatalf("%d members heard a role frame, want %d", len(heard), wantHeard)
			}
			for name, payload := range heard {
				if !bytes.Equal(payload, batch.Payload()) {
					t.Fatalf("%s heard %x, want %x", name, payload, batch.Payload())
				}
			}
			if got := staffResetRoles(t, d, guildID); fmt.Sprint(got) != fmt.Sprint(want) {
				t.Fatalf("roles %v, want %v", got, want)
			}
			if live, stored := staffResetOrders(t, d); live != wantOrders || stored != wantOrders {
				t.Fatalf("orders live=%d stored=%d, want %d", live, stored, wantOrders)
			}
		})
	}
}

/*
================
TestFortressStaffResetTellsTheViewers

#5439: the war-end reset sends 0x37D4 with role 0 around each reset
member who is online (the frame routes through the member's object, so
everyone in view hears it, the member included); an offline member's
reset sends nothing.
================
*/
func TestFortressStaffResetTellsTheViewers(t *testing.T) {
	d, guildID := staffResetFixture(t)
	rt := d.rt
	// Staff1 (the engineer) is online; Staff2 and Staff3 are not.
	rt.characterAdmissions.Store(simulation.WorldKey(testDivision, "Staff1"), populationAdmission{division: testDivision, name: "Staff1"})
	_, members, _ := d.authority.Guilds().Guild(testDivision, guildID)
	online := domain.GuildMemberRecord{}
	for _, member := range members {
		if member.Name == "Staff1" {
			online = member
		}
	}
	now := rt.Now().UnixMilli()
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	if !rt.Fortresses.Capture(testDivision, fortressTaxTestID, staffResetCaptorGuild, now) {
		t.Fatal("capture refused")
	}
	var heard []simulation.DivisionFrames
	for _, batch := range rt.settleFortressWar(testDivision, instance.Definition{}, fortressTaxTestID, now) {
		for _, frame := range batch.Frames {
			if frame.Opcode == guild.OpPeerFortressRole {
				heard = append(heard, batch)
			}
		}
	}
	if len(heard) != 1 {
		t.Fatalf("%d 0x37D4 sends, want 1 (the online member only): %+v", len(heard), heard)
	}
	want := wire.NewWriter(16).U32(uint32(guildID)).Str("Staff1").U8(0).Payload()
	if heard[0].SourceGID != simulation.PlayerObjectID(online.CharID) || !bytes.Equal(heard[0].Frames[0].Payload, want) {
		t.Fatalf("0x37D4 around gid %d = %x, want around %d: %x", heard[0].SourceGID, heard[0].Frames[0].Payload,
			simulation.PlayerObjectID(online.CharID), want)
	}
}
