/*
===========================================================================

siege_manual_test.go - the barricade and camp manuals of a fortress war

Uses the construction fixture's Jangan world (guild 77 holds it) with two
headquarters sites and a second barricade site, and drives the manuals
through the item-use command as the client sends them (client 696F8A).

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
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	testCampRef           = 19559 // STRUCTURE_HEADQUARTERS_01
	testCampZone          = 127
	testSecondCampZone    = 128
	testSecondBarricade   = 111
	testBarricadeManual   = 19231
	testCampManual        = 19230
	testBarricadeSlot     = 21
	testCampSlot          = 22
	testAttackerGuild     = 90
	testGuildName         = "Ramparts"
	testBarricadeRoleMask = 7 // ITEM_FORT_MANUAL_BARRICADE Param5
	testCampRoleMask      = 3 // ITEM_FORT_MANUAL_BATTLECAMP Param5
	// The manuals' COOLTIME (Param4, Desc4 "COOLTIME:0x00000000"): group 0,
	// so each manual type runs its own clock.
	testManualCooltimeGroup = 0
	testBarricadeCooltimeMs = 30000
	testCampCooltimeMs      = 1800000
)

/*
================
siegeManualFixture

The construction fixture at war, with both manuals in the bag and the
user standing on zone's site.
================
*/
func siegeManualFixture(t *testing.T) (*Runtime, *enterworld.Character, *structureRowStore, uint32, *fakeClock) {
	t.Helper()
	return siegeManualFixtureWith(t, nil, nil)
}

/*
================
siegeManualFixtureWith

siegeManualFixture with more structure references and nests in the
Jangan world.
================
*/
func siegeManualFixtureWith(t *testing.T, refs map[uint32]monster.MonsterRef, nests []monster.NestRow) (*Runtime, *enterworld.Character, *structureRowStore, uint32, *fakeClock) {
	t.Helper()
	// A camp site's nest names the camp it becomes (enterworld/fortress_structures.go).
	allRefs := map[uint32]monster.MonsterRef{
		testCampRef: {RefObjID: testCampRef, Codename: "STRUCTURE_HEADQUARTERS_01", MaxHP: 300000, ScaleDenom: 100, Structure: true, TypeID4: structureKindHeadquarters},
	}
	for id, ref := range refs {
		allRefs[id] = ref
	}
	site := func(ref, zone uint32, x float64) monster.NestRow {
		return monster.NestRow{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: ref, RegionID: 0x62aa, X: x, Y: 20, Z: 100},
			PolicyPinned: true, MaxCount: 1, EventStructID: zone, StartVacant: true}
	}
	rt, c, store, jangan, clock := constructionFixtureWith(t, allRefs, append([]monster.NestRow{
		site(testCampRef, testCampZone, 300), site(testCampRef, testSecondCampZone, 400),
		site(testBarricadeRef, testSecondBarricade, 500),
	}, nests...))
	items := testItems()
	for _, ref := range []*enterworld.ItemRef{
		{RefObjID: testBarricadeManual, Codename: "ITEM_FORT_MANUAL_BARRICADE", Country: 3, TypeIDs: siegeManualTypeIDs,
			NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "itemParam5_2ac": testBarricadeRoleMask, "actionRange23c": 100,
				"useCooldownGroup524": testManualCooltimeGroup, "useCooldownDuration528": testBarricadeCooltimeMs})},
		{RefObjID: testCampManual, Codename: "ITEM_FORT_MANUAL_BATTLECAMP", Country: 3, TypeIDs: siegeManualTypeIDs,
			NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "itemParam5_2ac": testCampRoleMask, "actionRange23c": 200,
				"useCooldownGroup524": testManualCooltimeGroup, "useCooldownDuration528": testCampCooltimeMs})},
	} {
		items[ref.Codename] = ref
	}
	rt.deps.(*enterworld.Deps).Items = items
	barricade, camp := items["ITEM_FORT_MANUAL_BARRICADE"], items["ITEM_FORT_MANUAL_BATTLECAMP"]
	c.MissionInventory = []enterworld.InventoryRow{
		{Slot: testBarricadeSlot, RefObjID: barricade.RefObjID, Codename: barricade.Codename, TypeFlags: barricade.TypeFlags(), StackCount: 3},
		{Slot: testCampSlot, RefObjID: camp.RefObjID, Codename: camp.Codename, TypeFlags: camp.TypeFlags(), StackCount: 3},
	}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	return rt, c, store, jangan, clock
}

