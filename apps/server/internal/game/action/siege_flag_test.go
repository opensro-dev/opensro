/*
===========================================================================

siege_flag_test.go - the fortress flags place their structure for the user's guild

Uses the tablet fixture (the construction fixture's Jangan world, which
guild 77 holds) at war, with a flag in the bag in place of the tablet,
driven through the item-use command as the client sends it
(client 696E46, TID4 9, the guard scroll's tail): slot, type word,
fortress, region, x, y, z (#4973).

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	testFlagItem      = 19232 // ITEM_FORT_AGGRESSIVE_FLAG
	testFlagStructure = 19560 // STRUCTURE_AGGRESSIVE_FLAG
	testFlagCodename  = "STRUCTURE_AGGRESSIVE_FLAG"
	// testFlagRoleMask is the flags' Param5 role mask in the shipped rows.
	testFlagRoleMask = 3
	// testFlagClickMargin is the browser client's ground-click margin: a
	// flag's click reaches its Range less 5 (siege-tablet.ts), so a
	// shipped Range at or under it would refuse every placement.
	testFlagClickMargin = 5
)

/*
================
testFlagMonsterRef

The aggressive flag's characterdata row as the loader keeps it: the
guard band (TID 1/2/4) with TypeID4 2, level 0, no body radius.
================
*/
func testFlagMonsterRef() monster.MonsterRef {
	return monster.MonsterRef{RefObjID: testFlagStructure, Codename: testFlagCodename, OriginalCodename: testFlagCodename,
		MaxHP: 17000, ScaleDenom: 100, TidWord: testGuardTidWord, TypeID4: monster.SiegeFlagTID4}
}

/*
================
withSkills
================
*/
func withSkills(ref monster.MonsterRef, ids ...uint32) monster.MonsterRef {
	copy(ref.DefaultSkillIDs[:], ids)
	return ref
}

/*
================
siegeFlagFixture

The tablet fixture at war with a flag in the tablet's slot, the user a
commander of the attacking guild 90, and Jangan's summon list empty
(a flag is not judged by it).
================
*/
func siegeFlagFixture(t *testing.T) (*Runtime, *enterworld.Character, uint32) {
	t.Helper()
	rt, c, jangan := siegeTabletFixture(t)
	items := testItems()
	flag := &enterworld.ItemRef{RefObjID: testFlagItem, Codename: "ITEM_FORT_AGGRESSIVE_FLAG", Country: 3, TypeIDs: siegeFlagTypeIDs,
		AssociatedCharacterCodename: testFlagCodename,
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "itemParam5_2ac": testFlagRoleMask,
			"actionRange23c": testTabletRange})}
	items[flag.Codename] = flag
	rt.deps.(*enterworld.Deps).Items = items
	c.MissionInventory = []enterworld.InventoryRow{
		{Slot: testTabletSlot, RefObjID: flag.RefObjID, Codename: flag.Codename, TypeFlags: flag.TypeFlags(), StackCount: 3},
	}
	rt.siegeSummons = siegeSummonTable{}
	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	return rt, c, jangan
}

/*
================
standingFlags

The flags standing in the user's fortress world.
================
*/
func standingFlags(rt *Runtime, c *enterworld.Character) []monster.Instance {
	lease, _ := rt.EntryPopulationLease(testDivision, c.Name)
	var out []monster.Instance
	for _, actor := range rt.Monsters.PopulationInstances(testDivision, lease, []uint16{0x62aa}) {
		if monster.SiegeFlag(actor.Ref) {
			out = append(out, actor)
		}
	}
	return out
}

/*
================
TestSiegeFlagPlacesItsStructureForTheUsersGuild

A flag used during the war raises its own structure row (no level row,
no summon list) at the picked point, owned by the user's guild, spends
one flag, does not count as a guard, and falls to damage.
================
*/
func TestSiegeFlagPlacesItsStructureForTheUsersGuild(t *testing.T) {
	rt, c, jangan := siegeFlagFixture(t)
	out := useTablet(rt, c, jangan, testTabletAt)
	if itemUseRefused(out) || manualStack(c, testTabletSlot) != 2 {
		t.Fatalf("the flag was refused: %+v", out.Frames)
	}
	flags := standingFlags(rt, c)
	if len(flags) != 1 {
		t.Fatalf("%d flags stand, want 1", len(flags))
	}
	flag := flags[0]
	if flag.Ref.RefObjID != testFlagStructure || flag.SiegeGuildID != testAttackerGuild {
		t.Fatalf("placed ref %d guild %d, want %d for guild %d", flag.Ref.RefObjID, flag.SiegeGuildID, testFlagStructure, testAttackerGuild)
	}
	if flag.Spawn.X != testTabletAt || flag.Spawn.Z != 100 {
		t.Fatalf("stands at (%v, %v), want the picked point", flag.Spawn.X, flag.Spawn.Z)
	}
	lease, _ := rt.EntryPopulationLease(testDivision, c.Name)
	if guards := rt.Monsters.StandingSiegeGuards(testDivision, lease.ID); guards != 0 {
		t.Fatalf("the flag counts as %d guards toward the guard cap", guards)
	}
	results, ok := rt.Monsters.ApplyDamageBatch(testDivision, []simulation.MonsterDamagePlan{{
		GID: flag.Gid, ExpectedHP: flag.CurrentHP, Damage: flag.CurrentHP,
	}})
	if !ok || len(results) != 1 || !results[0].Fatal {
		t.Fatalf("the flag did not fall: %+v", results)
	}
}

