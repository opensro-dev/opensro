/*
===========================================================================

fortress_settle_test.go - the native capture and war-end settlement

A capture drops every settled structure one upgrade level (level 1
stays) at full hit points, a held fortress keeps its structures'
level and damage at the war's end, and a fortress that changed
hands starts again at base level. Barricades and camps go at both
ends, destroyed barricades free their zone, destroyed camps return
to their empty site, and the old holder's siege objects are swept
from the world and from storage - all of them at a capture or a
changed hands, flags and tablet monsters only at a held end.
===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// The settle fixture's structure references (synthetic; this file only).
	settleStoneRef     uint32 = 31001 // fort stone, level 1
	settleTower1Ref    uint32 = 31002 // guard tower, level 1
	settleTower2Ref    uint32 = 31003 // guard tower, level 2
	settleGateRef      uint32 = 31004 // gate, level 1
	settleBarricadeRef uint32 = 31005 // barricade
	settleCampRef      uint32 = 31006 // camp (headquarters)

	// The settle fixture's siege-object references.
	settleGuardRef  uint32 = 31007 // guard (TID4 4 in the guard band)
	settleFlagRef   uint32 = 31008 // flag (TID4 2 in the guard band)
	settleTabletRef uint32 = 31009 // tablet monster

	// The settle fixture's event zones.
	settleStoneZone     uint32 = 84
	settleTowerZone     uint32 = 85
	settleGateZone      uint32 = 86
	settleBarricadeZone uint32 = 87
	settleCampZone      uint32 = 88

	// The settle fixture's siege-object codenames.
	settleGuardCodename  = "SETTLE_GUARD"
	settleFlagCodename   = "SETTLE_FLAG"
	settleTabletCodename = "SETTLE_TABLET"
)

/*
================
settleFixture

A Jangan fortress world with a stone, a two-level guard tower, a
gate, a standing barricade and a vacant camp site, the fixture
character inside it in guild 77, and a fake structure store. The
tower's upgrade chain is the fixture's own table row.
================
*/
func settleFixture(t *testing.T) (*Runtime, *enterworld.Character, *structureRowStore, uint32, *fakeClock) {
	t.Helper()
	template := monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{
			settleStoneRef:     {RefObjID: settleStoneRef, Codename: "SETTLE_STONE_L1", MaxHP: 900, ScaleDenom: 100, Structure: true, TypeID4: structureKindFortStone},
			settleTower1Ref:    {RefObjID: settleTower1Ref, Codename: "SETTLE_TOWER_L1", MaxHP: 500, ScaleDenom: 100, Structure: true, TypeID4: structureKindGuardTower},
			settleTower2Ref:    {RefObjID: settleTower2Ref, Codename: "SETTLE_TOWER_L2", MaxHP: 800, ScaleDenom: 100, Structure: true, TypeID4: structureKindGuardTower},
			settleGateRef:      {RefObjID: settleGateRef, Codename: "SETTLE_GATE_L1", MaxHP: 2000, ScaleDenom: 100, Structure: true, TypeID4: structureKindGate},
			settleBarricadeRef: {RefObjID: settleBarricadeRef, Codename: "SETTLE_BARRICADE", MaxHP: 800, ScaleDenom: 100, Structure: true, TypeID4: structureKindBarricade},
			settleCampRef:      {RefObjID: settleCampRef, Codename: "SETTLE_CAMP_L1", MaxHP: 400, ScaleDenom: 100, Structure: true, TypeID4: structureKindHeadquarters},
			settleGuardRef:     {RefObjID: settleGuardRef, Codename: settleGuardCodename, MaxHP: 830, ScaleDenom: 100, TidWord: testGuardTidWord, TypeID4: testGuardTypeID4},
			settleFlagRef:      {RefObjID: settleFlagRef, Codename: settleFlagCodename, MaxHP: 17000, ScaleDenom: 100, TidWord: testGuardTidWord, TypeID4: monster.SiegeFlagTID4},
			settleTabletRef:    {RefObjID: settleTabletRef, Codename: settleTabletCodename, MaxHP: 5000, ScaleDenom: 100, TypeID4: 3},
		},
		[]monster.NestRow{
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: settleStoneRef, RegionID: 0x62aa, X: 100, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, EventStructID: settleStoneZone},
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: settleTower1Ref, RegionID: 0x62aa, X: 140, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, EventStructID: settleTowerZone},
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: settleGateRef, RegionID: 0x62aa, X: 180, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, EventStructID: settleGateZone},
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: settleBarricadeRef, RegionID: 0x62aa, X: 220, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, EventStructID: settleBarricadeZone},
			{WorldCode: "INS_FORT_JA", SpawnPoint: monster.SpawnPoint{RefObjID: settleCampRef, RegionID: 0x62aa, X: 260, Y: 20, Z: 100}, PolicyPinned: true, MaxCount: 1, EventStructID: settleCampZone, StartVacant: true},
		},
	)
	rt, c, clock := fortressFixtureWithPopulation(t, testFieldFortGate, template)
	rt.PushCharacterFrames = func(_, _ string, _ []wire.Frame) {}
	rt.PushDivisionPeerFrames = func(_, _ string, _ []wire.Frame) {}
	store := &structureRowStore{rows: map[uint32]domain.FortressStructureRecord{}, objects: map[siegeObjectKey]domain.FortressSiegeObjectRecord{}}
	rt.FortressStore = store
	rt.structureUpgrades = structureUpgradeTable{"SETTLE_TOWER_L1": {"SETTLE_TOWER_L2", "", "", ""}}
	guild := int64(77)
	c.GuildID = &guild
	enterFortress(t, rt, c)
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	jangan := uint32(0)
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			jangan = record.ID
		}
	}
	if jangan == 0 {
		t.Fatal("the fixture holds no Jangan fortress")
	}
	return rt, c, store, jangan, clock
}

