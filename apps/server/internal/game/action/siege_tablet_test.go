/*
===========================================================================

siege_tablet_test.go - the fortress tablets summon the MOB_FW_* monsters

Uses the construction fixture's Jangan world (guild 77 holds it) at war,
with a tablet in the bag, and drives it through the item-use command as
the client sends it (client 696EE8): slot, type word, fortress, region,
x, y, z (#4972).

===========================================================================
*/
package action

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	testTabletItem    = 19228 // ITEM_FORT_TABLET_HANGA_GOLD
	testTabletSlot    = 23
	testTabletMonster = 19375 // MOB_FW_HANGA_001, level 1
	testTabletLevel2  = 19376 // MOB_FW_HANGA_002, level 2
	testTabletGroup   = "MOB_FW_HANGA_001"
	// The tablets' Range, Param5 role mask and COOLTIME (Param4/Desc4
	// "COOLTIME:0x000000F0") in the shipped rows.
	testTabletRange      = 100
	testTabletRoleMask   = 1
	testTabletGroupID    = 0xf0
	testTabletCooltimeMs = 1200000
	// testTabletAt is the picked point's x on the sites' row.
	testTabletAt = 200
)

/*
================
siegeTabletFixture

The construction fixture at war, the user (level 1, a commander of the
holder 77) at x 180, a tablet in the bag, and Jangan listing the
monster in its siegefortressguard rows. The template also holds two
guard rows and a quest monster copied from them for the guard scroll
tests, and a flag for the flag tests.
================
*/
func siegeTabletFixture(t *testing.T) (*Runtime, *enterworld.Character, uint32) {
	t.Helper()
	refs := map[uint32]monster.MonsterRef{
		testTabletMonster: {RefObjID: testTabletMonster, Codename: "MOB_FW_HANGA_001", OriginalCodename: testTabletGroup, Level: 1, MaxHP: 5000, ScaleDenom: 100, TidWord: testGuardTidWord, TypeID4: 3},
		testTabletLevel2:  {RefObjID: testTabletLevel2, Codename: "MOB_FW_HANGA_002", OriginalCodename: testTabletGroup, Level: 2, MaxHP: 6000, ScaleDenom: 100, TidWord: testGuardTidWord, TypeID4: 3},
		// The guard scroll tests' rows (siege_guard_test.go).
		testGuardBase:   {RefObjID: testGuardBase, Codename: testGuardGroup, OriginalCodename: testGuardGroup, Level: 1, MaxHP: 830, ScaleDenom: 100, TidWord: testGuardTidWord, TypeID4: testGuardTypeID4},
		testGuardLevel2: {RefObjID: testGuardLevel2, Codename: "COS_GUARD_CH_BOW_01_002", OriginalCodename: testGuardGroup, Level: 2, MaxHP: 830, ScaleDenom: 100, TidWord: testGuardTidWord, TypeID4: testGuardTypeID4},
		// A quest monster that copies the guard (TestSiegeGuardScrollNeverRaisesAQuestMonster).
		testGuardCopy: {RefObjID: testGuardCopy, Codename: "MOB_QT_CH_SOLDIER_02_1", OriginalCodename: testGuardGroup, Level: 2, MaxHP: 830, ScaleDenom: 100, TidWord: testQuestTidWord, TypeID4: testGuardTypeID4},
		// The flag tests' row (siege_flag_test.go).
		testFlagStructure: testFlagMonsterRef(),
	}
	rt, c, _, jangan, _ := constructionFixtureWith(t, refs, nil)
	items := testItems()
	tablet := &enterworld.ItemRef{RefObjID: testTabletItem, Codename: "ITEM_FORT_TABLET_HANGA_GOLD", Country: 3, TypeIDs: siegeTabletTypeIDs,
		AssociatedCharacterCodename: testTabletGroup,
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "itemParam5_2ac": testTabletRoleMask, "actionRange23c": testTabletRange,
			"useCooldownGroup524": testTabletGroupID, "useCooldownDuration528": testTabletCooltimeMs})}
	items[tablet.Codename] = tablet
	rt.deps.(*enterworld.Deps).Items = items
	c.MissionInventory = []enterworld.InventoryRow{
		{Slot: testTabletSlot, RefObjID: tablet.RefObjID, Codename: tablet.Codename, TypeFlags: tablet.TypeFlags(), StackCount: 3},
	}
	level := int64(1)
	c.Level = &level
	rt.siegeSummons = siegeSummonTable{jangan: {testTabletMonster: true}}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	standBy(rt, c, 180)
	return rt, c, jangan
}