/*
================
joinSiegeGuild

Puts c in guild with the fortress role.
================
*/
func joinSiegeGuild(rt *Runtime, c *enterworld.Character, guild int64, role uint8) {
	c.GuildID = &guild
	rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: guild, Name: testGuildName}, members: []domain.GuildMemberRecord{{CharID: c.ID, FortressRole: role}}}
}

/*
================
assertCampNamesGuild

The camp's spawn row, as a viewer in range or one arriving later decodes
it, ends with the attacker guild's id and name.
================
*/
func assertCampNamesGuild(t *testing.T, camp monster.Instance) {
	t.Helper()
	row := simulation.BuildMonsterCreateRow(simulation.MonsterWireDefFromInstance(camp, 0), camp.Gid, simulation.Spawn{})
	tail := append([]byte{testAttackerGuild, 0, 0, 0, byte(len(testGuildName)), 0}, testGuildName...)
	if !bytes.HasSuffix(row, tail) {
		t.Fatalf("the camp's spawn row ends %x, want its guild %x", row[max(0, len(row)-len(tail)):], tail)
	}
}

/*
================
standBy

Moves c to x along the sites' row of the Jangan world.
================
*/
func standBy(rt *Runtime, c *enterworld.Character, x float64) {
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.Spawn = simulation.Spawn{RegionID: 0x62aa, X: x, Y: 20, Z: 100}
		w.MoveSegment = nil
	})
}

/*
================
useManual

One manual use as the client sends it: slot, type word, fortress, zone.
================
*/
func useManual(rt *Runtime, c *enterworld.Character, slot int, fortressID, zone uint32) OpResult {
	var typeWord uint16
	for _, row := range c.MissionInventory {
		if row.Slot == int64(slot) {
			typeWord = row.TypeFlags
		}
	}
	return rt.HandleItemUse(testDivision, c, wire.NewWriter(11).U8(uint8(slot)).U16(typeWord).U32(fortressID).U32(zone).Payload())
}

/*
================
endManualDelay

Ends both manuals' reuse delays, so a test can reach the checks
behind it (TestSiegeManualReuseDelay covers the delay itself).
================
*/
func endManualDelay(c *enterworld.Character) {
	c.ItemRefCooldowns = nil
}

/*
================
manualStack
================
*/
func manualStack(c *enterworld.Character, slot int) int64 {
	for _, row := range c.MissionInventory {
		if row.Slot == int64(slot) {
			return row.StackCount
		}
	}
	return 0
}

