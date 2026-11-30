/*
===========================================================================

collectionbook_store_test.go - a schema-62 character registers and relogs

#4898. A genuine schema-62 record carries no book. After the offline
upgrade, the ordinary item-use door (the same authority commit every
item use takes) registers the talisman and spends one from the stack;
reopening the store from its file must show both.

===========================================================================
*/
package action

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/collectionbook"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestCollectionBookRegistrationSurvivesSchema62Upgrade

The first store writes the character at the current schema; stamping it
62 and running the offline upgrade makes that same record the genuine
older shape. The use then runs through NewRuntime's authority commit,
and a third open proves the file holds the book bit and the spent item.
================
*/
func TestCollectionBookRegistrationSurvivesSchema62Upgrade(t *testing.T) {
	t.Setenv(monster.EnvCap110Temple, "on")
	dir := t.TempDir()
	ref := &enterworld.ItemRef{
		RefObjID: 9300, Codename: collectionBookTalisman, TypeIDs: collectionBookTypeIDs,
		Country:      3,
		ReqQuadTypes: [4]int64{-1, -1, -1, -1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1}),
	}
	c := testCharacter()
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: 21, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 2,
	})
	first, err := store.Open(dir, store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	if err := first.CreateCharacter(testDivision, "test-account", c); err != nil {
		t.Fatalf("CreateCharacter: %v", err)
	}
	first.Close()

	// Stamp the record as schema 62. The seed has no book, so this is the
	// genuine older shape; the offline upgrade must preserve it.
	db, err := sql.Open("sqlite", filepath.Join(dir, store.DBFileName))
	if err != nil {
		t.Fatalf("open state.db: %v", err)
	}
	var record string
	if err := db.QueryRow("SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID).Scan(&record); err != nil {
		_ = db.Close()
		t.Fatalf("read character record: %v", err)
	}
	if strings.Contains(record, "collectionBook") {
		_ = db.Close()
		t.Fatal("the schema-62 seed already carries a book")
	}
	if _, err := db.Exec("UPDATE meta SET value = '62' WHERE key = 'schemaVersion'"); err != nil {
		_ = db.Close()
		t.Fatalf("stamp schema 62: %v", err)
	}
	if _, err := db.Exec("PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
		_ = db.Close()
		t.Fatalf("checkpoint: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("close state.db: %v", err)
	}
	if _, err := store.UpgradeAuthority(dir, true); err != nil {
		t.Fatalf("UpgradeAuthority: %v", err)
	}

	authority, err := store.Open(dir, store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		t.Fatalf("store.Open after upgrade: %v", err)
	}
	c = authority.Characters().CharactersForDivision(testDivision)[0]
	items := testItems()
	items[ref.Codename] = ref
	deps := &enterworld.Deps{Characters: authority.Characters(), Items: items}
	deps.MutateCharacter = authority.MutateCharacter
	rt := NewRuntime(deps, nil)
	rt.Now = func() time.Time { return time.UnixMilli(1_000_000) }
	body := wire.NewWriter(3).U8(21).U16(ref.TypeFlags()).Payload()
	result := rt.HandleItemUse(testDivision, c, body)
	if len(result.Frames) == 0 || result.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("the talisman use was refused: %+v", result.Frames)
	}
	authority.Close()

	reopened, err := store.Open(dir, store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		t.Fatalf("store.Open for the relog: %v", err)
	}
	t.Cleanup(reopened.Close)
	got := reopened.Characters().CharactersForDivision(testDivision)[0]
	if got.CollectionBook[collectionbook.ThemeToguiRedBlood] != 1 {
		t.Fatalf("book %#x after relog, want theme 1 slot 1", got.CollectionBook)
	}
	stack := int64(-1)
	for _, row := range got.MissionInventory {
		if row.Slot == 21 {
			stack = row.StackCount
		}
	}
	if stack != 1 {
		t.Fatalf("slot 21 stack %d after relog, want 1", stack)
	}
}
