/*
===========================================================================

commit_batch_test.go - the statements kept between commits

The commits run on statements compiled once for the database handle
(commit_batch.go). These tests take a set through what a store meets: the
same texts again, a batch that fails on a bad row or a bad text, and a
new handle.

===========================================================================
*/

package store

import (
	"database/sql"
	"path/filepath"
	"testing"
	"time"
)

const (
	batchTestTable  = "CREATE TABLE counted (id INTEGER PRIMARY KEY, n INTEGER NOT NULL)"
	batchTestInsert = "INSERT INTO counted (id, n) VALUES (?, ?)"
	batchTestDelete = "DELETE FROM counted WHERE id = ?"
)

/*
================
openBatchTestDB

A fresh database with the test's table, opened as the store opens its own.
================
*/
func openBatchTestDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := openDB(filepath.Join(t.TempDir(), "batch.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if _, err := db.Exec(batchTestTable); err != nil {
		t.Fatal(err)
	}
	return db
}

/*
================
TestCommitStatementsOutliveTheirCommit

Commit after commit on one set, each text compiled once. A batch that
fails, by a row the table refuses or a text SQLite cannot compile, leaves
nothing on disk and the set in order; a new handle compiles its own.
================
*/
func TestCommitStatementsOutliveTheirCommit(t *testing.T) {
	t.Parallel()
	statements := &commitStatements{}
	run := func(db *sql.DB, build func(b *commitBatch)) error {
		batch := &commitBatch{}
		build(batch)
		_, _, err := batch.apply(batchApply{db: db, statements: statements, now: time.Now})
		return err
	}
	insert := func(b *commitBatch, id int) { _, _ = b.Exec(batchTestInsert, id, id) }
	rows := func(db *sql.DB) (count int) {
		t.Helper()
		if err := db.QueryRow("SELECT count(*) FROM counted").Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}

	first := openBatchTestDB(t)
	for id := range 3 {
		if err := run(first, func(b *commitBatch) { insert(b, id); insert(b, id+10) }); err != nil {
			t.Fatal(err)
		}
	}
	kept := statements.compiled[batchTestInsert]
	if err := run(first, func(b *commitBatch) { insert(b, 20); insert(b, 20) }); err == nil {
		t.Fatal("a batch with one id twice committed")
	}
	if err := run(first, func(b *commitBatch) { insert(b, 21); _, _ = b.Exec("INSERT INTO nowhere VALUES (1)") }); err == nil {
		t.Fatal("a batch with a text for a missing table committed")
	}
	if err := run(first, func(b *commitBatch) { _, _ = b.Exec(batchTestDelete, 0); insert(b, 22) }); err != nil {
		t.Fatalf("the commit after two failed ones: %v", err)
	}
	if got := rows(first); got != 6 {
		t.Fatalf("%d rows on disk, want 6", got)
	}
	if len(statements.compiled) != 2 || statements.compiled[batchTestInsert] != kept {
		t.Fatalf("%d statements kept, want the two texts, each compiled once", len(statements.compiled))
	}

	second := openBatchTestDB(t)
	if err := run(second, func(b *commitBatch) { insert(b, 1) }); err != nil {
		t.Fatalf("the first commit on a new handle: %v", err)
	}
	if got := rows(second); got != 1 {
		t.Fatalf("%d rows in the second database, want 1", got)
	}
}