/*
================
useTablet

One tablet use as the client sends it: slot, type word, fortress,
region, x, y, z.
================
*/
func useTablet(rt *Runtime, c *enterworld.Character, fortressID uint32, x float32) OpResult {
	var typeWord uint16
	for _, row := range c.MissionInventory {
		if row.Slot == testTabletSlot {
			typeWord = row.TypeFlags
		}
	}
	return rt.HandleItemUse(testDivision, c, wire.NewWriter(21).U8(testTabletSlot).U16(typeWord).
		U32(fortressID).U16(0x62aa).F32(x).F32(20).F32(100).Payload())
}

/*
================
tabletMonsters

The MOB_FW_* monsters standing in the user's fortress world.
================
*/
func tabletMonsters(rt *Runtime, c *enterworld.Character) []monster.Instance {
	lease, _ := rt.EntryPopulationLease(testDivision, c.Name)
	var out []monster.Instance
	for _, actor := range rt.Monsters.PopulationInstances(testDivision, lease, []uint16{0x62aa}) {
		if actor.Ref.OriginalCodename == testTabletGroup {
			out = append(out, actor)
		}
	}
	return out
}

/*
================
TestSiegeTabletSummonsTheUsersLevelRow

A tablet used during the war raises the level group's row for the
user's level at the picked point, owned by the user's guild with the
siege-object tactics, spends one tablet and starts its reuse delay.
================
*/
func TestSiegeTabletSummonsTheUsersLevelRow(t *testing.T) {
	rt, c, jangan := siegeTabletFixture(t)
	out := useTablet(rt, c, jangan, testTabletAt)
	if itemUseRefused(out) || manualStack(c, testTabletSlot) != 2 {
		t.Fatalf("the tablet was refused: %+v", out.Frames)
	}
	summoned := tabletMonsters(rt, c)
	if len(summoned) != 1 {
		t.Fatalf("%d tablet monsters stand, want 1", len(summoned))
	}
	actor := summoned[0]
	if actor.Ref.RefObjID != testTabletMonster || actor.SiegeGuildID != 77 {
		t.Fatalf("summoned ref %d guild %d, want %d for guild 77", actor.Ref.RefObjID, actor.SiegeGuildID, testTabletMonster)
	}
	if actor.Spawn.X != testTabletAt || actor.Spawn.Z != 100 {
		t.Fatalf("stands at (%v, %v), want the picked point", actor.Spawn.X, actor.Spawn.Z)
	}
	if actor.Nest.NativeTacticsFlags&0x100 == 0 {
		t.Fatalf("tactics flags %#x lack the siege-object selector", actor.Nest.NativeTacticsFlags)
	}
	if out := useTablet(rt, c, jangan, testTabletAt); itemUseFailureCode(out) != wire.ErrCodeItemReuseDelay {
		t.Fatalf("a second use inside the reuse delay answered %+v", out.Frames)
	}

	// A level-2 user gets the level-2 row.
	delete(c.ItemGroupCooldowns, testTabletGroupID)
	*c.Level = 2
	if out := useTablet(rt, c, jangan, testTabletAt); itemUseRefused(out) {
		t.Fatalf("the level-2 use was refused: %+v", out.Frames)
	}
	found := false
	for _, actor := range tabletMonsters(rt, c) {
		found = found || actor.Ref.RefObjID == testTabletLevel2
	}
	if !found {
		t.Fatalf("no level-2 row stands for a level-2 user")
	}
}

