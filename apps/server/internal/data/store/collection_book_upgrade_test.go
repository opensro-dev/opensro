/*
===========================================================================

collection_book_upgrade_test.go - additive Collection Book storage

===========================================================================
*/
package store

import "testing"

/*
================
TestCollectionBookUpgradeAndRestart

A schema-62 record upgrades without losing its row or its book; the
registration then survives a commit and reopening the authority.
================
*/
func TestCollectionBookUpgradeAndRestart(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	book := map[uint32]uint32{1: 0x03, 4: 0x80}
	s.MutateCharacter(c, "collection-book", func() {
		c.CollectionBook = book
	})
	s.Close()
	before := rowRecord(t, dir, "SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID)
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preCollectionBookVersion)
	if _, err := UpgradeAuthority(dir, true); err != nil {
		t.Fatal(err)
	}
	after := rowRecord(t, dir, "SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID)
	if before != after {
		t.Fatal("upgrade rewrote an existing character")
	}
	s = openTest(t, dir, newTestClock())
	got := s.Characters().CharactersForDivision(testDivision)[0].CollectionBook
	if len(got) != len(book) || got[1] != book[1] || got[4] != book[4] {
		t.Fatalf("restarted book %v, want %v", got, book)
	}
}
