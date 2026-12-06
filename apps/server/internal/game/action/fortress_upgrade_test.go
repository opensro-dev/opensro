/*
===========================================================================

fortress_upgrade_test.go - the fortress manager raises a structure
(0x71E1 action 0x0B)

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/staff"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	testPositionRef0 = 22522 // a level-0 defensive position
	testPositionRef1 = 22523 // its level-1 build
	testPositionRef2 = 22524 // level 2
	testPositionZone = 130
	testPositionGold = 5000
	testPositionGP   = 500
	testLevel1Gold   = 10000
	testLevel1GP     = 1000
	testLevel1Build  = 10080 // a week, in minutes
)

/*
================
upgradeGuilds

A guild store holding one guild whose points the upgrade spends.
================
*/
type upgradeGuilds struct {
	fortressGuilds
	gp *uint32
	// spends records the GP history entries the upgrade flow files
	// (#3917), shared by pointer like gp.
	spends *[]domain.GuildGPHistoryEntry
}

/*
================
upgradeGuilds.Guild
================
*/
func (g upgradeGuilds) Guild(division string, id int64) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
	record, members, ok := g.fortressGuilds.Guild(division, id)
	record.GP = *g.gp
	return record, members, ok
}

/*
================
upgradeGuilds.GuildRecord

The record door must apply the same live-GP override Guild does
(#3126): guildPointsOf reads a guild's spendable points through it,
and the promoted fortressGuilds door would answer the seeded GP the
fixture has since spent.
================
*/
func (g upgradeGuilds) GuildRecord(division string, id int64) (domain.GuildRecord, bool) {
	record, ok := g.fortressGuilds.GuildRecord(division, id)
	if !ok {
		return domain.GuildRecord{}, false
	}
	record.GP = *g.gp
	return record, true
}

/*
================
upgradeGuilds.UpdateGuildAs
================
*/
func (g upgradeGuilds) UpdateGuildAs(_ string, _ int64, _ string, _ domain.GuildAuthorization,
	update func(domain.GuildRecord, []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord, bool),
) (domain.GuildSnapshot, domain.GuildRefusal) {
	record := g.guild
	record.GP = *g.gp
	next, members, ok := update(record, g.members)
	if !ok {
		return domain.GuildSnapshot{}, domain.GuildRefusalUpdateRejected
	}
	*g.gp = next.GP
	return domain.GuildSnapshot{Guild: next, Members: members}, domain.GuildRefusalNone
}

/*
================
upgradeGuilds.GuildGPHistory

The spends RecordGuildGPSpend filed, newest first (#3917).
================
*/
func (g upgradeGuilds) GuildGPHistory(string, int64) []domain.GuildGPHistoryEntry {
	if g.spends == nil {
		return nil
	}
	return *g.spends
}

/*
================
upgradeGuilds.RecordGuildGPSpend
================
*/
func (g upgradeGuilds) RecordGuildGPSpend(_ string, _ int64, entry domain.GuildGPHistoryEntry) bool {
	if g.spends == nil {
		return false
	}
	*g.spends = domain.GuildGPHistoryPrepend(*g.spends, entry)
	return true
}

/*
================
upgradeFixture

The construction fixture plus a level-0 defensive position (no hit
points, as its characterdata row) standing on
zone 130 whose table row raises it to level 1, and level 1 to level 2, a
guild with points and a member with gold.
================
*/
func upgradeFixture(t *testing.T) (*Runtime, *enterworld.Character, *structureRowStore, uint32, *uint32, *fakeClock) {
	t.Helper()
	return upgradeFixtureNeeding(t, 0)
}