/*
================
settleStructureAt

The structure standing on a zone of the fixture's fortress world, or
the test fails.
================
*/
func settleStructureAt(t *testing.T, rt *Runtime, zone uint32) monster.Instance {
	t.Helper()
	row, stands := rt.structureOnZone(testDivision, instance.Pack(2, 1), zone)
	if !stands {
		t.Fatalf("no structure stands on zone %d", zone)
	}
	return row
}

/*
================
settleDamage

A non-fatal hit on a standing structure, credited to c.
================
*/
func settleDamage(t *testing.T, rt *Runtime, c *enterworld.Character, row monster.Instance, damage uint32) {
	t.Helper()
	results, ok := rt.Monsters.ApplyDamageBatch(testDivision, []simulation.MonsterDamagePlan{{
		GID: row.Gid, ExpectedHP: row.CurrentHP, Damage: damage, CreditGID: enterworld.ObjectIDForCharacter(c),
	}})
	if !ok || len(results) != 1 || results[0].Fatal {
		t.Fatalf("the hit on structure %d was refused", row.Ref.RefObjID)
	}
}

/*
================
raiseSettleObject

One siege object of a kind raised for a guild at the fixture point,
and stored the way a real raise stores it.
================
*/
func raiseSettleObject(t *testing.T, rt *Runtime, c *enterworld.Character, codename string, fortressID uint32, guild int64) uint32 {
	t.Helper()
	gid, landed := rt.SpawnQuestMonsterGID(testDivision, c, simulation.QuestMonsterSpawn{
		Codename: codename, Position: simulation.Spawn{RegionID: 0x62aa, X: 130, Y: 20, Z: 100}, FixedPosition: true, SiegeGuildID: uint32(guild),
	})
	if !landed {
		t.Fatalf("%s did not land", codename)
	}
	rt.storeSiegeObject(testDivision, domain.FortressSiegeObjectRecord{
		FortressID: fortressID, GID: gid, Codename: codename, GuildID: guild, RegionID: 0x62aa, X: 130, Y: 20, Z: 100,
	})
	return gid
}