/*
================
TestSiegeManualRefusalOrder

The server's siege summon checks in order, each with its native code; a refusal spends nothing and raises nothing.
================
*/
func TestSiegeManualRefusalOrder(t *testing.T) {
	cases := []struct {
		name  string
		slot  int
		zone  uint32
		setup func(t *testing.T, rt *Runtime, c *enterworld.Character, jangan *uint32)
		want  uint8
	}{
		{"no war", testBarricadeSlot, testBarricadeZone, func(_ *testing.T, rt *Runtime, _ *enterworld.Character, _ *uint32) {
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
		}, 0xe2},
		{"unknown zone", testBarricadeSlot, 999, nil, 2},
		{"out of range", testBarricadeSlot, testBarricadeZone, func(_ *testing.T, rt *Runtime, c *enterworld.Character, _ *uint32) {
			standBy(rt, c, 180+101)
		}, 0xd8},
		{"zone without a reference", testBarricadeSlot, testUnknownZone, func(_ *testing.T, rt *Runtime, c *enterworld.Character, _ *uint32) {
			standBy(rt, c, 220)
		}, 2},
		{"not a siege structure", testBarricadeSlot, 85, func(_ *testing.T, rt *Runtime, c *enterworld.Character, _ *uint32) {
			standBy(rt, c, 140)
		}, 0xd6},
		{"no guild", testBarricadeSlot, testBarricadeZone, func(_ *testing.T, _ *Runtime, c *enterworld.Character, _ *uint32) {
			c.GuildID = nil
		}, 2},
		{"barricade without a fortress", testBarricadeSlot, testBarricadeZone, func(_ *testing.T, rt *Runtime, c *enterworld.Character, _ *uint32) {
			joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
		}, 0xe5},
		{"camp by a holder", testCampSlot, testCampZone, func(_ *testing.T, rt *Runtime, c *enterworld.Character, _ *uint32) {
			standBy(rt, c, 300)
		}, 0xe3},
		{"not a member", testBarricadeSlot, testBarricadeZone, func(_ *testing.T, rt *Runtime, c *enterworld.Character, _ *uint32) {
			rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: 77}}
		}, 2},
		{"role outside the mask", testCampSlot, testCampZone, func(_ *testing.T, rt *Runtime, c *enterworld.Character, _ *uint32) {
			joinSiegeGuild(rt, c, testAttackerGuild, 0x04)
			standBy(rt, c, 300)
		}, 0xe6},
		{"another fortress", testBarricadeSlot, testBarricadeZone, func(_ *testing.T, _ *Runtime, _ *enterworld.Character, jangan *uint32) {
			*jangan++
		}, 0xd7},
		{"camp by the holder's ally", testCampSlot, testCampZone, func(t *testing.T, rt *Runtime, c *enterworld.Character, _ *uint32) {
			joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
			standBy(rt, c, 300)
			rt.Unions = union.New()
			if _, err := rt.Unions.Join(testDivision, 77, testAttackerGuild); err != nil {
				t.Fatal(err)
			}
		}, 0xe3},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, store, jangan, _ := siegeManualFixture(t)
			standBy(rt, c, 180)
			if tc.setup != nil {
				tc.setup(t, rt, c, &jangan)
			}
			out := useManual(rt, c, tc.slot, jangan, tc.zone)
			if !itemUseRefused(out) || itemUseFailureCode(out) != tc.want {
				t.Fatalf("answered %+v, want refusal %#x", out.Frames, tc.want)
			}
			if manualStack(c, tc.slot) != 3 || len(store.rows) != 0 {
				t.Fatalf("a refusal spent the manual or stored a row: stack %d rows %+v", manualStack(c, tc.slot), store.rows)
			}
		})
	}
}

/*
================
TestSiegeManualWithoutTailRefuses

A manual use without the client's {fortress, zone} tail (what the
browser sends until it appends one) is refused with code 2 and spends
nothing, instead of leaving the use unanswered.
================
*/
func TestSiegeManualWithoutTailRefuses(t *testing.T) {
	rt, c, store, _, _ := siegeManualFixture(t)
	standBy(rt, c, 180)
	var typeWord uint16
	for _, row := range c.MissionInventory {
		if row.Slot == int64(testBarricadeSlot) {
			typeWord = row.TypeFlags
		}
	}
	out := rt.HandleItemUse(testDivision, c, wire.NewWriter(3).U8(uint8(testBarricadeSlot)).U16(typeWord).Payload())
	if !itemUseRefused(out) || itemUseFailureCode(out) != 2 {
		t.Fatalf("answered %+v, want refusal 2", out.Frames)
	}
	if manualStack(c, testBarricadeSlot) != 3 || len(store.rows) != 0 {
		t.Fatalf("a tail-less use spent the manual or stored a row: stack %d rows %+v", manualStack(c, testBarricadeSlot), store.rows)
	}
}

/*
================
TestBarricadeManualRaisesTheZonesBarricade

The holder's member raises the zone's own authored barricade, owned by
its guild; a standing barricade refuses 0x18F4, the fortress's cap 0x18EF.
================
*/
func TestBarricadeManualRaisesTheZonesBarricade(t *testing.T) {
	rt, c, store, jangan, _ := siegeManualFixture(t)
	world := instance.Pack(2, 1)
	standBy(rt, c, 180)
	if out := useManual(rt, c, testBarricadeSlot, jangan, testBarricadeZone); itemUseRefused(out) || manualStack(c, testBarricadeSlot) != 2 {
		t.Fatalf("the barricade manual was refused: %+v", out.Frames)
	}
	built, stands := rt.structureOnZone(testDivision, world, testBarricadeZone)
	if !stands || built.Ref.RefObjID != testBarricadeRef || built.CurrentHP != 80000 {
		t.Fatalf("no barricade stands: %+v", built)
	}
	if row := store.rows[testBarricadeZone]; row.RefObjID != testBarricadeRef || row.OwnerGuildID != 77 || row.FortressID != jangan {
		t.Fatalf("the barricade's row: %+v", row)
	}
	endManualDelay(c)
	if out := useManual(rt, c, testBarricadeSlot, jangan, testBarricadeZone); itemUseFailureCode(out) != siegeManualBarricadeStands {
		t.Fatalf("a standing barricade answered %+v", out.Frames)
	}

	// Jangan's cap is the row's +0x7D: 25 in the shipped data.
	catalog, err := loadFortressCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	for i := range catalog {
		if catalog[i].CodeName == "FORTRESS_JANGAN" && catalog[i].MaxBarricades != 25 {
			t.Fatalf("Jangan's barricade cap = %d, want 25", catalog[i].MaxBarricades)
		}
		catalog[i].MaxBarricades = 1
	}
	rt.Fortresses = fortress.New(catalog)
	rt.Fortresses.Capture(testDivision, jangan, 77, 0)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	standBy(rt, c, 500)
	if out := useManual(rt, c, testBarricadeSlot, jangan, testSecondBarricade); itemUseFailureCode(out) != siegeManualBarricadeCap {
		t.Fatalf("a barricade past the cap answered %+v", out.Frames)
	}
}