/*
================
upgradeFixtureNeeding

upgradeFixture whose level-1 target asks reqLevel of the member.
================
*/
func upgradeFixtureNeeding(t *testing.T, reqLevel uint8) (*Runtime, *enterworld.Character, *structureRowStore, uint32, *uint32, *fakeClock) {
	t.Helper()
	positions := map[uint32]monster.MonsterRef{
		testPositionRef0: {RefObjID: testPositionRef0, Codename: "STRUCTURE_SMALL_DEFENSIVE_POSITION_00", MaxHP: 0, ScaleDenom: 100,
			Structure: true, TypeID4: 4, UpgradeGold: testPositionGold, UpgradeGuildPoints: testPositionGP},
		testPositionRef1: {RefObjID: testPositionRef1, Codename: "STRUCTURE_SMALL_DEFENSIVE_POSITION_01", MaxHP: 800, ScaleDenom: 100,
			Structure: true, TypeID4: 4, Level: 1, ReqLevel: reqLevel, UpgradeGold: testLevel1Gold, UpgradeGuildPoints: testLevel1GP, BuildMinutes: testLevel1Build},
		testPositionRef2: {RefObjID: testPositionRef2, Codename: "STRUCTURE_SMALL_DEFENSIVE_POSITION_02", MaxHP: 1600, ScaleDenom: 100,
			Structure: true, TypeID4: 4, Level: 2},
	}
	rt, c, store, jangan, clock := constructionFixtureWith(t, positions, []monster.NestRow{
		{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: testPositionRef0, RegionID: 0x62aa, X: 260, Y: 20, Z: 100},
			PolicyPinned: true, MaxCount: 1, EventStructID: testPositionZone},
	})
	rt.structureUpgrades = structureUpgradeTable{
		"STRUCTURE_SMALL_DEFENSIVE_POSITION_00": {"STRUCTURE_SMALL_DEFENSIVE_POSITION_01"},
		"STRUCTURE_SMALL_DEFENSIVE_POSITION_01": {"STRUCTURE_SMALL_DEFENSIVE_POSITION_02"},
	}
	gp := uint32(100000)
	spends := []domain.GuildGPHistoryEntry{}
	rt.Guilds = upgradeGuilds{fortressGuilds: rt.Guilds.(fortressGuilds), gp: &gp, spends: &spends}
	gold := int64(1000000)
	c.Gold = &gold
	return rt, c, store, jangan, &gp, clock
}

/*
================
upgradeRequest

One 0x71E1 action 0x0B at the selected aide, as 703130 sends it.
================
*/
func upgradeRequest(rt *Runtime, c *enterworld.Character, fortressID, zone uint32, index uint8) OpResult {
	npc, _ := rt.Selected.Get(testDivision, c.Name)
	return rt.HandleFortressInteraction(testDivision, c,
		wire.NewWriter(14).U32(npc).U8(siege.ActionUpgrade).U32(fortressID).U32(zone).U8(index).Payload())
}

/*
================
upgradeAnswer
================
*/
func upgradeAnswer(t *testing.T, out OpResult) []byte {
	t.Helper()
	for _, f := range out.Frames {
		if f.Opcode == opFortressInteractionResult {
			return f.Payload
		}
	}
	t.Fatalf("no 0xB1E1 in %+v", out.Frames)
	return nil
}

/*
================
TestFortressUpgradeReferences

The client default (-1) prefers the second target even though a server
request with index 0 chooses the first. Missing rows and unresolved named
targets remain distinct on the public reference boundary.
================
*/
func TestFortressUpgradeReferences(t *testing.T) {
	rt, _, _, _, _, _ := upgradeFixture(t)
	refs := rt.FortressUpgradeReferences()
	if refs[testPositionRef0] != testPositionRef1 || refs[testPositionRef1] != testPositionRef2 {
		t.Fatalf("first target fallback = %v", refs)
	}
	if _, present := refs[testPositionRef2]; present {
		t.Fatal("a structure with no upgrade row acquired a target")
	}
	const code = "STRUCTURE_SMALL_DEFENSIVE_POSITION_00"
	rt.structureUpgrades[code] = [structureUpgradeTargets]string{
		"STRUCTURE_SMALL_DEFENSIVE_POSITION_01", "STRUCTURE_SMALL_DEFENSIVE_POSITION_02",
	}
	if got := rt.FortressUpgradeReferences()[testPositionRef0]; got != testPositionRef2 {
		t.Fatalf("default target = %d, want second target %d", got, testPositionRef2)
	}
	rt.structureUpgrades[code] = [structureUpgradeTargets]string{"STRUCTURE_SMALL_DEFENSIVE_POSITION_01", "UNRESOLVED_TARGET"}
	if got, present := rt.FortressUpgradeReferences()[testPositionRef0]; !present || got != 0 {
		t.Fatalf("unresolved target = %d, present %t; want explicit zero", got, present)
	}
	rt.structureUpgrades[code] = [structureUpgradeTargets]string{}
	if _, present := rt.FortressUpgradeReferences()[testPositionRef0]; present {
		t.Fatal("an empty target list must resolve to the original structure")
	}
}