/*
================
raiseSettleCamp

A camp standing on the fixture's camp site for a guild, ledger and
zone owner set the way the camp manual sets them.
================
*/
func raiseSettleCamp(t *testing.T, rt *Runtime, fortressID uint32, guild int64, nowMs int64) {
	t.Helper()
	if !rt.Monsters.SetStructureOccupant(testDivision, instance.Pack(2, 1), settleCampZone, settleCampRef, nowMs) {
		t.Fatal("the camp did not rise")
	}
	rt.fortressCamps.set(fortressCampKey{testDivision, fortressID, settleCampZone}, guild)
	rt.Monsters.SetStructureOwner(testDivision, instance.Pack(2, 1), settleCampZone, uint32(guild), rt.guildName(testDivision, guild))
}

/*
================
assertCampReset

The camp site is empty again: no ledger guild, nothing standing.
================
*/
func assertCampReset(t *testing.T, rt *Runtime, fortressID uint32) {
	t.Helper()
	if owner := rt.fortressCamps.owner(fortressCampKey{testDivision, fortressID, settleCampZone}); owner != 0 {
		t.Fatalf("the camp's ledger still names guild %d", owner)
	}
	if _, stands := rt.structureOnZone(testDivision, instance.Pack(2, 1), settleCampZone); stands {
		t.Fatal("the camp still stands")
	}
}

/*
================
assertSiegeObjectsGone

No siege object stands in the fortress world and none is stored.
================
*/
func assertSiegeObjectsGone(t *testing.T, rt *Runtime) {
	t.Helper()
	if rows := rt.Monsters.WorldSiegeObjects(testDivision, instance.Pack(2, 1)); len(rows) != 0 {
		t.Fatalf("%d siege objects still stand", len(rows))
	}
	if rows := storedSiegeRows(t, rt); len(rows) != 0 {
		t.Fatalf("stored siege rows remain: %+v", rows)
	}
}

/*
================
assertBarricadeGone

No barricade stands in the fortress world and its zone is free.
================
*/
func assertBarricadeGone(t *testing.T, rt *Runtime) {
	t.Helper()
	if _, stands := rt.structureOnZone(testDivision, instance.Pack(2, 1), settleBarricadeZone); stands {
		t.Fatal("the barricade still stands")
	}
	for _, row := range rt.Monsters.WorldStructures(testDivision, instance.Pack(2, 1)) {
		if row.Ref.TypeID4 == structureKindBarricade {
			t.Fatal("a barricade still stands")
		}
	}
	if _, occupied, found := rt.Monsters.StructureZone(testDivision, instance.Pack(2, 1), settleBarricadeZone); !found || occupied {
		t.Fatal("the barricade's zone is not free")
	}
}

