/*
===========================================================================

db_copy_test.go - a copy is one whole generation in a plain file

===========================================================================
*/
package store

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// copyTestRows fill more than one copy step: about 6 MB.
const copyTestRows = 1500

// copyTestRowBytes is the size of one row's filler.
const copyTestRowBytes = 4000

/*
================
copySource

A database in write-ahead mode, larger than one step, with its writer.
================
*/
func copySource(t *testing.T) (writer *sql.DB, path string) {
	t.Helper()
	path = filepath.Join(t.TempDir(), "source.db")
	writer, err := openDB(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { writer.Close() })
	if _, err := writer.Exec("CREATE TABLE log (id INTEGER PRIMARY KEY, filler BLOB)"); err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n LIMIT ?1) INSERT INTO log SELECT i, zeroblob(?2) FROM n", copyTestRows, copyTestRowBytes); err != nil {
		t.Fatal(err)
	}
	return writer, path
}

/*
================
TestCopyIsOneGenerationWhileTheGameCommits

Rows committed while the copy runs are not in it, they never make it start
over, and the copy passes the integrity check as a plain file.
================
*/
func TestCopyIsOneGenerationWhileTheGameCommits(t *testing.T) {
	t.Parallel()

	writer, path := copySource(t)
	reader, err := connectDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	target := filepath.Join(t.TempDir(), "copy.db")
	copied := make(chan error, 1)
	go func() { copied <- copyDatabase(t.Context(), reader, target, 20*time.Millisecond) }()
	for committing := true; committing; {
		select {
		case err := <-copied:
			if err != nil {
				t.Fatal(err)
			}
			committing = false
		case <-time.After(2 * time.Millisecond):
			if _, err := writer.Exec("INSERT INTO log (filler) VALUES (zeroblob(10))"); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, sidecar := range append(dbSidecars(target), target+"-journal") {
		if _, err := os.Stat(sidecar); !os.IsNotExist(err) {
			t.Errorf("the copy left %s (%v)", filepath.Base(sidecar), err)
		}
	}
	copyDB, err := sql.Open("sqlite", "file:"+filepath.ToSlash(target)+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer copyDB.Close()
	if err := quickCheck(t.Context(), copyDB); err != nil {
		t.Fatal(err)
	}
	var mode string
	var rows, highest, live int
	if err := copyDB.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil || mode != "delete" {
		t.Fatalf("journal mode %q (%v)", mode, err)
	}
	if err := copyDB.QueryRow("SELECT count(*), max(id) FROM log").Scan(&rows, &highest); err != nil {
		t.Fatal(err)
	}
	if err := writer.QueryRow("SELECT count(*) FROM log").Scan(&live); err != nil {
		t.Fatal(err)
	}
	if rows < copyTestRows || rows != highest || live <= rows {
		t.Fatalf("copy holds %d rows up to %d, live %d", rows, highest, live)
	}
}

/*
================
TestCopyStopsWithItsContext
================
*/
func TestCopyStopsWithItsContext(t *testing.T) {
	t.Parallel()

	_, path := copySource(t)
	reader, err := connectDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	began := time.Now()
	err = copyDatabase(ctx, reader, filepath.Join(t.TempDir(), "copy.db"), time.Minute)
	if !errors.Is(err, context.DeadlineExceeded) || time.Since(began) > 10*time.Second {
		t.Fatalf("copy answered %v after %s", err, time.Since(began))
	}
	// The connection is free again for the next reader.
	if err := quickCheck(t.Context(), reader); err != nil {
		t.Fatal(err)
	}
}