/*
================
TestStructureUpgradeGMOrdersReplyBeforeRoster

The GM command shares the same reply and roster burst as a battle-aide request.
================
*/
func TestStructureUpgradeGMOrdersReplyBeforeRoster(t *testing.T) {
	rt, c, _, jangan, _, _ := upgradeFixture(t)
	c.GMPrivilege, c.GMCapabilities = true, uint32(staff.All)
	var frames []wire.Frame
	rt.PushCharacterFrames = func(_, name string, sent []wire.Frame) {
		if name == c.Name {
			frames = append(frames, sent...)
		}
	}
	if !rt.SiegeStructureGM(testDivision, c.Name, siege.ActionUpgrade, jangan, testPositionZone, 0) {
		t.Fatal("GM upgrade refused")
	}
	replied, rosters := false, 0
	for _, frame := range frames {
		if frame.Opcode == opFortressInteractionResult {
			replied = true
		}
		if frame.Opcode == opFortressWarState {
			if !replied {
				t.Fatal("GM saw the replacement before the upgrade result")
			}
			rosters++
		}
	}
	if !replied || rosters != 1 {
		t.Fatalf("reply %t, rosters %d; want reply then one roster", replied, rosters)
	}
}

/*
================
TestStructureUpgradeBuildsADefensivePosition

The map window's construction: type 0 on a level-0 defensive position.
The member pays the level-0 structure's gold, the guild its points, the
zone now holds level 1, the row is made now, and the reply names fortress,
zone and type.
================
*/
func TestStructureUpgradeBuildsADefensivePosition(t *testing.T) {
	rt, c, store, jangan, gp, clock := upgradeFixture(t)
	out := upgradeRequest(rt, c, jangan, testPositionZone, 0)
	want := wire.NewWriter(11).U8(siege.ActionUpgrade).U8(1).U32(jangan).U32(testPositionZone).U8(0).Payload()
	if got := upgradeAnswer(t, out); !bytes.Equal(got, want) {
		t.Fatalf("answer % x, want % x", got, want)
	}
	if *c.Gold != 1000000-testPositionGold || *gp != 100000-testPositionGP {
		t.Fatalf("gold %d guild points %d, want %d and %d", *c.Gold, *gp, 1000000-testPositionGold, 100000-testPositionGP)
	}
	built := structureByRef(t, rt, testPositionRef1)
	if built.Nest.EventStructID != testPositionZone || built.CurrentHP != 800 {
		t.Fatalf("zone holds %+v, want level 1 at full hit points", built)
	}
	row := store.rows[testPositionZone]
	if row.RefObjID != testPositionRef1 || row.MadeAtMs != clock.NowMs() {
		t.Fatalf("stored row %+v, want level 1 made at %d", row, clock.NowMs())
	}
}

/*
================
TestStructureUpgradeRecordsTheStructureSpend

A paid upgrade files one structures entry in the guild's GP history
(#3917); an upgrade whose gold side fails refunds the points and files
nothing.
================
*/
func TestStructureUpgradeRecordsTheStructureSpend(t *testing.T) {
	rt, c, _, jangan, _, _ := upgradeFixture(t)
	out := upgradeRequest(rt, c, jangan, testPositionZone, 0)
	if got := upgradeAnswer(t, out); got[1] != 1 {
		t.Fatalf("answer % x, want a built upgrade", got)
	}
	spends := rt.Guilds.(upgradeGuilds).GuildGPHistory(testDivision, 0)
	if len(spends) != 1 {
		t.Fatalf("history holds %d entries, want 1", len(spends))
	}
	entry := spends[0]
	if entry.Category != domain.GuildGPHistoryStructures || entry.Amount != testPositionGP ||
		entry.CharacterID != c.ID || entry.Name != c.Name {
		t.Fatalf("structure entry = %+v", entry)
	}

	poor, poorActor, _, poorFortress, _, _ := upgradeFixture(t)
	broke := int64(1)
	poorActor.Gold = &broke
	out = upgradeRequest(poor, poorActor, poorFortress, testPositionZone, 0)
	if got := upgradeAnswer(t, out); got[1] == 1 {
		t.Fatalf("answer % x, want a refused upgrade", got)
	}
	if spends := poor.Guilds.(upgradeGuilds).GuildGPHistory(testDivision, 0); len(spends) != 0 {
		t.Fatalf("a refunded upgrade recorded %d entries", len(spends))
	}
}

