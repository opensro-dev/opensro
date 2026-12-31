/*
===========================================================================

storage_test.go - the account warehouse: sharing, atomicity, durability

===========================================================================
*/
package store

import (
	"errors"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestStorageTransferIsAtomicAndShared
================
*/
func TestStorageTransferIsAtomicAndShared(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	first := seededCharacter()
	second := seededCharacter()
	second.Name = "StoreSib"
	for _, character := range []*domain.Character{first, second} {
		if err := s.CreateCharacter(testDivision, "storage-account", character); err != nil {
			t.Fatal(err)
		}
	}
	empty, err := s.AccountStorage(first)
	if err != nil || empty.Capacity != domain.StorageDefaultCapacity || len(empty.Rows) != 0 || empty.Gold != 0 {
		t.Fatalf("new account warehouse = %+v, %v", empty, err)
	}
	gold := int64(500)
	first.Gold = &gold
	deposit := func(next *domain.Character, storage *domain.AccountStorage) error {
		row := next.MissionInventory[0]
		row.Slot = 4
		storage.Rows = append(storage.Rows, row)
		next.MissionInventory = next.MissionInventory[1:]
		remaining := *next.Gold - 100
		next.Gold = &remaining
		storage.Gold += 100
		return nil
	}
	before := len(first.MissionInventory)

	if _, err := s.TransactStorage(first, func(*domain.Character, *domain.AccountStorage) error {
		return errors.New("refused")
	}); err == nil {
		t.Fatal("accepted a refused transfer")
	}
	s.FailCommits(errors.New("disk failure"))
	if _, err := s.TransactStorage(first, deposit); err == nil {
		t.Fatal("accepted a failed durable commit")
	}
	s.FailCommits(nil)
	if len(first.MissionInventory) != before || *first.Gold != 500 {
		t.Fatalf("a failed transfer changed the character: %d rows, %d gold", len(first.MissionInventory), *first.Gold)
	}

	stored, err := s.TransactStorage(first, deposit)
	if err != nil || len(stored.Rows) != 1 || stored.Gold != 100 || *first.Gold != 400 || len(first.MissionInventory) != before-1 {
		t.Fatalf("deposit = %+v, %v; gold %d", stored, err, *first.Gold)
	}
	shared, err := s.AccountStorage(second)
	if err != nil || len(shared.Rows) != 1 || shared.Gold != 100 {
		t.Fatalf("sibling does not share the warehouse: %+v %v", shared, err)
	}
	if _, err := s.TransactStorage(first, func(next *domain.Character, storage *domain.AccountStorage) error {
		storage.Rows = append(storage.Rows, storage.Rows[0])
		return nil
	}); err == nil {
		t.Fatal("accepted two rows in one slot")
	}

	s.Close()
	reopened := openTest(t, dir, clock)
	for _, character := range reopened.Characters().CharactersForDivision(testDivision) {
		storage, err := reopened.AccountStorage(character)
		if err != nil || len(storage.Rows) != 1 || storage.Rows[0].Slot != 4 || storage.Gold != 100 {
			t.Fatalf("warehouse did not survive reopen: %+v %v", storage, err)
		}
	}
}

/*
================
TestStoragePagesRaiseEveryWarehouse

The shard's pages (Options.StoragePages) reach every reader: an account
warehouse stored at the native 150 opens at 240 and accepts a row in the
new pages, and a level-5 guild warehouse opens at eight pages. A level-3
guild has four.
================
*/
func TestStoragePagesRaiseEveryWarehouse(t *testing.T) {
	t.Parallel()

	s := openTestCommit(t, t.TempDir(), newTestClock(), false)
	owner := seededCharacter()
	if err := s.CreateCharacter(testDivision, "pages-account", owner); err != nil {
		t.Fatal(err)
	}
	// A warehouse persisted at the native size before the setting.
	persisted, err := s.TransactStorage(owner, func(_ *domain.Character, storage *domain.AccountStorage) error {
		storage.Gold = 1
		return nil
	})
	if err != nil || persisted.Capacity != 150 {
		t.Fatalf("native warehouse = %+v, %v", persisted, err)
	}
	s.storagePages = domain.StoragePages{Personal: 8, Guild: 8}
	if room, err := s.AccountStorage(owner); err != nil || room.Capacity != 240 {
		t.Fatalf("raised warehouse read = %+v, %v", room, err)
	}
	room, err := s.TransactStorage(owner, func(next *domain.Character, storage *domain.AccountStorage) error {
		row := next.MissionInventory[0]
		row.Slot = 239
		storage.Rows = append(storage.Rows, row)
		next.MissionInventory = next.MissionInventory[1:]
		return nil
	})
	if err != nil || room.Capacity != 240 {
		t.Fatalf("a row in the eighth page: %+v, %v", room, err)
	}

	for level, want := range map[uint8]int64{3: 120, 5: 240} {
		master := seededCharacter()
		master.Name = "pagesmaster" + string(rune('0'+level))
		if err := s.CreateCharacter(testDivision, "pages-guild-"+master.Name, master); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Guilds().CreateGuild(testDivision, domain.GuildRecord{Name: "Pages" + master.Name[11:], Level: level},
			domain.GuildMemberRecord{CharID: master.ID, JID: uint32(master.ID), Name: master.Name, Grade: 0, PermMask: 0xffffffff}, master); err != nil {
			t.Fatal(err)
		}
		guildRoom, refusal, err := storeGuildDoor{s}.TransactGuildStorageAs(testDivision, master.ID, nil)
		if err != nil || refusal.Refused() || guildRoom.Capacity != want {
			t.Fatalf("level %d guild warehouse = %d (%v, %v), want %d", level, guildRoom.Capacity, refusal, err, want)
		}
	}
}

/*
================
TestBoundOwnerSurvivesReopenAndBlocksDeletion
================
*/
func TestBoundOwnerSurvivesReopenAndBlocksDeletion(t *testing.T) {
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "owner-account", c); err != nil {
		t.Fatal(err)
	}
	_, err := s.TransactStorage(c, func(next *domain.Character, room *domain.AccountStorage) error {
		r := next.MissionInventory[0]
		r.CharacterBound = true
		r.WarehouseOwner = domain.WarehouseOwnerKey(testDivision, c.ID)
		r.Slot = 4
		next.MissionInventory = next.MissionInventory[1:]
		room.Rows = []domain.InventoryRow{r}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	db := openTest(t, dir, clock)
	owner := db.Characters().CharactersForDivision(testDivision)[0]
	room, err := db.AccountStorage(owner)
	if err != nil || owner.ID <= 0 || len(room.Rows) != 1 || room.Rows[0].WarehouseOwner != domain.WarehouseOwnerKey(testDivision, owner.ID) {
		t.Fatal("owner lost", room, err)
	}
	if db.ReserveDeletionResult(owner, "2026-01-01T00:00:00Z") != DeletionHasStorage || owner.DeletePending {
		t.Fatal("would orphan bound item")
	}
	_, err = db.TransactStorage(owner, func(next *domain.Character, room *domain.AccountStorage) error {
		r := room.Rows[0]
		r.WarehouseOwner = ""
		r.Slot = 13
		next.MissionInventory = append(next.MissionInventory, r)
		room.Rows = nil
		return nil
	})
	if err != nil || !db.ReserveCharacterDeletion(owner, "2026-01-01T00:00:00Z") {
		t.Fatal("deletion still blocked after withdrawal", err)
	}
}
