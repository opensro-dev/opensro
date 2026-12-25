/*
===========================================================================

fortress_reward_test.go - the war-end reward payments (#4978)

Port-only (SRO_FORTRESS_WAR_REWARD): at a fortress's war end the holder
guild is paid from the configured rows - an item to its online master
(type 1), level-scaled experience to the holder's members present in
the fortress world, or the alliance's when it stands in one (type 5).
Unwired, nothing is paid.

===========================================================================
*/
package action

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// rewardHolderGuild is the guild holding the fixture fortress.
const rewardHolderGuild = int64(77)

/*
================
rewardFixture

A fortress held by guild 77: its master stands in the field, one member
and one outsider stand inside the fortress world. Experience grants are
recorded, not run through progression (its own suite owns that).
================
*/
func rewardFixture(t *testing.T) (*Runtime, *enterworld.Character, *enterworld.Character, uint32, *fakeClock, map[string]int64) {
	t.Helper()
	rt, c, clock := fortressFixtureWithClock(t, testFieldFortGate)
	rt.deps.(*enterworld.Deps).Levels = enterworld.NewTextdataLevels(gamedatatest.TextdataDir(t))
	var jangan uint32
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			jangan = record.ID
		}
	}
	if jangan == 0 {
		t.Fatal("the fixture serves no Jangan fortress")
	}
	rt.Fortresses.Occupy(testDivision, jangan, rewardHolderGuild)
	guild := rewardHolderGuild
	c.GuildID = &guild
	member := seatAtTheStone(t, rt, c, 9101, "Member", guild)
	seatAtTheStone(t, rt, c, 9102, "Outsider", 88)
	rt.Guilds = fortressGuilds{
		guild: domain.GuildRecord{ID: guild, Name: "Holders"},
		members: []domain.GuildMemberRecord{
			{CharID: c.ID, Name: c.Name, Grade: domain.GuildLeaderGrade},
			{CharID: member.ID, Name: member.Name, Grade: 1},
		},
	}
	grants := map[string]int64{}
	rt.GrantFixedExperience = func(ch *enterworld.Character, exp int64) ([]wire.Frame, bool) {
		grants[ch.Name] += exp
		current := int64(0)
		if ch.Experience != nil {
			current = *ch.Experience
		}
		total := current + exp
		ch.Experience = &total
		return nil, true
	}
	return rt, c, member, jangan, clock, grants
}

/*
================
rewardBasis

The experience one configured multiple of the level basis pays a
character of the fixture's levels.
================
*/
func rewardBasis(t *testing.T, rt *Runtime, c *enterworld.Character, multiple int64) int64 {
	t.Helper()
	basis, ok := rt.deps.LevelData().MonsterExpBasis(rewardLevel(c))
	if !ok {
		t.Fatal("the character's level has no experience basis")
	}
	return basis * multiple
}

/*
================
TestWarEndPaysTheHolderFromTheConfiguredRows

One war end pays each configured row once: the master receives the
item wherever he stands, the member inside the fortress world receives
the level-scaled experience, the outsider and the absent master
receive no experience, and an unknown type pays nothing.
================
*/
func TestWarEndPaysTheHolderFromTheConfiguredRows(t *testing.T) {
	rt, master, member, jangan, clock, grants := rewardFixture(t)
	potion, ok := rt.deps.ItemReferences().ItemRefByCodename("ITEM_ETC_HP_POTION_01")
	if !ok || potion == nil {
		t.Fatal("the potion reference is missing")
	}
	rt.FortressRewardRows = map[uint32][]FortressRewardRow{jangan: {
		{Type: FortressRewardTypeItem, Value: potion.RefObjID, Count: 3},
		{Type: FortressRewardTypeExperience, Value: 2},
		{Type: 9, Value: 1},
	}}
	rt.FortressWarChanged(testDivision, clock.NowMs(), false)
	found := false
	for _, row := range master.MissionInventory {
		if row.Codename == potion.Codename && row.StackCount == 3 {
			found = true
		}
	}
	if !found {
		t.Fatalf("the master received no configured item: %+v", master.MissionInventory)
	}
	if got, want := grants[member.Name], rewardBasis(t, rt, member, 2); got != want {
		t.Fatalf("the resident member gained %d experience, want %d", got, want)
	}
	if got := grants["Outsider"]; got != 0 {
		t.Fatalf("an outsider gained %d experience", got)
	}
	if got := grants[master.Name]; got != 0 {
		t.Fatalf("the absent master gained %d experience", got)
	}
}