/*
================
TestSiegeFlagRefusalOrder

The server's TID4 9 checks in order, each with its native code; a
refusal spends nothing and places nothing.
================
*/
func TestSiegeFlagRefusalOrder(t *testing.T) {
	cases := []struct {
		name  string
		x     float32
		setup func(rt *Runtime, c *enterworld.Character, jangan *uint32)
		want  uint8
	}{
		{"no war", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
		}, 0xe2},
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
		{"no structure named", testTabletAt, func(rt *Runtime, _ *enterworld.Character, _ *uint32) {
			flag, _ := rt.deps.ItemReferences().ItemRefByCodename("ITEM_FORT_AGGRESSIVE_FLAG")
			flag.AssociatedCharacterCodename = siegeTabletNoMonster
		}, 0x05},
		{"unknown fortress", testTabletAt, func(_ *Runtime, _ *enterworld.Character, jangan *uint32) {
			*jangan += 100
		}, 0xd7},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, jangan := siegeFlagFixture(t)
			if tc.setup != nil {
				tc.setup(rt, c, &jangan)
			}
			out := useTablet(rt, c, jangan, tc.x)
			if !itemUseRefused(out) || itemUseFailureCode(out) != tc.want {
				t.Fatalf("answered %+v, want refusal %#x", out.Frames, tc.want)
			}
			if manualStack(c, testTabletSlot) != 3 || len(standingFlags(rt, c)) != 0 {
				t.Fatalf("a refusal spent the flag or placed one: stack %d", manualStack(c, testTabletSlot))
			}
		})
	}
}

/*
================
TestSiegeFlagAuraServesItsOwnersSide

An attacker's flag at war installs its aura on its own guild standing
in its area, not on the fortress's holder standing beside them.
================
*/
func TestSiegeFlagAuraServesItsOwnersSide(t *testing.T) {
	rt, c, clock := auraFixture(t)
	now := clock.NowMs()
	skill := auraSkillID(t, rt, "SKILL_FORT_STRUCTURE_AGGRESSIVE_FLAG")
	attacker := seatAtTheStone(t, rt, c, 51, "FlagOwner", 88)
	at := simulation.Spawn{RegionID: 0x62aa, X: 1500, Y: 20, Z: 500}
	if !rt.SpawnQuestMonster(testDivision, c, simulation.QuestMonsterSpawn{Codename: testFlagCodename, Position: at, FixedPosition: true, SiegeGuildID: 88}) {
		t.Fatal("the flag did not land")
	}
	flags := 0
	for _, row := range rt.auraStructures(testDivision, instance.Pack(2, 1)) {
		if monster.SiegeFlag(row.Ref) {
			flags++
		}
	}
	if flags != 1 {
		t.Fatalf("%d flags in the fortress world, want 1", flags)
	}
	placeResident(rt, attacker, simulation.Spawn{RegionID: 0x62aa, X: 1510, Y: 20, Z: 500})
	placeResident(rt, c, simulation.Spawn{RegionID: 0x62aa, X: 1505, Y: 20, Z: 500})
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	rt.advanceFortressStructureAuras(now)
	if _, holds := rt.fieldInstance(testDivision, attacker.Name, skill); !holds {
		t.Fatal("the flag's own guild holds no flag instance in its area")
	}
	if _, holds := rt.fieldInstance(testDivision, c.Name, skill); holds {
		t.Fatal("the holder holds the attacker's flag instance")
	}
}

/*
================
TestShippedFlagsPlaceAuraFlags

Each shipped flag item is a TID4 9 item, with a Range past the
client's ground-click margin, whose Desc1 names a
characterdata row the monster loader keeps as a siege flag, and that
row's first default skill is the flag's standing aura
(SKILL_FORT_STRUCTURE_*_FLAG).
================
*/
func TestShippedFlagsPlaceAuraFlags(t *testing.T) {
	items := shippedItems(t)
	skills := shippedSkills(t)
	template := monster.LoadTemplate(gamedatatest.TextdataDir(t))
	for _, kind := range []string{"AGGRESSIVE", "DEFENSIVE", "HEALING"} {
		item, ok := items.ItemRefByCodename("ITEM_FORT_" + kind + "_FLAG")
		if !ok || item.TypeIDs != siegeFlagTypeIDs || item.AssociatedCharacterCodename != "STRUCTURE_"+kind+"_FLAG" {
			t.Fatalf("ITEM_FORT_%s_FLAG loads as %+v (present %v)", kind, item, ok)
		}
		if item.Combat == nil || item.Combat.ActionRange <= testFlagClickMargin {
			t.Fatalf("ITEM_FORT_%s_FLAG's Range is %+v, want past %d", kind, item.Combat, testFlagClickMargin)
		}
		var ref monster.MonsterRef
		for _, row := range template.Refs {
			if row.Codename == item.AssociatedCharacterCodename {
				ref = row
			}
		}
		if !monster.SiegeFlag(ref) {
			t.Fatalf("%s loads as %+v, want a siege flag", item.AssociatedCharacterCodename, ref)
		}
		skill, ok := skills.SkillByID(ref.DefaultSkillIDs[0])
		area := skill.Abnormal.PersistentArea
		if !ok || skill.Codename != "SKILL_FORT_STRUCTURE_"+kind+"_FLAG" || !area.Present || area.Select != auraAreaSelect {
			t.Fatalf("%s's first skill is %q (area %+v), want its standing aura", ref.Codename, skill.Codename, area)
		}
	}
}
