/*
===========================================================================

siege_guard_test.go - the guard scrolls summon a guard for the holder's guild

Uses the tablet fixture (the construction fixture's Jangan world, which
guild 77 holds) before the war, with a guard scroll in the bag in place
of the tablet, driven through the item-use command as the client sends
it (client 696E46, TID4 7): slot, type word, fortress, region, x, y, z
(#4971).

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	testGuardItem   = 19594  // ITEM_COS_GUARD_CH_BOW_01
	testGuardBase   = 19783  // COS_GUARD_CH_BOW_01_001, level 1
	testGuardLevel2 = 19784  // COS_GUARD_CH_BOW_01_002, level 2
	testGuardCopy   = 640065 // MOB_QT_CH_SOLDIER_02_1, a quest monster
	testGuardGroup  = "COS_GUARD_CH_BOW_01_001"
	// testGuardTidWord is TID1 1, TID2 2, TID3 4 with the character bit
	// (characterdata's COS_GUARD_* rows); TID4 4 is a guard.
	testGuardTidWord = 0x246
	testGuardTypeID4 = 4
	// testQuestTidWord is TID1 1, TID2 2, TID3 1 with the character bit, an
	// ordinary monster; TID4 4 is a quest one.
	testQuestTidWord = 0xc6
	// testLevelLookups is how often the level row is looked up: a wrong row
	// won some lookups only, by the order the references came in.
	testLevelLookups = 200
	// The guard scrolls' Param5 role mask (itemdata column 127).
	testGuardRoleMask = 5
	// testHolderGuild holds Jangan in the construction fixture.
	testHolderGuild = 77
)

/*
================
siegeGuardFixture

The tablet fixture (which also holds the guard rows) outside the war,
with a guard scroll in the tablet's slot and Jangan listing the guard's
base row; the holder guild is named.
================
*/
func siegeGuardFixture(t *testing.T) (*Runtime, *enterworld.Character, uint32) {
	t.Helper()
	rt, c, jangan := siegeTabletFixture(t)
	items := testItems()
	scroll := &enterworld.ItemRef{RefObjID: testGuardItem, Codename: "ITEM_COS_GUARD_CH_BOW_01", Country: 3, TypeIDs: siegeGuardTypeIDs,
		AssociatedCharacterCodename: testGuardGroup,
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "itemParam5_2ac": testGuardRoleMask,
			"actionRange23c": testTabletRange})}
	items[scroll.Codename] = scroll
	rt.deps.(*enterworld.Deps).Items = items
	c.MissionInventory = []enterworld.InventoryRow{
		{Slot: testTabletSlot, RefObjID: scroll.RefObjID, Codename: scroll.Codename, TypeFlags: scroll.TypeFlags(), StackCount: 3},
	}
	rt.siegeSummons = siegeSummonTable{jangan: {testGuardBase: true}}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
	joinSiegeGuild(rt, c, testHolderGuild, fortressRoleCommander)
	return rt, c, jangan
}

/*
================
standingGuards

The guards standing in the user's fortress world.
================
*/
func standingGuards(rt *Runtime, c *enterworld.Character) []monster.Instance {
	lease, _ := rt.EntryPopulationLease(testDivision, c.Name)
	var out []monster.Instance
	for _, actor := range rt.Monsters.PopulationInstances(testDivision, lease, []uint16{0x62aa}) {
		if monster.SiegeGuardTidGate(actor.Ref.TidWord) {
			out = append(out, actor)
		}
	}
	return out
}