/*
================
TestWarEndPaysTheAllianceWhenTheHolderStandsInOne

While the holder stands in an alliance the experience row pays the
alliance's members present in the fortress world, an allied outsider
included (the same outsider an unallied holder leaves unpaid).
================
*/
func TestWarEndPaysTheAllianceWhenTheHolderStandsInOne(t *testing.T) {
	rt, _, member, jangan, clock, grants := rewardFixture(t)
	rt.Unions = union.New()
	if _, err := rt.Unions.Join(testDivision, rewardHolderGuild, 88); err != nil {
		t.Fatal(err)
	}
	rt.FortressRewardRows = map[uint32][]FortressRewardRow{jangan: {
		{Type: FortressRewardTypeExperience, Value: 2},
	}}
	rt.FortressWarChanged(testDivision, clock.NowMs(), false)
	if got, want := grants[member.Name], rewardBasis(t, rt, member, 2); got != want {
		t.Fatalf("the holder's member gained %d experience, want %d", got, want)
	}
	if got, want := grants["Outsider"], rewardBasis(t, rt, member, 2); got != want {
		t.Fatalf("the allied outsider gained %d experience, want %d", got, want)
	}
}

/*
================
TestWarEndSkipsAnOfflineMaster

The item row names a master who is not online: the row is skipped and
the war end still completes.
================
*/
func TestWarEndSkipsAnOfflineMaster(t *testing.T) {
	rt, master, _, jangan, clock, _ := rewardFixture(t)
	rt.Guilds = fortressGuilds{
		guild:   domain.GuildRecord{ID: rewardHolderGuild, Name: "Holders"},
		members: []domain.GuildMemberRecord{{CharID: 9999, Name: "Ghost", Grade: domain.GuildLeaderGrade}},
	}
	potion, ok := rt.deps.ItemReferences().ItemRefByCodename("ITEM_ETC_HP_POTION_01")
	if !ok || potion == nil {
		t.Fatal("the potion reference is missing")
	}
	rt.FortressRewardRows = map[uint32][]FortressRewardRow{jangan: {
		{Type: FortressRewardTypeItem, Value: potion.RefObjID, Count: 3},
	}}
	rt.FortressWarChanged(testDivision, clock.NowMs(), false)
	for _, row := range master.MissionInventory {
		if row.Codename == potion.Codename {
			t.Fatalf("an offline master's item reached another character: %+v", master.MissionInventory)
		}
	}
}

/*
================
TestWarEndPaysNothingWhileTheRewardRowsAreUnwired

The flag off is the nil table: the same war end grants neither the
item nor the experience.
================
*/
func TestWarEndPaysNothingWhileTheRewardRowsAreUnwired(t *testing.T) {
	rt, master, member, _, clock, grants := rewardFixture(t)
	rt.FortressWarChanged(testDivision, clock.NowMs(), false)
	potion, _ := rt.deps.ItemReferences().ItemRefByCodename("ITEM_ETC_HP_POTION_01")
	for _, row := range master.MissionInventory {
		if potion != nil && row.Codename == potion.Codename {
			t.Fatalf("an unwired war end granted items: %+v", master.MissionInventory)
		}
	}
	if got := grants[member.Name]; got != 0 {
		t.Fatalf("an unwired war end granted %d experience", got)
	}
}

/*
================
TestFortressWarRewardSwitchSpellings

Only the on spellings pay; unset and everything else is the off
baseline the shard ships.
================
*/
func TestFortressWarRewardSwitchSpellings(t *testing.T) {
	for value, want := range map[string]bool{
		"": false, "off": false, "yes": false,
		"on": true, "ON": true, "1": true, "true": true,
	} {
		t.Setenv(EnvFortressWarReward, value)
		if got := FortressWarRewardEnabled(); got != want {
			t.Fatalf("switch %q read %v, want %v", value, got, want)
		}
	}
}

