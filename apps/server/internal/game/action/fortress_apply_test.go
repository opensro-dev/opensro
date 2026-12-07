package action

import (
	"bytes"
	"fmt"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const testOfficialGid uint32 = 919521

// The port-only Constantinople fortress (siegefortress.txt row id 4, behind
// SRO_FORT_CONSTANTINOPLE) and its own official's object id.
const (
	testConstantinopleID  uint32 = 4
	testEUOfficialGid     uint32 = testOfficialGid + 1
	testConstantinopleFee uint64 = 5000000
)

/*
================
fortressGuilds

A guild store that knows one guild.
================
*/
type fortressGuilds struct {
	enterworld.GuildStore
	guild   domain.GuildRecord
	members []domain.GuildMemberRecord
}

/*
================
fortressGuilds.Guild
================
*/
func (g fortressGuilds) Guild(_ string, id int64) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
	if id != g.guild.ID {
		return domain.GuildRecord{}, nil, false
	}
	return g.guild, g.members, true
}

/*
================
fortressGuilds.GuildRecord
================
*/
func (g fortressGuilds) GuildRecord(_ string, id int64) (domain.GuildRecord, bool) {
	if id != g.guild.ID {
		return domain.GuildRecord{}, false
	}
	return g.guild, true
}

/*
================
fortressGuilds.GuildMember
================
*/
func (g fortressGuilds) GuildMember(_ string, id int64, characterID int64) (domain.GuildMemberRecord, bool) {
	if id != g.guild.ID {
		return domain.GuildMemberRecord{}, false
	}
	for _, member := range g.members {
		if member.CharID == characterID {
			return member, true
		}
	}
	return domain.GuildMemberRecord{}, false
}

/*
================
officialFixture

The shipped portal and fortress catalogs, the Jangan official selected, a
level-3 guild of seven whose master is the character, enough gold, and
the request period open.
================
*/
func officialFixture(t *testing.T) (*Runtime, *enterworld.Character) {
	t.Helper()
	rt, c := fortressPortalFixture(t, testFieldFortGate)
	rt.NpcRoster = append(rt.NpcRoster, simulation.NpcDef{ObjectID: testOfficialGid, RefObjID: 1, Codename: "NPC_CH_FORTRESS_OFFICIAL"})
	rt.Selected.Set(testDivision, c.Name, testOfficialGid)
	guildID := int64(41)
	c.GuildID = &guildID
	members := []domain.GuildMemberRecord{{CharID: c.ID, Grade: 0}}
	for i := 1; i < 7; i++ {
		members = append(members, domain.GuildMemberRecord{CharID: c.ID + int64(i), Name: fmt.Sprint("member", i), Grade: 1})
	}
	rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: guildID, Level: 3}, members: members}
	gold := int64(6000000)
	c.Gold = &gold
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodRequest, true)
	return rt, c
}

/*
================
applyFrame
================
*/
func applyFrame(subtype, kind uint8) []byte {
	return wire.NewWriter(10).U32(testOfficialGid).U8(subtype).U32(1).U8(kind).Payload()
}