/*
================
TestCampManualRaisesTheGuildsCamp

An attacker's member turns the headquarters site into the camp, its
guild's; the guild's second camp refuses 0x18E8, a taken site 0x18F1.
Its members revive at it while it stands; once it falls they revive at a
field gate and the guild may raise a camp again (#4991),
and the war's end takes it down.
================
*/
func TestCampManualRaisesTheGuildsCamp(t *testing.T) {
	rt, c, store, jangan, clock := siegeManualFixture(t)
	world := instance.Pack(2, 1)
	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	standBy(rt, c, 300)
	if out := useManual(rt, c, testCampSlot, jangan, testCampZone); itemUseRefused(out) || manualStack(c, testCampSlot) != 2 {
		t.Fatalf("the camp manual was refused: %+v", out.Frames)
	}
	camp, stands := rt.structureOnZone(testDivision, world, testCampZone)
	if !stands || camp.Ref.RefObjID != testCampRef || camp.CurrentHP != 300000 {
		t.Fatalf("no camp stands: %+v", camp)
	}
	if row := store.rows[testCampZone]; row.RefObjID != testCampRef || row.OwnerGuildID != testAttackerGuild {
		t.Fatalf("the camp's row: %+v", row)
	}
	assertCampNamesGuild(t, camp)
	standBy(rt, c, 400)
	endManualDelay(c)
	if out := useManual(rt, c, testCampSlot, jangan, testSecondCampZone); itemUseFailureCode(out) != siegeManualGuildCampStands {
		t.Fatalf("a second camp answered %+v", out.Frames)
	}
	other := int64(testAttackerGuild + 1)
	joinSiegeGuild(rt, c, other, fortressRoleCommander)
	standBy(rt, c, 300)
	if out := useManual(rt, c, testCampSlot, jangan, testCampZone); itemUseFailureCode(out) != siegeManualSiteTaken {
		t.Fatalf("a taken site answered %+v", out.Frames)
	}

	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	rt.RevivalRoll = func() (uint32, error) { return 0, nil }
	point, ok := rt.fortressRevival(testDivision, c)
	if !ok || point.world != world || !onCampRing(simulation.Spawn{RegionID: camp.Spawn.RegionID, X: camp.Spawn.X, Z: camp.Spawn.Z}, point.spawn) {
		t.Fatalf("the attacker revived at %+v, want 250 units from its camp %+v", point, camp.Spawn)
	}
	rt.Monsters.RestoreStructure(testDivision, camp.Gid, 0, structureDestroyedMask)
	if point, ok = rt.fortressRevival(testDivision, c); !ok || point.world != instance.Pack(1, portalWorldLayer) {
		t.Fatalf("with its camp destroyed the attacker revived at %+v, want a field gate", point)
	}
	// The fallen camp's zone is the guild-less site again (siege_manual.go
	// guildCamp): no 0x18E8, no 0x18F1, and the guild raises its camp anew.
	standBy(rt, c, 300)
	endManualDelay(c)
	if out := useManual(rt, c, testCampSlot, jangan, testCampZone); itemUseRefused(out) {
		t.Fatalf("with its camp destroyed the guild's new camp answered %+v", out.Frames)
	}
	if raised, ok := rt.guildCamp(testDivision, jangan, testAttackerGuild); !ok || raised.StructureState&structureDestroyedMask != 0 || raised.CurrentHP == 0 {
		t.Fatalf("the guild's new camp: %+v", raised)
	}

	rt.finishFortressWar(testDivision, clock.NowMs())
	if _, stands := rt.structureOnZone(testDivision, world, testCampZone); stands {
		t.Fatal("the camp outlived its war")
	}
	if row := store.rows[testCampZone]; row.RefObjID != 0 {
		t.Fatalf("the war's end left the camp's row: %+v", row)
	}
	if _, has := rt.guildCamp(testDivision, jangan, testAttackerGuild); has {
		t.Fatal("the war's end left the guild a camp")
	}
}