/*
================
TestSiegeGuardScrollSummonsTheHoldersGuard

A guard scroll used before the war raises the guard's row for the
user's level at the picked point, owned by the holder's guild, spends
one scroll, and the guard's spawn row ends with that guild's id and
name (client 855F80).
================
*/
func TestSiegeGuardScrollSummonsTheHoldersGuard(t *testing.T) {
	rt, c, jangan := siegeGuardFixture(t)
	out := useTablet(rt, c, jangan, testTabletAt)
	if itemUseRefused(out) || manualStack(c, testTabletSlot) != 2 {
		t.Fatalf("the guard scroll was refused: %+v", out.Frames)
	}
	guards := standingGuards(rt, c)
	if len(guards) != 1 {
		t.Fatalf("%d guards stand, want 1", len(guards))
	}
	guard := guards[0]
	if guard.Ref.RefObjID != testGuardBase || guard.SiegeGuildID != testHolderGuild {
		t.Fatalf("summoned ref %d guild %d, want %d for guild %d", guard.Ref.RefObjID, guard.SiegeGuildID, testGuardBase, testHolderGuild)
	}
	if guard.Spawn.X != testTabletAt || guard.Spawn.Z != 100 {
		t.Fatalf("stands at (%v, %v), want the picked point", guard.Spawn.X, guard.Spawn.Z)
	}
	row := simulation.BuildMonsterCreateRow(simulation.MonsterWireDefFromInstance(guard, 0), guard.Gid, simulation.Spawn{})
	tail := append([]byte{testHolderGuild, 0, 0, 0, byte(len(testGuildName)), 0}, testGuildName...)
	if !bytes.HasSuffix(row, tail) {
		t.Fatalf("the guard's spawn row ends %x, want its guild %x", row[max(0, len(row)-len(tail)):], tail)
	}

	// A level-2 user gets the level-2 row.
	*c.Level = 2
	if out := useTablet(rt, c, jangan, testTabletAt); itemUseRefused(out) {
		t.Fatalf("the level-2 use was refused: %+v", out.Frames)
	}
	found := false
	for _, guard := range standingGuards(rt, c) {
		found = found || guard.Ref.RefObjID == testGuardLevel2
	}
	if !found {
		t.Fatalf("no level-2 guard stands for a level-2 user")
	}
}

/*
================
TestSiegeGuardScrollNeverRaisesAQuestMonster

A quest monster can name a guard as its original and stand at a guard's
level (MOB_QT_CH_SOLDIER_02_1, level 100, copies COS_GUARD_CH_SPEAR_02).
It belongs to no guild and hunts everyone, so the scroll's level row is
always the guard's.
================
*/
func TestSiegeGuardScrollNeverRaisesAQuestMonster(t *testing.T) {
	rt, _, _ := siegeGuardFixture(t)
	for range testLevelLookups {
		row, found := rt.Monsters.LevelReference(testGuardGroup, 2)
		if !found || row.RefObjID != testGuardLevel2 {
			t.Fatalf("the level-2 row is %s (%d), want the guard %d", row.Codename, row.RefObjID, testGuardLevel2)
		}
	}
}