/*
================
TestGuildMasterAppliesForTheFortressWar

The reference server's application -> the 0xA result: the fee leaves the master's gold, the guild is
registered, the master hears [7][1][fortress][kind] and everyone hears
0x3887 0x0C. Withdrawing removes the registration.
================
*/
func TestGuildMasterAppliesForTheFortressWar(t *testing.T) {
	rt, c := officialFixture(t)
	pushed := map[string]byte{}
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) { pushed[name] = frames[0].Payload[0] }
	out := rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 0))
	if len(pushed) != 6 || pushed["member1"] != fortressWarApplied {
		t.Fatalf("guild members heard %v", pushed)
	}
	want := wire.NewWriter(7).U8(fortressApply).U8(1).U32(1).U8(0).Payload()
	if len(out.Frames) < 2 || !bytes.Equal(out.Frames[0].Payload, want) || out.Frames[1].Payload[0] != fortressWarApplied {
		t.Fatalf("apply answer %+v", out.Frames)
	}
	if *c.Gold != 1000000 {
		t.Fatalf("fee not charged: %d", *c.Gold)
	}
	if record, _ := rt.Fortresses.Get(testDivision, 1); record.Applicants[41] != fortress.RequestAttack || len(record.Applicants) != 1 {
		t.Fatalf("guild not registered: %+v", record.Applicants)
	}
	// The reference server tests the fee before the existing registration.
	gold := int64(6000000)
	c.Gold = &gold
	again := rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 0))
	if !bytes.Equal(again.Frames[0].Payload, []byte{fortressApply, 2, fortressErrApplied}) || *c.Gold != 6000000 {
		t.Fatalf("second application %+v", again.Frames)
	}
	out = rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressWithdraw, 0))
	if out.Frames[0].Payload[1] != 1 || out.Frames[1].Payload[0] != fortressWarWithdrawn {
		t.Fatalf("withdraw answer %+v", out.Frames)
	}
	if record, _ := rt.Fortresses.Get(testDivision, 1); len(record.Applicants) != 0 {
		t.Fatal("withdrawal kept the registration")
	}
}

/*
================
TestFortressApplicationRefusals

The reference server's application checks, each in its native order.
================
*/
func TestFortressApplicationRefusals(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup func(rt *Runtime, c *enterworld.Character)
		code  uint8
	}{
		{"outside the request period", func(rt *Runtime, _ *enterworld.Character) {
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodRequest, false)
		}, fortressErrPeriod},
		{"another NPC", func(rt *Runtime, c *enterworld.Character) {
			rt.Selected.Set(testDivision, c.Name, 1)
		}, fortressErrWrongOfficial},
		{"no guild", func(_ *Runtime, c *enterworld.Character) { c.GuildID = nil }, fortressErrNoGuild},
		{"not the master", func(rt *Runtime, _ *enterworld.Character) {
			guilds := rt.Guilds.(fortressGuilds)
			guilds.members[0].Grade = 2
		}, fortressErrNotMaster},
		{"as an ally without a union", nil, fortressErrAlliance},
		{"a level-2 guild", func(rt *Runtime, _ *enterworld.Character) {
			guilds := rt.Guilds.(fortressGuilds)
			guilds.guild.Level = 2
			rt.Guilds = guilds
		}, fortressErrGuildLevel},
		{"six members", func(rt *Runtime, _ *enterworld.Character) {
			guilds := rt.Guilds.(fortressGuilds)
			guilds.members = guilds.members[:6]
			rt.Guilds = guilds
		}, fortressErrGuildMembers},
		{"short of the fee", func(_ *Runtime, c *enterworld.Character) {
			gold := int64(4999999)
			c.Gold = &gold
		}, fortressErrGold},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, c := officialFixture(t)
			kind := uint8(0)
			if tc.setup == nil {
				kind = 1
			} else {
				tc.setup(rt, c)
			}
			out := rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, kind))
			if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, []byte{fortressApply, 2, tc.code}) {
				t.Fatalf("answer %+v, want code %#x", out.Frames, tc.code)
			}
		})
	}
}