/*
================
TestCampReplacesTheSitesLevelZeroBase

The shipped headquarters site holds its level-0 base, STRUCTURE_HEADQUARTERS_00,
which has no hit points but stands (the v1.188 shard registers it with HP 0
and spawns it). The camp manual raises the base's first upgrade target, the
camp, in its place, and the war's end puts the base back.
================
*/
func TestCampReplacesTheSitesLevelZeroBase(t *testing.T) {
	const baseRef, baseZone = 19558, 129
	rt, c, store, jangan, clock := siegeManualFixtureWith(t, map[uint32]monster.MonsterRef{
		baseRef: {RefObjID: baseRef, Codename: "STRUCTURE_HEADQUARTERS_00", ScaleDenom: 100, Structure: true, TypeID4: structureKindHeadquarters},
	}, []monster.NestRow{{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: baseRef, RegionID: 0x62aa, X: 600, Y: 20, Z: 100},
		PolicyPinned: true, MaxCount: 1, EventStructID: baseZone}})
	rt.structureUpgrades = structureUpgradeTable{"STRUCTURE_HEADQUARTERS_00": {"STRUCTURE_HEADQUARTERS_01", "", "", ""}}
	world := instance.Pack(2, 1)
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	if base, stands := rt.structureOnZone(testDivision, world, baseZone); !stands || base.Ref.RefObjID != baseRef {
		t.Fatalf("the site's base does not stand: %+v", base)
	}
	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	standBy(rt, c, 600)
	if out := useManual(rt, c, testCampSlot, jangan, baseZone); itemUseRefused(out) {
		t.Fatalf("the camp manual on a site's base was refused: %+v", out.Frames)
	}
	if camp, stands := rt.structureOnZone(testDivision, world, baseZone); !stands || camp.Ref.RefObjID != testCampRef || camp.CurrentHP == 0 {
		t.Fatalf("no camp replaced the base: %+v", camp)
	}
	rt.finishFortressWar(testDivision, clock.NowMs())
	if base, stands := rt.structureOnZone(testDivision, world, baseZone); !stands || base.Ref.RefObjID != baseRef {
		t.Fatalf("the war's end left the site without its base: %+v", base)
	}
	if row := store.rows[baseZone]; row.RefObjID != baseRef || row.OwnerGuildID != 0 {
		t.Fatalf("the war's end stored the site as %+v", row)
	}
}