/*
================
TestStructureUpgradeNeedsNoHolderGuild

The upgrade asks only for the position - commander or battle
commander - in the member's own guild, not for the fortress's holder:
while another guild holds Jangan (a war capture stands), guild 77's
commander still raises the position, pays his own guild's points, and
the stored row names the holder as its owner.
================
*/
func TestStructureUpgradeNeedsNoHolderGuild(t *testing.T) {
	rt, c, store, jangan, gp, clock := upgradeFixture(t)
	if !rt.Fortresses.Capture(testDivision, jangan, 99, clock.NowMs()) {
		t.Fatal("the capture did not stand")
	}
	out := upgradeRequest(rt, c, jangan, testPositionZone, 0)
	want := wire.NewWriter(11).U8(siege.ActionUpgrade).U8(1).U32(jangan).U32(testPositionZone).U8(0).Payload()
	if got := upgradeAnswer(t, out); !bytes.Equal(got, want) {
		t.Fatalf("answer % x, want % x", got, want)
	}
	if *c.Gold != 1000000-testPositionGold || *gp != 100000-testPositionGP {
		t.Fatalf("gold %d guild points %d, want %d and %d", *c.Gold, *gp, 1000000-testPositionGold, 100000-testPositionGP)
	}
	if row := store.rows[testPositionZone]; row.OwnerGuildID != 99 {
		t.Fatalf("stored row names owner %d, want the holder 99", row.OwnerGuildID)
	}
}

/*
================
TestStructureUpgradeWaitsOutTheBuildMinutes

Level 1 stands a week before it may be raised again: the list reports the
minutes left, an upgrade inside them refuses 0x2837, and a week later it
goes through.
================
*/
func TestStructureUpgradeWaitsOutTheBuildMinutes(t *testing.T) {
	rt, c, _, jangan, _, clock := upgradeFixture(t)
	if got := upgradeAnswer(t, upgradeRequest(rt, c, jangan, testPositionZone, 0)); got[1] != 1 {
		t.Fatalf("build answer % x", got)
	}
	built := structureByRef(t, rt, testPositionRef1)
	if left := rt.structureMinutesLeft(testDivision, jangan, built); left != testLevel1Build {
		t.Fatalf("minutes left %d, want %d", left, testLevel1Build)
	}
	if got := upgradeAnswer(t, upgradeRequest(rt, c, jangan, testPositionZone, 0)); !bytes.Equal(got, []byte{siege.ActionUpgrade, 2, fortressErrUpgradeTooSoon}) {
		t.Fatalf("early upgrade % x, want the 0x2837 refusal", got)
	}
	clock.Advance(testLevel1Build * time.Minute)
	if left := rt.structureMinutesLeft(testDivision, jangan, built); left != 0 {
		t.Fatalf("minutes left a week later %d, want 0", left)
	}
	if got := upgradeAnswer(t, upgradeRequest(rt, c, jangan, testPositionZone, 0)); got[1] != 1 {
		t.Fatalf("upgrade a week later % x, want success", got)
	}
	structureByRef(t, rt, testPositionRef2)
}

/*
================
TestStructureUpgradeRefusalsAfterTheTarget

After the target, in order: a member who is not commander or battle
commander (0x2833), short of gold (0x2835), a guild short of points
(0x2836). Nothing is paid on a refusal.
================
*/
func TestStructureUpgradeRefusalsAfterTheTarget(t *testing.T) {
	rt, c, _, jangan, gp, _ := upgradeFixture(t)
	refused := func(code uint8) []byte { return []byte{siege.ActionUpgrade, 2, code} }
	guilds := rt.Guilds.(upgradeGuilds)
	guilds.members = []domain.GuildMemberRecord{{CharID: c.ID}}
	rt.Guilds = guilds
	if got := upgradeAnswer(t, upgradeRequest(rt, c, jangan, testPositionZone, 0)); !bytes.Equal(got, refused(fortressErrUpgradeRole)) {
		t.Fatalf("plain member % x, want the role refusal", got)
	}
	guilds.members = []domain.GuildMemberRecord{{CharID: c.ID, FortressRole: fortressRoleBattleCommander}}
	rt.Guilds = guilds
	poor := int64(testPositionGold - 1)
	c.Gold = &poor
	if got := upgradeAnswer(t, upgradeRequest(rt, c, jangan, testPositionZone, 0)); !bytes.Equal(got, refused(fortressErrUpgradeGold)) {
		t.Fatalf("short of gold % x, want the gold refusal", got)
	}
	rich := int64(1000000)
	c.Gold = &rich
	*gp = testPositionGP - 1
	if got := upgradeAnswer(t, upgradeRequest(rt, c, jangan, testPositionZone, 0)); !bytes.Equal(got, refused(fortressErrUpgradeGuildPoints)) {
		t.Fatalf("guild short of points % x, want the guild-point refusal", got)
	}
	if *c.Gold != 1000000 || *gp != testPositionGP-1 {
		t.Fatalf("a refusal paid: gold %d points %d", *c.Gold, *gp)
	}
	structureByRef(t, rt, testPositionRef0)
}

