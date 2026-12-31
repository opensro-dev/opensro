/*
===========================================================================

writer_lock_test.go - a save holds the writer's place from its first read

A save that reads a row before it writes one used to start as a reader. The
WAL reset or a backup that held the write lock at that moment made SQLite
refuse the save at once, without the handle's busy wait, and the player's
storage move failed.

===========================================================================
*/

package store

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

// How long the lock holder watches for a save that gives up early. A save
// that waits passes whatever this is; only a refused one ends inside it.
const refusedSaveWatch = 200 * time.Millisecond

/*
================
TestStorageMoveWaitsForAnotherWriter

Both ways a store opens its database: a new file and an existing one.
================
*/
func TestStorageMoveWaitsForAnotherWriter(t *testing.T) {
	dir := t.TempDir()
	first := openTest(t, dir, newTestClock())
	c := &domain.Character{Name: "mover"}
	if err := first.CreateCharacter(testDivision, "mover-account", c); err != nil {
		t.Fatal(err)
	}
	t.Run("new database", func(t *testing.T) { storageMoveBesideAWriter(t, first, c) })
	first.Close()
	again := openTest(t, dir, newTestClock())
	var kept *domain.Character
	again.ReadCharacters(testDivision, func(characters []*domain.Character) { kept = characters[0] })
	t.Run("existing database", func(t *testing.T) { storageMoveBesideAWriter(t, again, kept) })
}

/*
================
storageMoveBesideAWriter
================
*/
func storageMoveBesideAWriter(t *testing.T, s *Store, c *domain.Character) {
	t.Helper()
	s.syncDBLocked()
	other, err := connectDB(s.dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	if _, err := other.Exec("BEGIN IMMEDIATE"); err != nil {
		t.Fatal(err)
	}
	moved := make(chan error, 1)
	go func() {
		_, err := s.TransactStorage(c, func(_ *domain.Character, storage *domain.AccountStorage) error {
			storage.Gold++
			return nil
		})
		moved <- err
	}()
	select {
	case err := <-moved:
		t.Fatalf("the move ended while another writer held the database: %v", err)
	case <-time.After(refusedSaveWatch):
	}
	if _, err := other.Exec("COMMIT"); err != nil {
		t.Fatal(err)
	}
	if err := <-moved; err != nil {
		t.Fatalf("the move failed after the other writer finished: %v", err)
	}
}
