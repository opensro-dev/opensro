/*
===========================================================================

commit_batch_test.go - the statements kept between commits

The commits run on statements compiled once for the database handle
(commit_batch.go). These tests take a set through what a store meets: the
same texts again, a batch that fails on a bad row or a bad text, and a
new handle. The character rows a batch keeps until then are held against
what their encoder wrote.

===========================================================================
*/

package store

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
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

/*
================
TestKeptRecordsReachTheDiskAsText

Batches of character rows recorded through one borrowed encode buffer and
applied later, as the asynchronous writer does. Each row is the text its
encoder wrote, whatever the buffer and the pool held since; a failed
apply can run again; a released batch holds nothing.
================
*/
func TestKeptRecordsReachTheDiskAsText(t *testing.T) {
	t.Parallel()
	const rounds, rowsInBatch = 6, 5
	s := openTestSync(t, t.TempDir(), newTestClock())
	statements := &commitStatements{}
	apply := func(batch *commitBatch, db *sql.DB) error {
		_, _, err := batch.apply(batchApply{db: db, statements: statements, now: time.Now})
		return err
	}
	record := func(round, id int) string {
		return fmt.Sprintf(`{"name":"Çağrı 龍 \"%d\"","fill":"%s"}`, id, strings.Repeat(strconv.Itoa(round), 10+id*round*40))
	}
	borrowed := make([]byte, 0, 64)
	build := func(round int) *commitBatch {
		batch := &commitBatch{}
		rows := characterRowCommit{tx: batch}
		for id := range rowsInBatch {
			borrowed = append(borrowed[:0], record(round, id)...)
			if err := rows.writeRow(testDivision, &domain.Character{ID: int64(id), Name: "Row" + strconv.Itoa(id)}, borrowed); err != nil {
				t.Fatal(err)
			}
		}
		return batch
	}
	check := func(round int) {
		t.Helper()
		for id := range rowsInBatch {
			var kind, text string
			if err := s.db.QueryRow("SELECT typeof(record), record FROM characters WHERE division = ? AND id = ?",
				testDivision, id).Scan(&kind, &text); err != nil {
				t.Fatal(err)
			}
			if kind != "text" || text != record(round, id) {
				t.Fatalf("round %d row %d is %s %q, want text %q", round, id, kind, text, record(round, id))
			}
		}
	}

	waiting := build(0)
	for round := 1; round < rounds; round++ {
		next := build(round)
		if err := apply(waiting, s.db); err != nil {
			t.Fatal(err)
		}
		waiting.release()
		check(round - 1)
		if waiting.statements != nil || waiting.records != nil {
			t.Fatal("a released batch still holds its statements or records")
		}
		waiting = next
	}

	if err := apply(waiting, openBatchTestDB(t)); err == nil {
		t.Fatal("a batch for a missing table committed")
	}
	if err := apply(waiting, s.db); err != nil {
		t.Fatalf("the same batch again: %v", err)
	}
	check(rounds - 1)
}

/*
================
BenchmarkRecordCharacterRow

What recording one character row of the usual size leaves behind.
================
*/
func BenchmarkRecordCharacterRow(b *testing.B) {
	record := []byte(strings.Repeat("r", 15000))
	c := &domain.Character{ID: 1, Name: "Row"}
	b.ReportAllocs()
	for b.Loop() {
		batch := &commitBatch{}
		rows := characterRowCommit{tx: batch}
		if err := rows.writeRow(testDivision, c, record); err != nil {
			b.Fatal(err)
		}
		batch.release()
	}
}