/*
================
TestStructureUpgradeNeedsTheTargetsRequiredLevel

The level refusal (0x2834) compares the member's level with the target's
ReqLevel1, not its tier: one level short of 40, 60 or 90 is refused and
nothing is paid, the level itself is admitted.
================
*/
func TestStructureUpgradeNeedsTheTargetsRequiredLevel(t *testing.T) {
	for _, required := range []int64{40, 60, 90} {
		for _, level := range []int64{required - 1, required} {
			rt, c, _, jangan, gp, _ := upgradeFixtureNeeding(t, uint8(required))
			c.Level = &level
			got := upgradeAnswer(t, upgradeRequest(rt, c, jangan, testPositionZone, 0))
			if level < required {
				if want := []byte{siege.ActionUpgrade, 2, fortressErrUpgradeLevel}; !bytes.Equal(got, want) {
					t.Fatalf("level %d for a level-%d target: % x, want the level refusal", level, required, got)
				}
				if *c.Gold != 1000000 || *gp != 100000 {
					t.Fatalf("the level refusal paid: gold %d points %d", *c.Gold, *gp)
				}
				continue
			}
			if got[1] != 1 {
				t.Fatalf("level %d for a level-%d target: % x, want admitted", level, required, got)
			}
			structureByRef(t, rt, testPositionRef1)
		}
	}
}

/*
================
TestStructureMadeTimeSurvivesTheTickSave

The periodic save rewrites a structure's row from the live structure; it
keeps the made time the upgrade stamped.
================
*/
func TestStructureMadeTimeSurvivesTheTickSave(t *testing.T) {
	rt, c, store, jangan, _, clock := upgradeFixture(t)
	upgradeRequest(rt, c, jangan, testPositionZone, 0)
	made := store.rows[testPositionZone].MadeAtMs
	built := structureByRef(t, rt, testPositionRef1)
	rt.Monsters.RestoreStructure(testDivision, built.Gid, 100, 0)
	clock.Advance(time.Minute)
	rt.saveFortressStructures(testDivision)
	if row := store.rows[testPositionZone]; row.HP != 100 || row.MadeAtMs != made {
		t.Fatalf("saved row %+v, want hp 100 and made at %d", row, made)
	}
}

/*
================
TestStructureUpgradesLoadFromTheClientTable

The shipped siegestructupgradedata.txt: a level-0 defensive position
builds into level 1, a guard tower turns into four element towers, and
"xxx" is no target.
================
*/
func TestStructureUpgradesLoadFromTheClientTable(t *testing.T) {
	table, err := loadStructureUpgrades(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	if got := table["STRUCTURE_SMALL_DEFENSIVE_POSITION_00"]; got != [4]string{"STRUCTURE_SMALL_DEFENSIVE_POSITION_01"} {
		t.Fatalf("defensive position targets %q", got)
	}
	want := [4]string{"STRUCTURE_LIGHTNING_TOWER_02", "STRUCTURE_BLAZE_TOWER_02", "STRUCTURE_FREEZING_TOWER_02", "STRUCTURE_DARK_TOWER_02"}
	if got := table["STRUCTURE_GUARD_TOWER_01"]; got != want {
		t.Fatalf("guard tower targets %q, want %q", got, want)
	}
	if _, listed := table["STRUCTURE_BARRICADE_01"]; listed {
		t.Fatal("a barricade has an upgrade row")
	}
}