/*
================
TestCaptureDropsEveryStructureOneLevel

The stone falls to guild 77's c: the level-2 tower comes back at
level 1 at full hit points, the level-1 gate is whole again, the
barricade and the camp are gone, and none of the old holder's
guards, flags or tablet monsters remains, standing or stored.
================
*/
func TestCaptureDropsEveryStructureOneLevel(t *testing.T) {
	rt, c, store, jangan, clock := settleFixture(t)
	now := clock.NowMs()
	rt.Fortresses.Occupy(testDivision, jangan, 7)
	rt.FortressWarChanged(testDivision, now, true)
	if !rt.Monsters.SetStructureOccupant(testDivision, instance.Pack(2, 1), settleTowerZone, settleTower2Ref, now) {
		t.Fatal("the tower did not rise to level 2")
	}
	settleDamage(t, rt, c, settleStructureAt(t, rt, settleTowerZone), 300)
	settleDamage(t, rt, c, settleStructureAt(t, rt, settleGateZone), 1900)
	raiseSettleCamp(t, rt, jangan, 99, now)
	raiseSettleObject(t, rt, c, settleGuardCodename, jangan, 7)
	raiseSettleObject(t, rt, c, settleFlagCodename, jangan, 7)
	raiseSettleObject(t, rt, c, settleTabletCodename, jangan, 7)

	killStructure(t, rt, c, structureKindFortStone, now+1000)

	record, _ := rt.Fortresses.Get(testDivision, jangan)
	if record.Holder() != 77 {
		t.Fatalf("the fortress is held by %d, want 77", record.Holder())
	}
	if row := settleStructureAt(t, rt, settleTowerZone); row.Ref.RefObjID != settleTower1Ref || row.CurrentHP != 500 {
		t.Fatalf("the tower settled to ref %d at %d HP, want level 1 ref %d at its full 500",
			row.Ref.RefObjID, row.CurrentHP, settleTower1Ref)
	}
	if row := settleStructureAt(t, rt, settleGateZone); row.Ref.RefObjID != settleGateRef || row.CurrentHP != 2000 {
		t.Fatalf("the gate settled to ref %d at %d HP, want level 1 at its full 2000", row.Ref.RefObjID, row.CurrentHP)
	}
	if row := settleStructureAt(t, rt, settleStoneZone); row.Ref.RefObjID != settleStoneRef || row.CurrentHP != 900 {
		t.Fatalf("the stone settled to ref %d at %d HP, want its full 900", row.Ref.RefObjID, row.CurrentHP)
	}
	if row := store.rows[settleTowerZone]; row.RefObjID != settleTower1Ref || row.OwnerGuildID != 77 || row.HP != 500 {
		t.Fatalf("the tower's stored row is %+v, want level 1 under guild 77 at 500", row)
	}
	assertBarricadeGone(t, rt)
	assertCampReset(t, rt, jangan)
	assertSiegeObjectsGone(t, rt)
}

/*
================
TestHeldWarEndKeepsLevelAndHitPoints

The owner keeps its fortress through the war: the damaged level-2
tower and gate keep their level and their hit points, the barricade
and the camp go, and of the siege objects only the flags and tablet
monsters are gone - the guard stands and stays stored.
================
*/
func TestHeldWarEndKeepsLevelAndHitPoints(t *testing.T) {
	rt, c, _, jangan, clock := settleFixture(t)
	now := clock.NowMs()
	rt.Fortresses.Occupy(testDivision, jangan, 77)
	if !rt.Monsters.SetStructureOccupant(testDivision, instance.Pack(2, 1), settleTowerZone, settleTower2Ref, now) {
		t.Fatal("the tower did not rise to level 2")
	}
	settleDamage(t, rt, c, settleStructureAt(t, rt, settleTowerZone), 300)
	settleDamage(t, rt, c, settleStructureAt(t, rt, settleGateZone), 1889)
	raiseSettleCamp(t, rt, jangan, 99, now)
	guard := raiseSettleObject(t, rt, c, settleGuardCodename, jangan, 77)
	raiseSettleObject(t, rt, c, settleFlagCodename, jangan, 77)
	raiseSettleObject(t, rt, c, settleTabletCodename, jangan, 77)

	rt.finishFortressWar(testDivision, now+2000)

	if row := settleStructureAt(t, rt, settleTowerZone); row.Ref.RefObjID != settleTower2Ref || row.CurrentHP != 500 {
		t.Fatalf("the tower is ref %d at %d HP, want level 2 at its kept 500", row.Ref.RefObjID, row.CurrentHP)
	}
	if row := settleStructureAt(t, rt, settleGateZone); row.Ref.RefObjID != settleGateRef || row.CurrentHP != 111 {
		t.Fatalf("the gate is ref %d at %d HP, want its kept 111", row.Ref.RefObjID, row.CurrentHP)
	}
	if _, stands := rt.Monsters.Get(testDivision, guard); !stands {
		t.Fatal("the guard fell at the held fortress's war end")
	}
	rows := storedSiegeRows(t, rt)
	if len(rows) != 1 || rows[0].Codename != settleGuardCodename {
		t.Fatalf("stored siege rows after the held war end: %+v, want the guard's alone", rows)
	}
	assertBarricadeGone(t, rt)
	assertCampReset(t, rt, jangan)
}

