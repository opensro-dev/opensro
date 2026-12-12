/*
===========================================================================

guild_pet_return_test.go - Offline operator return and refusal cases.

===========================================================================
*/
package store

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
legacyGuildFixture
================
*/
func legacyGuildFixture(t *testing.T, dir string) (*Store, GuildPetReturn, domain.InventoryRow) {
	t.Helper()
	s := openTest(t, dir, newTestClock())
	c := seededCharacter()
	pet := domain.InventoryRow{Slot: 14, Codename: "ITEM_COS_P_SPOT_RABBIT_SCROLL", RefObjID: 10367, TypeFlags: 4300, StackCount: 1,
		Summon: &domain.CharacterCOS{GID: 7001, RefObjID: 17809, Codename: "COS_P_SPOT_RABBIT", InventorySlot: 14, Container: &domain.COSContainer{Capacity: 112}}}
	for i := range 66 {
		pet.Summon.Container.Rows = append(pet.Summon.Container.Rows, domain.InventoryRow{Slot: int64(i), Codename: "ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_09", StackCount: 1000, RefObjID: 12, CharacterBound: i == 0})
	}
	other := domain.InventoryRow{Slot: 13, Codename: "ITEM_COS_P_RABBIT_SCROLL", RefObjID: 10360, TypeFlags: 4300, StackCount: 1,
		Summon: &domain.CharacterCOS{GID: 7001, RefObjID: 17800, Codename: "COS_P_RABBIT", InventorySlot: 13}}
	c.MissionInventory = []domain.InventoryRow{other, pet}
	if err := s.CreateCharacter(testDivision, "pet-owner", c); err != nil {
		t.Fatal(err)
	}
	id, err := s.Guilds().CreateGuild(testDivision, domain.GuildRecord{Name: "PetGuild", Level: 2}, domain.GuildMemberRecord{CharID: c.ID, JID: uint32(c.ID), Name: c.Name, Grade: domain.GuildLeaderGrade}, c)
	if err != nil {
		t.Fatal(err)
	}
	pet.Slot, pet.Summon.InventorySlot = 4, 4
	_, refusal, err := s.Guilds().TransactGuildStorageAs(testDivision, c.ID, func(next *domain.Character, room *domain.AccountStorage) error {
		next.MissionInventory = next.MissionInventory[:1]
		room.Rows = []domain.InventoryRow{pet, testCubeRow(7)}
		return nil
	})
	if err != nil || refusal.Refused() {
		t.Fatalf("fixture deposit: %v %v", refusal, err)
	}
	q := GuildPetReturn{Division: testDivision, Name: c.Name, Scroll: pet.Codename, CharacterID: c.ID, GuildID: id, Slot: 4}
	if err := s.db.QueryRow("SELECT seq FROM item_ledger WHERE door='guild-storage' AND item=? AND count=-1", q.Scroll).Scan(&q.DepositSeq); err != nil {
		t.Fatal(err)
	}
	return s, q, pet
}

/*
================
TestGuildPetReturn
================
*/
func TestGuildPetReturn(t *testing.T) {
	dir := t.TempDir()
	s, q, pet := legacyGuildFixture(t, dir)
	preview, err := s.ReturnGuildPetOffline(q, "")
	if err != nil || preview.Destination != 14 || preview.Cargo != 66 || len(preview.Confirmation) != 64 {
		t.Fatalf("preview %+v %v", preview, err)
	}
	for _, change := range []func(*GuildPetReturn){
		func(p *GuildPetReturn) { p.CharacterID++ }, func(p *GuildPetReturn) { p.GuildID++ }, func(p *GuildPetReturn) { p.Name += "x" },
		func(p *GuildPetReturn) { p.Slot++ }, func(p *GuildPetReturn) { p.DepositSeq++ }, func(p *GuildPetReturn) { p.Division += "x" },
	} {
		wrong := q
		change(&wrong)
		if _, err := s.ReturnGuildPetOffline(wrong, preview.Confirmation); err == nil {
			t.Errorf("accepted %+v", wrong)
		}
	}
	if _, err := s.ReturnGuildPetOffline(q, "wrong"); err == nil {
		t.Fatal("accepted stale confirmation")
	}
	room := s.guilds[q.Division][q.GuildID].Storage
	cargo := &room.Rows[0].Summon.Container.Rows[0]
	cargo.StackCount--
	if _, err := s.ReturnGuildPetOffline(q, preview.Confirmation); err == nil {
		t.Fatal("moved changed cargo")
	}
	cargo.StackCount++
	// Fail the second write after the bag is staged. Neither side may change.
	if _, err := s.db.Exec("CREATE TRIGGER refuse_pet BEFORE INSERT ON guilds BEGIN SELECT RAISE(ABORT,'forced'); END"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ReturnGuildPetOffline(q, preview.Confirmation); err == nil {
		t.Fatal("expected guild write failure")
	}
	if _, err := s.db.Exec("DROP TRIGGER refuse_pet"); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s = openTest(t, dir, newTestClock())
	if _, err := s.ReturnGuildPetOffline(q, preview.Confirmation); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s = openTest(t, dir, newTestClock())
	defer s.Close()
	if _, err := s.ReturnGuildPetOffline(q, preview.Confirmation); err == nil {
		t.Fatal("replayed return")
	}
	guild, ok := s.Guilds().GuildRecord(q.Division, q.GuildID)
	if !ok || len(guild.Storage.Rows) != 1 || guild.Storage.Rows[0].Slot != 7 {
		t.Fatal("unexpected guild storage")
	}
	c := s.characterByIDLocked(q.Division, q.CharacterID)
	pet.Slot, pet.Summon.InventorySlot = 14, 14
	if len(c.MissionInventory) != 2 || c.MissionInventory[0].Slot != 13 || !reflect.DeepEqual(c.MissionInventory[1], pet) {
		t.Fatal("return changed pet, cargo or existing bag")
	}
	if err := s.checkPetDeposit(q); err == nil {
		t.Fatal("withdrawal missing from ledger")
	}
}

/*
================
TestGuildPetReturnFullBag
================
*/
func TestGuildPetReturnFullBag(t *testing.T) {
	c := &domain.Character{}
	for i := domain.EquipmentSlotEnd; i < int(c.InventoryCapacity()); i++ {
		c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: int64(i), Codename: "other"})
	}
	if _, err := petReturnSlot(c, domain.InventoryRow{Codename: "scroll"}); err == nil {
		t.Fatal("full bag offered an equipment slot")
	}
}

/*
================
TestGuildPetReturnRequiresDormantPet
================
*/
func TestGuildPetReturnRequiresDormantPet(t *testing.T) {
	s, q, pet := legacyGuildFixture(t, t.TempDir())
	defer s.Close()
	for _, change := range []func(*domain.InventoryRow){
		func(r *domain.InventoryRow) { r.CharacterBound = true },
		func(r *domain.InventoryRow) { r.Summon.Summoned = true },
		func(r *domain.InventoryRow) { r.Summon.InventorySlot++ },
		func(r *domain.InventoryRow) { r.Summon.Container = nil },
		func(r *domain.InventoryRow) { r.Summon = nil },
	} {
		row := pet
		row.Summon = domain.CloneCOS(pet.Summon)
		change(&row)
		room := &domain.AccountStorage{Capacity: 32, Rows: []domain.InventoryRow{row}}
		if _, _, err := legacyPetRow(room, q); err == nil {
			t.Fatal("unsafe return admitted")
		}
	}
}