/*
================
TestSiegeTabletRefusalOrder

The server's siege summon checks for TID4 6 in order, each with its
native code; a refusal spends nothing and raises nothing.
================
*/
func TestSiegeTabletRefusalOrder(t *testing.T) {
	cases := []struct {
		name  string
		x     float32
		setup func(rt *Runtime, c *enterworld.Character, jangan *uint32)
		want  uint8
	}{
		{"no war", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
		}, 0xe2},
		{"reuse delay", testTabletAt, func(_ *Runtime, c *enterworld.Character, _ *uint32) {
			c.ItemGroupCooldowns = map[uint32]int64{testTabletGroupID: 1 << 62}
		}, wire.ErrCodeItemReuseDelay},
		{"no guild", testTabletAt, func(_ *Runtime, c *enterworld.Character, _ *uint32) {
			c.GuildID = nil
		}, 2},
		{"role outside the mask", testTabletAt, func(rt *Runtime, c *enterworld.Character, _ *uint32) {
			joinSiegeGuild(rt, c, testAttackerGuild, 0x04)
		}, 0xe6},
		{"out of range", 180 + testTabletRange + 1, nil, 0xd8},
		{"no ground", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			rt.Monsters.SetSpawnGroundResolver(func(uint16, float64, float64, float64) (float64, bool) { return 0, false })
		}, 0xd9},
		{"no monster named", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			tablet, _ := rt.deps.ItemReferences().ItemRefByCodename("ITEM_FORT_TABLET_HANGA_GOLD")
			tablet.AssociatedCharacterCodename = siegeTabletNoMonster
		}, 0x05},
		{"not listed for the fortress", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			rt.siegeSummons = siegeSummonTable{}
		}, 0xe7},
		{"no row for the level", testTabletAt, func(_ *Runtime, c *enterworld.Character, _ *uint32) {
			*c.Level = 3
		}, 0x11},
		{"unknown fortress", testTabletAt, func(rt *Runtime, _ *enterworld.Character, jangan *uint32) {
			*jangan += 100
			rt.siegeSummons = siegeSummonTable{*jangan: {testTabletMonster: true}}
		}, 0xd7},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, jangan := siegeTabletFixture(t)
			if tc.setup != nil {
				tc.setup(rt, c, &jangan)
			}
			out := useTablet(rt, c, jangan, tc.x)
			if !itemUseRefused(out) || itemUseFailureCode(out) != tc.want {
				t.Fatalf("answered %+v, want refusal %#x", out.Frames, tc.want)
			}
			if manualStack(c, testTabletSlot) != 3 || len(tabletMonsters(rt, c)) != 0 {
				t.Fatalf("a refusal spent the tablet or raised a monster: stack %d", manualStack(c, testTabletSlot))
			}
		})
	}
}

/*
================
TestSiegeTabletWithoutTailRefuses

A tablet use without the client's point (what the browser sends until
it picks one) is refused with code 2 and spends nothing.
================
*/
func TestSiegeTabletWithoutTailRefuses(t *testing.T) {
	rt, c, _ := siegeTabletFixture(t)
	typeWord := c.MissionInventory[0].TypeFlags
	out := rt.HandleItemUse(testDivision, c, wire.NewWriter(3).U8(testTabletSlot).U16(typeWord).Payload())
	if !itemUseRefused(out) || itemUseFailureCode(out) != 2 || manualStack(c, testTabletSlot) != 3 {
		t.Fatalf("answered %+v (stack %d), want refusal 2 and nothing spent", out.Frames, manualStack(c, testTabletSlot))
	}
}