/*
================
TestFortressRewardRowsLoadFromTheDataDir

The operator's table beside the other siege data: Service rows only,
an empty file is an empty table, a malformed row fails the load.
================
*/
func TestFortressRewardRowsLoadFromTheDataDir(t *testing.T) {
	rt, _, _, jangan, _, _ := rewardFixture(t)
	dir := t.TempDir()
	rows := fmt.Sprintf("1\t%d\t1\t692\t3\n0\t%d\t5\t9\t1\n1\t%d\t5\t2\t1\n", jangan, jangan, jangan)
	if err := os.WriteFile(filepath.Join(dir, "siegefortressrewards.txt"), []byte(rows), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := rt.ConfigureFortressRewards(dir); err != nil {
		t.Fatal(err)
	}
	got := rt.FortressRewardRows[jangan]
	want := []FortressRewardRow{
		{Type: FortressRewardTypeItem, Value: 692, Count: 3},
		{Type: FortressRewardTypeExperience, Value: 2, Count: 1},
	}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("loaded rows %+v, want %+v", got, want)
	}
	emptyDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(emptyDir, "siegefortressrewards.txt"), []byte("// none\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := rt.ConfigureFortressRewards(emptyDir); err != nil {
		t.Fatalf("an empty reward table failed the load: %v", err)
	}
	if len(rt.FortressRewardRows) != 0 {
		t.Fatalf("an empty reward table loaded %+v", rt.FortressRewardRows)
	}
	bad := t.TempDir()
	if err := os.WriteFile(filepath.Join(bad, "siegefortressrewards.txt"), []byte("1\t1\t5\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := (&Runtime{}).ConfigureFortressRewards(bad); err == nil {
		t.Fatal("a truncated reward row loaded without error")
	}
}

/*
================
TestAbsentRewardTablePaysTheShardDefault

Without the operator's file every fortress gets the wave 1 default: one
experience row of value 1, and no item row (an item sent to the master
would arrive without the character-bound mark). A runtime without a
fortress authority installs nothing.
================
*/
func TestAbsentRewardTablePaysTheShardDefault(t *testing.T) {
	rt, _, _, jangan, _, _ := rewardFixture(t)
	if err := rt.ConfigureFortressRewards(t.TempDir()); err != nil {
		t.Fatalf("an absent reward table failed the load: %v", err)
	}
	want := FortressRewardRow{Type: FortressRewardTypeExperience, Value: 1, Count: 1}
	if got := rt.FortressRewardRows[jangan]; len(got) != 1 || got[0] != want {
		t.Fatalf("Jangan's default rows %+v, want [%+v]", got, want)
	}
	if len(rt.FortressRewardRows) != len(rt.fortressWorlds()) {
		t.Fatalf("default rows for %d fortresses, want every one of %d", len(rt.FortressRewardRows), len(rt.fortressWorlds()))
	}
	bare := &Runtime{}
	if err := bare.ConfigureFortressRewards(t.TempDir()); err != nil || len(bare.FortressRewardRows) != 0 {
		t.Fatalf("a runtime without fortresses loaded %+v, err %v", bare.FortressRewardRows, err)
	}
}

/*
================
TestWarEndItemWaitsForTheMastersBag

A master whose bag is full keeps the item row on the record.
================
*/
func TestWarEndItemWaitsForTheMastersBag(t *testing.T) {
	rt, master, _, jangan, clock, _ := rewardFixture(t)
	potion, ok := rt.deps.ItemReferences().ItemRefByCodename("ITEM_ETC_HP_POTION_01")
	if !ok || potion == nil {
		t.Fatal("the potion reference is missing")
	}
	filler, ok := rt.deps.ItemReferences().ItemRefByCodename("ITEM_CH_SWORD_01_A_RARE")
	if !ok || filler == nil {
		t.Fatal("the filler reference is missing")
	}
	master.MissionInventory = nil
	for slot := int64(inventory.EquipmentSlotEnd); slot < int64(inventory.BagEnd(master)); slot++ {
		master.MissionInventory = append(master.MissionInventory, domain.InventoryRow{Slot: slot, RefObjID: filler.RefObjID,
			Codename: filler.Codename, StackCount: 1})
	}
	rt.FortressRewardRows = map[uint32][]FortressRewardRow{jangan: {{Type: FortressRewardTypeItem, Value: potion.RefObjID, Count: 3}}}
	rt.FortressWarChanged(testDivision, clock.NowMs(), false)
	if master.HeldRewards == nil || len(*master.HeldRewards) != 1 || (*master.HeldRewards)[0].Items[0].Count != 3 {
		t.Fatalf("the item does not wait: %+v", master.HeldRewards)
	}
}