/*
================
TestEmptyRowsOnASiteKeepItsLevelZeroBase

A site's camp leaves its level-0 base behind: a destroyed camp is
re-queued as HEADQUARTERS_00, and a stored row of no object on a site
(written by older builds) restores that base, never an empty zone. The
v1.188 server registers no row without an object; an unknown reference
stops its spawn pass.
================
*/
func TestEmptyRowsOnASiteKeepItsLevelZeroBase(t *testing.T) {
	const baseRef, baseZone = 19558, 129
	refs := map[uint32]monster.MonsterRef{
		baseRef: {RefObjID: baseRef, Codename: "STRUCTURE_HEADQUARTERS_00", ScaleDenom: 100, Structure: true, TypeID4: structureKindHeadquarters},
	}
	nests := []monster.NestRow{{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: baseRef, RegionID: 0x62aa, X: 600, Y: 20, Z: 100},
		PolicyPinned: true, MaxCount: 1, EventStructID: baseZone}}
	world := instance.Pack(2, 1)

	rt, c, store, jangan, clock := siegeManualFixtureWith(t, refs, nests)
	rt.structureUpgrades = structureUpgradeTable{"STRUCTURE_HEADQUARTERS_00": {"STRUCTURE_HEADQUARTERS_01", "", "", ""}}
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	standBy(rt, c, 600)
	if out := useManual(rt, c, testCampSlot, jangan, baseZone); itemUseRefused(out) {
		t.Fatalf("the camp manual on a site's base was refused: %+v", out.Frames)
	}
	camp, _ := rt.structureOnZone(testDivision, world, baseZone)
	record, _ := rt.Fortresses.Get(testDivision, jangan)
	rt.settleDestroyedCamp(testDivision, record, world, camp, clock.NowMs())
	if base, stands := rt.structureOnZone(testDivision, world, baseZone); !stands || base.Ref.RefObjID != baseRef {
		t.Fatalf("a destroyed camp left its site without the base: %+v", base)
	}
	if row := store.rows[baseZone]; row.RefObjID != baseRef || row.OwnerGuildID != 0 {
		t.Fatalf("a destroyed camp stored its site as %+v", row)
	}

	restarted, _, _, _, restartClock := siegeManualFixtureWith(t, refs, nests)
	catalog, err := loadFortressCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range catalog {
		if row.ID == jangan {
			restarted.Fortresses = fortress.New([]fortress.Catalog{row})
		}
	}
	restarted.Fortresses.Capture(testDivision, jangan, 77, 0)
	store.rows[baseZone] = domain.FortressStructureRecord{FortressID: jangan, EventStructID: baseZone}
	restarted.FortressStore = store
	restarted.Monsters.AdvancePopulation(restartClock.NowMs() + monster.NestHiveTickMs)
	restarted.advanceFortressStructures(restarted.Now().UnixMilli())
	if base, stands := restarted.structureOnZone(testDivision, world, baseZone); !stands || base.Ref.RefObjID != baseRef {
		t.Fatalf("an empty stored row cleared the site's base: %+v", base)
	}
}

/*
================
TestCampKeepsItsGuildAcrossSavesAndRestarts

The periodic save writes the camp's row with its attacker, not the
holder, and a restart gives the standing camp back to that guild.
================
*/
func TestCampKeepsItsGuildAcrossSavesAndRestarts(t *testing.T) {
	rt, c, store, jangan, _ := siegeManualFixture(t)
	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	standBy(rt, c, 300)
	if out := useManual(rt, c, testCampSlot, jangan, testCampZone); itemUseRefused(out) {
		t.Fatalf("the camp manual was refused: %+v", out.Frames)
	}
	camp, _ := rt.structureOnZone(testDivision, instance.Pack(2, 1), testCampZone)
	rt.Monsters.RestoreStructure(testDivision, camp.Gid, camp.CurrentHP-structureHPSaveDelta, 0)
	rt.saveFortressStructures(testDivision)
	if row := store.rows[testCampZone]; row.HP != camp.CurrentHP-structureHPSaveDelta || row.OwnerGuildID != testAttackerGuild {
		t.Fatalf("the periodic save wrote %+v, want the attacker's camp", row)
	}

	restarted, rc, _, _, _ := siegeManualFixture(t)
	// The restore waits for every fortress world's structures; only
	// Jangan's are populated here.
	catalog, err := loadFortressCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range catalog {
		if row.ID == jangan {
			restarted.Fortresses = fortress.New([]fortress.Catalog{row})
		}
	}
	restarted.Fortresses.Capture(testDivision, jangan, 77, 0)
	restarted.FortressStore = store
	joinSiegeGuild(restarted, rc, testAttackerGuild, fortressRoleCommander)
	restarted.advanceFortressStructures(restarted.Now().UnixMilli())
	restored, has := restarted.guildCamp(testDivision, jangan, testAttackerGuild)
	if !has {
		t.Fatal("a restart lost the guild's camp")
	}
	assertCampNamesGuild(t, restored)
}