/*
================
TestSiegeSummonTableListsTheTabletMonsters

The shipped siegefortressguard.txt lists every MOB_FW_* group's base
row for Jangan, so each tablet passes the 0x18E7 check there.
================
*/
func TestSiegeSummonTableListsTheTabletMonsters(t *testing.T) {
	table, err := loadSiegeSummons(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	// Column 2 is the fortress id: Jangan is 1, the only fortress v1.150 ships.
	if !table[1][testTabletMonster] {
		t.Fatalf("Jangan does not list MOB_FW_HANGA_001 (%d)", testTabletMonster)
	}
}

/*
================
TestEveryListedSiegeSummonIsItsLevelsRow

Over the shipped data, each group and level a fortress lists leads to that
one listed row, whatever other monsters name the group as their original.
================
*/
func TestEveryListedSiegeSummonIsItsLevelsRow(t *testing.T) {
	dir := gamedatatest.TextdataDir(t)
	table, err := loadSiegeSummons(dir)
	if err != nil {
		t.Fatal(err)
	}
	refs := monster.LoadMonsterRefs(dir)
	state := simulation.NewMonsterState(monster.Template{Refs: refs})
	for fortressID, listed := range table {
		for id := range listed {
			want := refs[id]
			row, found := state.LevelReference(want.OriginalCodename, want.Level)
			if !found || row.RefObjID != id {
				t.Errorf("fortress %d: level %d of %s is %q (%d), want %s (%d)", fortressID, want.Level,
					want.OriginalCodename, row.Codename, row.RefObjID, want.Codename, id)
			}
		}
	}
}

/*
================
TestSiegeSummonTableListsTheBanditFamilies

The Bandit fortress (id 6, imported from v1.188) lists its own nine
families at the shipped ids: the four Chinese guards and five silver
tablets, and no gold tablet, so a Bandit-listed tablet passes 0x18E7
there and the gold one is refused (#5320). Jangan's list is unchanged.
Only the bandit-fortress import writes these rows (v1.150 lists Jangan
alone), so a native tree skips (#5576).
================
*/
func TestSiegeSummonTableListsTheBanditFamilies(t *testing.T) {
	clientdata.RequireGameDataImport(t, "bandit-fortress")
	dir := gamedatatest.TextdataDir(t)
	table, err := loadSiegeSummons(dir)
	if err != nil {
		t.Fatal(err)
	}
	items := enterworld.NewTextdataItems(dir)
	id := func(codename string) uint32 {
		ref, ok := items.CharacterRefObjIDByCodename(codename)
		if !ok {
			t.Fatalf("no shipped character %s", codename)
		}
		return ref
	}
	const (
		bandit         = 6   // siegefortress.txt FORTRESS_BIJEOKDAN
		familyLevels   = 140 // every family's _001.._140 rows
		janganFamilies = 10  // v1.150's 1,400 Jangan rows
	)
	families := []string{"COS_GUARD_CH_SPEAR_01", "COS_GUARD_CH_SPEAR_02", "COS_GUARD_CH_BOW_01", "COS_GUARD_CH_BOW_02",
		"MOB_FW_WHITETIGER", "MOB_FW_HYEONGCHEON", "MOB_FW_MUJIGI", "MOB_FW_KYKLOPES", "MOB_FW_BATTLEGOLEM"}
	if len(table[bandit]) == 0 {
		t.Fatal("Bandit lists no summons: the game data predates the import's summon rows (#5435); rebuild it")
	}
	for _, family := range families {
		if !table[bandit][id(family+"_001")] || !table[bandit][id(family+fmt.Sprintf("_%03d", familyLevels))] {
			t.Fatalf("Bandit does not list %s", family)
		}
	}
	if len(table[bandit]) != len(families)*familyLevels {
		t.Fatalf("Bandit lists %d monsters, want %d", len(table[bandit]), len(families)*familyLevels)
	}
	if table[bandit][id("MOB_FW_HANGA_001")] {
		t.Fatal("Bandit lists the gold tablet's MOB_FW_HANGA")
	}
	if !table[1][id("MOB_FW_HANGA_001")] || len(table[1]) != janganFamilies*familyLevels {
		t.Fatalf("Jangan's list changed: %d rows", len(table[1]))
	}
}