/*
================
TestSiegeGuardScrollRefusalOrder

The server's siege summon checks for TID4 7 in order, each with its
native code; a refusal spends nothing and raises nothing.
================
*/
func TestSiegeGuardScrollRefusalOrder(t *testing.T) {
	cases := []struct {
		name  string
		x     float32
		setup func(rt *Runtime, c *enterworld.Character, jangan *uint32)
		want  uint8
	}{
		{"war running", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
		}, 0xee},
		{"no guild", testTabletAt, func(_ *Runtime, c *enterworld.Character, _ *uint32) {
			c.GuildID = nil
		}, 2},
		{"guild holds no fortress", testTabletAt, func(rt *Runtime, c *enterworld.Character, _ *uint32) {
			joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
		}, 0xe5},
		{"role outside the mask", testTabletAt, func(rt *Runtime, c *enterworld.Character, _ *uint32) {
			joinSiegeGuild(rt, c, testHolderGuild, 0x02)
		}, 0xe6},
		{"out of range", 180 + testTabletRange + 1, nil, 0xd8},
		{"no ground", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			rt.Monsters.SetSpawnGroundResolver(func(uint16, float64, float64, float64) (float64, bool) { return 0, false })
		}, 0xd9},
		{"not listed for the fortress", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			rt.siegeSummons = siegeSummonTable{}
		}, 0xe7},
		{"no row for the level", testTabletAt, func(_ *Runtime, c *enterworld.Character, _ *uint32) {
			*c.Level = 3
		}, 0x11},
		{"unknown fortress", testTabletAt, func(rt *Runtime, _ *enterworld.Character, jangan *uint32) {
			*jangan += 100
			rt.siegeSummons = siegeSummonTable{*jangan: {testGuardBase: true}}
		}, 0xd7},
		{"guard cap reached", testTabletAt, func(rt *Runtime, _ *enterworld.Character, jangan *uint32) {
			catalog, err := loadFortressCatalog(gamedatatest.TextdataDir(t))
			if err != nil {
				t.Fatal(err)
			}
			for i := range catalog {
				catalog[i].MaxGuards = 0
			}
			rt.Fortresses = fortress.New(catalog)
			rt.Fortresses.Capture(testDivision, *jangan, testHolderGuild, 0)
		}, 0xef},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, jangan := siegeGuardFixture(t)
			if tc.setup != nil {
				tc.setup(rt, c, &jangan)
			}
			out := useTablet(rt, c, jangan, tc.x)
			if !itemUseRefused(out) || itemUseFailureCode(out) != tc.want {
				t.Fatalf("answered %+v, want refusal %#x", out.Frames, tc.want)
			}
			if manualStack(c, testTabletSlot) != 3 || len(standingGuards(rt, c)) != 0 {
				t.Fatalf("a refusal spent the scroll or raised a guard: stack %d", manualStack(c, testTabletSlot))
			}
		})
	}
}

/*
================
TestSiegeGuardCapCountsStandingGuards

Jangan's guard cap is its row's +0x7C (30 in the shipped data); with a
cap of one, the second scroll is refused 0x18EF while the first guard
stands.
================
*/
func TestSiegeGuardCapCountsStandingGuards(t *testing.T) {
	rt, c, jangan := siegeGuardFixture(t)
	catalog, err := loadFortressCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	for i := range catalog {
		if catalog[i].CodeName == "FORTRESS_JANGAN" && catalog[i].MaxGuards != 30 {
			t.Fatalf("Jangan's guard cap = %d, want 30", catalog[i].MaxGuards)
		}
		catalog[i].MaxGuards = 1
	}
	rt.Fortresses = fortress.New(catalog)
	rt.Fortresses.Capture(testDivision, jangan, testHolderGuild, 0)
	if out := useTablet(rt, c, jangan, testTabletAt); itemUseRefused(out) {
		t.Fatalf("the first guard was refused: %+v", out.Frames)
	}
	if out := useTablet(rt, c, jangan, testTabletAt); itemUseFailureCode(out) != siegeGuardCap {
		t.Fatalf("a guard past the cap answered %+v", out.Frames)
	}
}

/*
================
TestShippedGuardsLoadAsGuards

The shipped COS_GUARD_* rows load into the monster catalogue as guards
(the client's CICGuard type), and the browser's reference row names
them an NPC kind, so it reads the guild that ends their spawn row.
================
*/
func TestShippedGuardsLoadAsGuards(t *testing.T) {
	template := monster.LoadTemplate(gamedatatest.TextdataDir(t))
	ref, ok := template.Refs[testGuardBase]
	if !ok || ref.Codename != testGuardGroup || !monster.SiegeGuardTidGate(ref.TidWord) || ref.TypeID4 != testGuardTypeID4 {
		t.Fatalf("COS_GUARD_CH_BOW_01_001 loads as %+v (present %v)", ref, ok)
	}
	for _, row := range enterworld.PublicMonsterRefObjRows(simulation.NewMonsterState(template)) {
		if row.RefObjID == testGuardBase && row.Kind != "npc" {
			t.Fatalf("the guard's reference row is kind %q, want npc", row.Kind)
		}
	}
}