/*
================
TestOwnCampRefusesItsGuild

The server's attack check refuses a headquarters of the attacker's own
guild or union (0x303E); anyone else may strike it.
================
*/
func TestOwnCampRefusesItsGuild(t *testing.T) {
	textdataDir := gamedatatest.TextdataDir(t)
	rt := NewRuntime(&enterworld.Deps{
		Items:  enterworld.NewTextdataItems(textdataDir),
		Skills: enterworld.NewTextdataSkills(textdataDir),
	}, nil)
	if err := rt.ConfigurePortals(textdataDir); err != nil {
		t.Fatal(err)
	}
	c := shippedEuropeanSwordsman()
	basic, _, why := rt.resolveBasicAttack(c)
	if why != "" {
		t.Fatalf("no basic attack: %s", why)
	}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	var jangan uint32
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			jangan = record.ID
		}
	}
	rt.Fortresses.Occupy(testDivision, jangan, 77)
	camp := monster.Instance{Gid: 9, Ref: monster.MonsterRef{Structure: true, TypeID4: structureKindHeadquarters},
		Nest: monster.NestRow{WorldCode: "INS_FORT_JA", EventStructID: testCampZone}}
	rt.fortressCamps.set(fortressCampKey{testDivision, jangan, testCampZone}, testAttackerGuild)
	// The camp's guild or union refuses (#5328): guild
	// testAttackerGuild+100 stands in the camp guild's union.
	rt.Unions = union.New()
	if _, err := rt.Unions.Join(testDivision, testAttackerGuild, testAttackerGuild+100); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		guild int64
		want  uint16
	}{{testAttackerGuild, structureRefusedOwnHQ}, {testAttackerGuild + 100, structureRefusedOwnHQ}, {testAttackerGuild + 1, 0}, {77, 0}} {
		guild := tc.guild
		c.GuildID = &guild
		if code := rt.structureAttackRefusal(testDivision, c, camp, basic.ID, 0); code != tc.want {
			t.Errorf("guild %d striking the camp = %#x, want %#x", tc.guild, code, tc.want)
		}
	}
}

/*
================
TestSiegeManualReuseDelay

Each manual type runs its own COOLTIME clock (group 0 is per item type
on the v1.188 server, #5326): a used camp manual leaves the barricade
manual usable, and inside a manual's own delay that manual answers the
reuse delay before any siege check and spends nothing; once the delay
ends the next use goes past it.
================
*/
func TestSiegeManualReuseDelay(t *testing.T) {
	rt, c, _, jangan, clock := siegeManualFixture(t)
	// The camp is the attacker's manual, the barricade the holder's: the
	// character raises the camp in an attacking guild, then returns.
	holder, holderGuilds := c.GuildID, rt.Guilds
	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	standBy(rt, c, 300)
	if out := useManual(rt, c, testCampSlot, jangan, testCampZone); itemUseRefused(out) {
		t.Fatalf("the first camp manual was refused: %+v (%s)", out.Frames, out.DiagnosticRefusal)
	}
	c.GuildID, rt.Guilds = holder, holderGuilds
	standBy(rt, c, 180)
	if out := useManual(rt, c, testBarricadeSlot, jangan, testBarricadeZone); itemUseRefused(out) {
		t.Fatalf("a barricade manual inside the camp manual's delay was refused: %+v", out.Frames)
	}
	clock.Advance(testBarricadeCooltimeMs*time.Millisecond - time.Millisecond)
	standBy(rt, c, 500)
	if out := useManual(rt, c, testBarricadeSlot, jangan, testSecondBarricade); itemUseFailureCode(out) != wire.ErrCodeItemReuseDelay ||
		manualStack(c, testBarricadeSlot) != 2 {
		t.Fatalf("a barricade manual inside its own delay answered %+v, stack %d", out.Frames, manualStack(c, testBarricadeSlot))
	}
	clock.Advance(time.Millisecond)
	if out := useManual(rt, c, testBarricadeSlot, jangan, testSecondBarricade); itemUseRefused(out) || manualStack(c, testBarricadeSlot) != 1 {
		t.Fatalf("the barricade manual after its delay answered %+v", out.Frames)
	}
	standBy(rt, c, 400)
	clock.Advance((testCampCooltimeMs-testBarricadeCooltimeMs)*time.Millisecond - time.Millisecond)
	if out := useManual(rt, c, testCampSlot, jangan, testSecondCampZone); itemUseFailureCode(out) != wire.ErrCodeItemReuseDelay ||
		manualStack(c, testCampSlot) != 2 {
		t.Fatalf("a second camp manual inside its 30 minutes answered %+v, stack %d", out.Frames, manualStack(c, testCampSlot))
	}
	clock.Advance(time.Millisecond)
	if out := useManual(rt, c, testCampSlot, jangan, testSecondCampZone); itemUseFailureCode(out) == wire.ErrCodeItemReuseDelay {
		t.Fatalf("the camp manual after its 30 minutes still answered the reuse delay")
	}
}
