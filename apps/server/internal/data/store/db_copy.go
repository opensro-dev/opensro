/*
===========================================================================

db_copy.go - a whole-database copy read in file order

VACUUM INTO and quick_check walk every table and index by key. The ledgers
append to a dozen of them at once, so neighbours in a table lie scattered
over the file, and each step of the walk is a seek. On the live host
(2027-01-01) the file held 1,466 MB, of which about 100 MB is the game's
state; the disk read it at 1.1 GB/s in file order and at 2,266 pages a
second by key: 1.5 seconds against 150.

That is where a release with a store upgrade lost two and a half minutes of
downtime, and why the two copies after a boot kept the disk busy for five
minutes while players were on and let the write-ahead log pass 700 MB.

So a copy goes through SQLite's online backup, which takes the pages in
file order from one read snapshot, and the offline upgrade reads the cold
file once in order before it checks it. What VACUUM INTO added is a compact
file; an authority that only appends has nothing to compact (0 free pages of
366,633 on that day).

===========================================================================
*/
package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"modernc.org/sqlite"
)

// copyStepPages is what one step copies: 4 MB at the 4 KB page.
const copyStepPages = 1024

// servingCopyPause is the rest between two steps while players are on. It
// keeps a copy under 400 MB/s and costs a 1.5 GB file four seconds.
const servingCopyPause = 10 * time.Millisecond

// copyTargetOptions: the target is a new file nobody reads before the copy is
// whole, so it needs no journal, and it is synced once at the end.
const copyTargetOptions = "?_pragma=journal_mode(OFF)&_pragma=synchronous(OFF)"

// warmReadBytes is the block warmFile reads with.
const warmReadBytes = 1 << 20

// backupSource is the part of the SQLite driver's connection a copy needs.
type backupSource interface {
	NewBackup(targetURI string) (*sqlite.Backup, error)
}

/*
================
copyDatabase

Writes the last committed generation of db to path, which must be empty or
absent, and syncs it. The copy is a plain file without sidecars. pause is
the rest between two steps. A failed or interrupted copy leaves a file the
caller removes.
================
*/
func copyDatabase(ctx context.Context, db *sql.DB, path string, pause time.Duration) error {
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	// One read transaction around every step: without it the backup would
	// start over after each commit of the game.
	tx, err := conn.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var tables int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_schema").Scan(&tables); err != nil {
		return err
	}
	if err := conn.Raw(func(driverConn any) error {
		source, ok := driverConn.(backupSource)
		if !ok {
			return fmt.Errorf("the SQLite driver %T cannot back up", driverConn)
		}
		return copyPages(ctx, source, path, pause)
	}); err != nil {
		return err
	}
	return sealCopy(path)
}

/*
================
copyPages

Steps through the backup until every page is written or ctx ends.
================
*/
func copyPages(ctx context.Context, source backupSource, path string, pause time.Duration) error {
	backup, err := source.NewBackup(path + copyTargetOptions)
	if err != nil {
		return err
	}
	for more := true; more && err == nil; {
		if more, err = backup.Step(copyStepPages); more && err == nil {
			err = rest(ctx, pause)
		}
	}
	return errors.Join(err, backup.Finish())
}

/*
================
rest

Waits for pause or the end of ctx, whichever comes first.
================
*/
func rest(ctx context.Context, pause time.Duration) error {
	if pause <= 0 {
		return ctx.Err()
	}
	select {
	case <-time.After(pause):
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

/*
================
sealCopy

The pages carry the source's write-ahead mode. A copy is read where nothing
may be written beside it, so it goes back to a plain rollback file, and then
to the disk.
================
*/
func sealCopy(path string) error {
	db, err := connectDB(path)
	if err != nil {
		return err
	}
	var mode string
	err = db.QueryRow("PRAGMA journal_mode=DELETE").Scan(&mode)
	if err = errors.Join(err, db.Close()); err != nil {
		return err
	}
	if mode != "delete" {
		return fmt.Errorf("database copy: journal mode is %q", mode)
	}
	file, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return err
	}
	return errors.Join(file.Sync(), file.Close())
}

/*
================
warmFile

Reads the file once from start to end, so the system holds its pages when a
walk by key asks for them. It pays only while the file fits in free memory,
as it does with the game stopped.
================
*/
func warmFile(path string) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	// The reader hides the file's own WriterTo, which would use its block size.
	_, err = io.CopyBuffer(io.Discard, struct{ io.Reader }{file}, make([]byte, warmReadBytes))
	return errors.Join(err, file.Close())
}