/*
================
TestOfficialOpensTheApplicationWindow

[6][1], the war start as a SYSTEMTIME, then the guild's application.
================
*/
func TestOfficialOpensTheApplicationWindow(t *testing.T) {
	rt, c := officialFixture(t)
	loc := time.FixedZone("shard", 8*3600)
	rt.FortressWindows = func(int64) time.Time { return time.Date(2026, 10, 7, 20, 0, 0, 0, loc) }
	status := wire.NewWriter(2).U32(testOfficialGid).U8(fortressWarStatus).Payload()
	// SYSTEMTIME 2026-10-07 (Wednesday) 20:00:00.000.
	quads := []byte{0xea, 0x07, 10, 0, 3, 0, 7, 0, 20, 0, 0, 0, 0, 0, 0, 0}
	out := rt.HandleFortressInteraction(testDivision, c, status)
	if want := append(append([]byte{6, 1}, quads...), 0); len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, want) {
		t.Fatalf("status before applying %x", out.Frames[0].Payload)
	}
	rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 0))
	out = rt.HandleFortressInteraction(testDivision, c, status)
	want := append(append([]byte{6, 1}, quads...), 1, 1, 0, 0, 0, 0)
	if !bytes.Equal(out.Frames[0].Payload, want) {
		t.Fatalf("status after applying %x", out.Frames[0].Payload)
	}
}

/*
================
TestUnionAllyAppliesAsAnAlly

Reference server: a guild in the occupier's union must apply as an ally (kind 1),
which registers it; applying to attack is refused.
================
*/
func TestUnionAllyAppliesAsAnAlly(t *testing.T) {
	rt, c := officialFixture(t)
	rt.PushCharacterFrames = func(string, string, []wire.Frame) {}
	occupier := int64(90)
	rt.Fortresses.Occupy(testDivision, 1, occupier)
	rt.Unions = union.New()
	if _, err := rt.Unions.Join(testDivision, occupier, *c.GuildID); err != nil {
		t.Fatal(err)
	}
	out := rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 0))
	if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, []byte{fortressApply, 2, fortressErrAlliance}) {
		t.Fatalf("an ally applying to attack answered %+v", out.Frames)
	}
	rt.HandleFortressInteraction(testDivision, c, applyFrame(fortressApply, 1))
	if record, _ := rt.Fortresses.Get(testDivision, 1); record.Applicants[*c.GuildID] != fortress.RequestAlly {
		t.Fatalf("the ally is not registered: %+v", record.Applicants)
	}
}

/*
================
TestConstantinopleTakesApplicationsAtItsOwnOfficial

Port-only (#5340): with SRO_FORT_CONSTANTINOPLE on, the import stands
NPC_EU_FORTRESS_OFFICIAL in Constantinople town, and the application
for fortress 4 is made there. Jangan's official refuses it 0x3A.
================
*/
func TestConstantinopleTakesApplicationsAtItsOwnOfficial(t *testing.T) {
	rt, c := officialFixture(t)
	catalog, err := loadFortressCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	rt.Fortresses = fortress.New(append(catalog, fortress.Catalog{ID: testConstantinopleID,
		CodeName: "FORTRESS_CONSTANTINOPLE", RequestFee: testConstantinopleFee, OfficialNpc: "NPC_EU_FORTRESS_OFFICIAL"}))
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodRequest, true)
	rt.Unions = union.New()
	rt.PushCharacterFrames = func(string, string, []wire.Frame) {}
	apply := func(gid uint32) OpResult {
		frame := wire.NewWriter(10).U32(gid).U8(fortressApply).U32(testConstantinopleID).U8(0).Payload()
		return rt.HandleFortressInteraction(testDivision, c, frame)
	}
	refused(t, apply(testOfficialGid), fortressApply, fortressErrWrongOfficial)

	rt.NpcRoster = append(rt.NpcRoster, simulation.NpcDef{ObjectID: testEUOfficialGid, RefObjID: 2, Codename: "NPC_EU_FORTRESS_OFFICIAL"})
	rt.Selected.Set(testDivision, c.Name, testEUOfficialGid)
	if out := apply(testEUOfficialGid); len(out.Frames) == 0 || out.Frames[0].Payload[1] != 1 {
		t.Fatalf("the application at Constantinople's official answered %+v", out.Frames)
	}
	if record, _ := rt.Fortresses.Get(testDivision, testConstantinopleID); record.Applicants[*c.GuildID] != fortress.RequestAttack {
		t.Fatalf("the guild is not registered for Constantinople: %+v", record.Applicants)
	}
}
