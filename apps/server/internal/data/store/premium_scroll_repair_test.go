/*
===========================================================================

premium_scroll_repair_test.go - held Premium Mall pet scrolls become
their plain twins in the offline upgrade

#4800: the import no longer stages the ITEM_PRE_COS_P_* scrolls, and
copies players already hold are converted, never dropped. A current
store holding them upgrades (behind its backup) with every copy
rewritten and everything else untouched; a clean store is already
current.

===========================================================================
*/
package store

import (
	"errors"
	"os"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
premiumScrollRow
================
*/
func premiumScrollRow(slot int64, refObjID uint32, codename string) domain.InventoryRow {
	return domain.InventoryRow{
		Slot: slot, RefObjID: refObjID, Codename: codename,
		TypeFlags: 0x00C0, VarianceBits: "0", Durability: 1, StackCount: 1,
	}
}

/*
================
seedPremiumScrolls

One held Premium Mall scroll in each place the live count found one
(#4800: an account warehouse, a character's bag, a guild warehouse),
plus one on the ground and one in a deleted character's bag.
================
*/
func seedPremiumScrolls(t *testing.T, s *Store) (*domain.Character, int64) {
	t.Helper()
	character := seededCharacter()
	character.MissionInventory = append(character.MissionInventory,
		premiumScrollRow(20, 35567, "ITEM_PRE_COS_P_GHOST_SCROLL"))
	character.ActiveCOS = &domain.CharacterCOS{
		GID: 900001, Codename: "COS_P_WOLF",
		Container: &domain.COSContainer{Capacity: 2, Rows: []domain.InventoryRow{
			premiumScrollRow(0, 50325, "ITEM_PRE_COS_P_MANGRANG_SCROLL"),
		}},
	}
	if err := s.CreateCharacter(testDivision, "account", character); err != nil {
		t.Fatal(err)
	}
	storage, err := encodeRecordFields(domain.AccountStorage{
		Capacity: 100,
		Rows:     []domain.InventoryRow{premiumScrollRow(0, 50331, "ITEM_PRE_COS_P_TOGUIDOL_SCROLL")},
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.syncDBLocked().Exec(
		"INSERT INTO account_storage (account_id, record) VALUES (?, ?)", "account", string(storage)); err != nil {
		t.Fatal(err)
	}
	guildID, err := s.Guilds().CreateGuild(testDivision, domain.GuildRecord{Name: "ScrollKeep"},
		domain.GuildMemberRecord{
			CharID: character.ID, JID: uint32(100000 + character.ID), Name: character.Name,
			Grade: 0, Level: 10, DonatedGP: 900, PermMask: 0xffffffff, GrantName: "Leader", RefObjID: 1907,
		}, character)
	if err != nil {
		t.Fatal(err)
	}
	// The held scroll sits in the guild warehouse.
	var guildRecord string
	if err := s.syncDBLocked().QueryRow(
		"SELECT record FROM guilds WHERE division = ? AND guild_id = ?", testDivision, guildID).Scan(&guildRecord); err != nil {
		t.Fatal(err)
	}
	guild := domain.GuildRecord{}
	unknown, err := decodeRecordFields([]byte(guildRecord), &guild)
	if err != nil {
		t.Fatal(err)
	}
	guild.Storage = &domain.AccountStorage{Rows: []domain.InventoryRow{premiumScrollRow(0, 50329, "ITEM_PRE_COS_P_TOGUI_SCROLL")}}
	guildEncoded, err := encodeRecordFields(guild, unknown)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.syncDBLocked().Exec(
		"UPDATE guilds SET record = ? WHERE division = ? AND guild_id = ?", string(guildEncoded), testDivision, guildID); err != nil {
		t.Fatal(err)
	}
	ground, err := encodeRecordFields(domain.GroundItemRecord{
		Gid: 300077, RefObjID: 50327, Codename: "ITEM_PRE_COS_P_MOVOI_SCROLL",
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.syncDBLocked().Exec(
		"INSERT INTO ground_items (division, gid, record) VALUES (?, 300077, ?)", testDivision, string(ground)); err != nil {
		t.Fatal(err)
	}
	deleted, err := encodeRecordFields(domain.Character{
		MissionInventory: []domain.InventoryRow{premiumScrollRow(0, 35567, "ITEM_PRE_COS_P_GHOST_SCROLL")},
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.syncDBLocked().Exec(
		"INSERT INTO deleted_characters (division, seq, record) VALUES (?, 1, ?)", testDivision, string(deleted)); err != nil {
		t.Fatal(err)
	}
	return character, guildID
}

/*
================
recordInto

Reads one record column back and decodes it.
================
*/
func recordInto(t *testing.T, s *Store, query string, dst any, args ...any) {
	t.Helper()
	var record string
	if err := s.syncDBLocked().QueryRow(query, args...).Scan(&record); err != nil {
		t.Fatal(err)
	}
	if _, err := decodeRecordFields([]byte(record), dst); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestPremiumScrollRepairConvertsHeldCopies
================
*/
func TestPremiumScrollRepairConvertsHeldCopies(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	character, guildID := seedPremiumScrolls(t, s)
	s.Close()

	backup, err := UpgradeAuthority(dir, true)
	if err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	if _, err := os.Stat(backup); err != nil {
		t.Fatalf("retained backup: %v", err)
	}

	reopened := openTest(t, dir, newTestClock())
	var after domain.Character
	recordInto(t, reopened, "SELECT record FROM characters WHERE division = ? AND id = ?", &after, testDivision, character.ID)
	bag := after.MissionInventory[len(after.MissionInventory)-1]
	if bag.Codename != "ITEM_COS_P_GHOST_SCROLL" || bag.RefObjID != 33727 {
		t.Fatalf("bag scroll after upgrade: %+v", bag)
	}
	if after.MissionInventory[0].Codename != "ITEM_EU_SWORD_01_A" || after.MissionInventory[0].RefObjID != 3117 {
		t.Fatalf("an unrelated row was rewritten: %+v", after.MissionInventory[0])
	}
	nested := after.ActiveCOS.Container.Rows[0]
	if nested.Codename != "ITEM_COS_P_MANGRANG_SCROLL" || nested.RefObjID != 41844 {
		t.Fatalf("companion bag scroll after upgrade: %+v", nested)
	}
	var storage domain.AccountStorage
	recordInto(t, reopened, "SELECT record FROM account_storage WHERE account_id = ?", &storage, "account")
	if storage.Rows[0].Codename != "ITEM_COS_P_TOGUIDOL_SCROLL" || storage.Rows[0].RefObjID != 41847 {
		t.Fatalf("warehouse scroll after upgrade: %+v", storage.Rows[0])
	}
	var guild domain.GuildRecord
	recordInto(t, reopened, "SELECT record FROM guilds WHERE division = ? AND guild_id = ?", &guild, testDivision, guildID)
	if guild.Storage.Rows[0].Codename != "ITEM_COS_P_TOGUI_SCROLL" || guild.Storage.Rows[0].RefObjID != 41846 {
		t.Fatalf("guild warehouse scroll after upgrade: %+v", guild.Storage.Rows[0])
	}
	var ground domain.GroundItemRecord
	recordInto(t, reopened, "SELECT record FROM ground_items WHERE division = ? AND gid = ?", &ground, testDivision, 300077)
	if ground.Codename != "ITEM_COS_P_MOVOI_SCROLL" || ground.RefObjID != 41845 {
		t.Fatalf("ground scroll after upgrade: %+v", ground)
	}
	var deleted domain.Character
	recordInto(t, reopened, "SELECT record FROM deleted_characters WHERE division = ? AND seq = ?", &deleted, testDivision, 1)
	if deleted.MissionInventory[0].Codename != "ITEM_COS_P_GHOST_SCROLL" || deleted.MissionInventory[0].RefObjID != 33727 {
		t.Fatalf("deleted character scroll after upgrade: %+v", deleted.MissionInventory[0])
	}
	reopened.Close()

	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
}

/*
================
TestPremiumScrollRepairLeavesACleanStoreAlone
================
*/
func TestPremiumScrollRepairLeavesACleanStoreAlone(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	if err := s.CreateCharacter(testDivision, "account", seededCharacter()); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("clean store upgrade = %v, want ErrAuthorityCurrent", err)
	}
}