/*
================
TestChangedWarEndStartsAtBaseLevel

Guild 9 holds the fortress at the war's end: the structures start
again at base level at full hit points under guild 9, and every
siege object is gone, guards included.
================
*/
func TestChangedWarEndStartsAtBaseLevel(t *testing.T) {
	rt, c, store, jangan, clock := settleFixture(t)
	now := clock.NowMs()
	rt.Fortresses.Occupy(testDivision, jangan, 7)
	if !rt.Fortresses.Capture(testDivision, jangan, 9, now) {
		t.Fatal("the capture did not stand")
	}
	if !rt.Monsters.SetStructureOccupant(testDivision, instance.Pack(2, 1), settleTowerZone, settleTower2Ref, now) {
		t.Fatal("the tower did not rise to level 2")
	}
	settleDamage(t, rt, c, settleStructureAt(t, rt, settleTowerZone), 300)
	raiseSettleCamp(t, rt, jangan, 99, now)
	raiseSettleObject(t, rt, c, settleGuardCodename, jangan, 7)
	raiseSettleObject(t, rt, c, settleFlagCodename, jangan, 7)
	raiseSettleObject(t, rt, c, settleTabletCodename, jangan, 7)

	rt.finishFortressWar(testDivision, now+2000)

	record, _ := rt.Fortresses.Get(testDivision, jangan)
	if record.GuildID != 9 {
		t.Fatalf("the fortress is owned by %d, want 9", record.GuildID)
	}
	if row := settleStructureAt(t, rt, settleTowerZone); row.Ref.RefObjID != settleTower1Ref || row.CurrentHP != 500 {
		t.Fatalf("the tower is ref %d at %d HP, want base level at its full 500", row.Ref.RefObjID, row.CurrentHP)
	}
	if row := settleStructureAt(t, rt, settleGateZone); row.Ref.RefObjID != settleGateRef || row.CurrentHP != 2000 {
		t.Fatalf("the gate is ref %d at %d HP, want base level at its full 2000", row.Ref.RefObjID, row.CurrentHP)
	}
	if row := store.rows[settleTowerZone]; row.RefObjID != settleTower1Ref || row.OwnerGuildID != 9 {
		t.Fatalf("the tower's stored row is %+v, want base level under guild 9", row)
	}
	assertBarricadeGone(t, rt)
	assertCampReset(t, rt, jangan)
	assertSiegeObjectsGone(t, rt)
}

/*
================
TestDestroyedBarricadeFreesItsZone

A barricade destroyed during the war is removed for good: no
destroyed row remains and its zone is free to build on again.
================
*/
func TestDestroyedBarricadeFreesItsZone(t *testing.T) {
	rt, c, _, jangan, clock := settleFixture(t)
	now := clock.NowMs()
	rt.Fortresses.Occupy(testDivision, jangan, 77)

	killStructure(t, rt, c, structureKindBarricade, now)

	assertBarricadeGone(t, rt)
	if !rt.Monsters.SetStructureOccupant(testDivision, instance.Pack(2, 1), settleBarricadeZone, settleBarricadeRef, now) {
		t.Fatal("the freed zone refuses a new barricade")
	}
}

/*
================
TestDestroyedCampReturnsToItsEmptySite

A camp destroyed during the war is re-queued as its empty site: the
ledger names no guild, nothing stands there, and the guild may
build again at once.
================
*/
func TestDestroyedCampReturnsToItsEmptySite(t *testing.T) {
	rt, c, _, jangan, clock := settleFixture(t)
	now := clock.NowMs()
	rt.Fortresses.Occupy(testDivision, jangan, 77)
	raiseSettleCamp(t, rt, jangan, 99, now)

	killStructure(t, rt, c, structureKindHeadquarters, now)

	assertCampReset(t, rt, jangan)
	raiseSettleCamp(t, rt, jangan, 99, now)
	if row := settleStructureAt(t, rt, settleCampZone); row.Ref.RefObjID != settleCampRef {
		t.Fatalf("the rebuilt camp is ref %d, want %d", row.Ref.RefObjID, settleCampRef)
	}
}
