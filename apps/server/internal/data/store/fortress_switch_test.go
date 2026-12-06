/*
===========================================================================

fortress_switch_test.go - a switched-off fortress keeps its stored state

One feature switch per fortress (#5322, port-only, not native): a
fortress switched off is not served, but nothing it stored is deleted or
rewritten, and switching it on again restores every field.

===========================================================================
*/
package store

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/fortress"
)

/*
================
fortressSnapshot

Every row the store keeps for a division's fortresses.
================
*/
type fortressSnapshot struct {
	records    []domain.FortressRecord
	requests   []domain.FortressRequestRecord
	structures []domain.FortressStructureRecord
	objects    []domain.FortressSiegeObjectRecord
	forges     []domain.FortressItemForgeRecord
}

/*
================
readFortressSnapshot
================
*/
func readFortressSnapshot(t *testing.T, s *Store) fortressSnapshot {
	t.Helper()
	door := s.Fortresses()
	var snap fortressSnapshot
	var err error
	if snap.records, snap.requests, err = door.FortressState(testDivision); err != nil {
		t.Fatal(err)
	}
	if snap.structures, err = door.FortressStructures(testDivision); err != nil {
		t.Fatal(err)
	}
	if snap.objects, err = door.FortressSiegeObjects(testDivision); err != nil {
		t.Fatal(err)
	}
	if snap.forges, err = door.(domain.FortressItemForgeStore).FortressItemForges(testDivision); err != nil {
		t.Fatal(err)
	}
	return snap
}

/*
================
TestASwitchedOffFortressKeepsItsStoredState

A held fortress with an owner, a temporary holder, a treasury, a tax
rate, staff, battle records, a dungeon count, an application, a
structure's level and HP, a summoned guard and a production order. Its
switch off: the authority restores without error, serves nothing for
it, and its ticks write nothing, so every row survives a restart
unchanged. Its switch on again: every field is back in the authority.
================
*/
func TestASwitchedOffFortressKeepsItsStoredState(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	leader, member := guildTestCharacter("switchmaster"), guildTestCharacter("switchmember")
	for _, c := range []*domain.Character{leader, member} {
		if err := s.CreateCharacter(testDivision, "test-account", c); err != nil {
			t.Fatal(err)
		}
	}
	guildID, _, _ := seedTestGuild(t, s, leader, member)
	door := s.Fortresses()
	held := domain.FortressRecord{FortressID: 1, GuildID: guildID, TempGuildID: guildID + 1, StaffFlags: 5,
		TaxRate: 12, TaxGold: 345678, CreatedDungeonCount: 2, CreatedDungeonStampMs: 1700000000000,
		BattleRecords: []domain.FortressBattleRecord{{CharacterID: leader.ID, Kills: 9, Deaths: 1, Rank: 2, RankAtMs: 1700000000001}}}
	if err := door.SaveFortress(testDivision, held); err != nil {
		t.Fatal(err)
	}
	if err := door.SaveFortressRequest(testDivision, domain.FortressRequestRecord{FortressID: 1, GuildID: guildID + 2}, true); err != nil {
		t.Fatal(err)
	}
	structure := domain.FortressStructureRecord{FortressID: 1, EventStructID: 84, RefObjID: 4321, OwnerGuildID: guildID, HP: 77777, State: 1, MadeAtMs: 1700000000002}
	if err := door.SaveFortressStructure(testDivision, structure, true); err != nil {
		t.Fatal(err)
	}
	guard := domain.FortressSiegeObjectRecord{FortressID: 1, GID: 4242, Codename: "COS_GUARD_TEST", GuildID: guildID, RegionID: 0x62aa, X: 130, Y: 20, Z: 100}
	if err := door.SaveFortressSiegeObject(testDivision, guard, true); err != nil {
		t.Fatal(err)
	}
	order := domain.FortressItemForgeRecord{FortressID: 1, ItemRefID: 19569, Count: 3, StartedAtMs: 1700000000000, EndsAtMs: 1700000600000}
	if err := door.(domain.FortressItemForgeStore).SaveFortressItemForge(testDivision, order, true); err != nil {
		t.Fatal(err)
	}
	before := readFortressSnapshot(t, s)

	off := fortress.New([]fortress.Catalog{{ID: 1, CodeName: "FORTRESS_JANGAN", Off: true}})
	if err := off.Restore(testDivision, s.Fortresses()); err != nil {
		t.Fatalf("switched off: restore %v", err)
	}
	if _, served := off.Get(testDivision, 1); served || off.Serves() || len(off.Records(testDivision)) != 0 {
		t.Fatal("a switched-off fortress is served")
	}
	off.Advance(1700000900000)
	off.AdvanceItemForges(1700000900000)
	s.Close()
	s = openTest(t, dir, newTestClock())
	if after := readFortressSnapshot(t, s); !reflect.DeepEqual(after, before) {
		t.Fatalf("switched off: stored rows changed\nbefore %+v\nafter  %+v", before, after)
	}

	on := fortress.New([]fortress.Catalog{{ID: 1, CodeName: "FORTRESS_JANGAN"}})
	if err := on.Restore(testDivision, s.Fortresses()); err != nil {
		t.Fatal(err)
	}
	record, ok := on.Get(testDivision, 1)
	if !ok || record.GuildID != held.GuildID || record.TempGuildID != held.TempGuildID || record.StaffFlags != held.StaffFlags ||
		record.TaxRate != held.TaxRate || record.TaxGold != held.TaxGold || record.CreatedDungeonCount != held.CreatedDungeonCount ||
		record.CreatedDungeonStampMs != held.CreatedDungeonStampMs || record.Applicants[guildID+2] != fortress.RequestAttack ||
		len(record.Applicants) != 1 {
		t.Fatalf("switched on: record %+v", record)
	}
	if battle, ok := on.BattleRecord(testDivision, 1, leader.ID); !ok || battle != held.BattleRecords[0] {
		t.Fatalf("switched on: battle record %+v", battle)
	}
	if _, forge, present, ok := on.ItemForge(testDivision, 1, func(ref uint32) bool { return ref == order.ItemRefID }); !ok || !present || forge != order {
		t.Fatalf("switched on: production %+v present %v", forge, present)
	}
	if after := readFortressSnapshot(t, s); !reflect.DeepEqual(after, before) {
		t.Fatalf("switched on: stored rows changed\nbefore %+v\nafter  %+v", before, after)
	}
}
