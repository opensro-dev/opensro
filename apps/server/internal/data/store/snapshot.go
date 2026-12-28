/*
===========================================================================

snapshot.go - a read-only copy of the committed authority for readers
that must never touch the live file

Port-only: the staff economy view reads its aggregates from this copy
(platform/economy), never from the live database per request. BackupTo
holds the store's lock for the whole copy, which would hold off every door
and stall the tick on a full database; a snapshot instead copies through
its own connection, which only reads the source. In WAL mode that
connection reads one consistent committed generation while doors keep
committing (the WAL only grows until the copy ends), so a snapshot costs
disk and CPU, never a door.

The boot verifier writes such a copy of its own, the spare. A snapshot
asked for before that copy began takes it instead of reading the whole
file once more: on production (2026-12-27) the second copy cost another two
minutes of disk and 340 MB of WAL right after every start.

===========================================================================
*/
package store

import (
	"context"
	"fmt"
	"os"
	"time"
)

/*
================
SnapshotTo

Writes the committed authority to path through a separate connection,
replacing any earlier copy only once the new one is complete (VACUUM INTO
a sibling, then rename), or takes the boot's spare copy when that one
already holds everything asked for (linkBootSpare). Safe to call from any goroutine but
never from inside a door. The end of ctx stops the wait for the boot
reads and the copy, and leaves the earlier copy in place.
================
*/
func (s *Store) SnapshotTo(ctx context.Context, path string) error {
	s.drainWriter()
	asked := time.Now()
	if err := s.waitBootReads(ctx); err != nil {
		return fmt.Errorf("snapshot: %w", err)
	}
	s.mu.RLock()
	source, spare, open, verifier, checkpoints := s.dbPath, s.dbBakPath, s.db != nil, s.verifier, s.checkpoints
	s.mu.RUnlock()
	if !open {
		return fmt.Errorf("snapshot: no database open")
	}
	if verifier != nil && verifier.spareFrom.After(asked) && linkBootSpare(spare, path) {
		return nil
	}
	s.drainWriter()
	db, err := connectDB(source)
	if err != nil {
		return fmt.Errorf("snapshot: %w", err)
	}
	defer db.Close()
	// The connection runs VACUUM INTO alone, which reads the source and
	// writes only the target (query_only would refuse that target write).
	partial := path + ".partial"
	if err := os.Remove(partial); err != nil && !os.IsNotExist(err) {
		return err
	}
	defer checkpoints.noteOwnRead("the economy snapshot")()
	if _, err := db.ExecContext(ctx, "VACUUM INTO ?", partial); err != nil {
		_ = os.Remove(partial)
		return fmt.Errorf("snapshot: %w", err)
	}
	if err := os.Rename(partial, path); err != nil {
		_ = os.Remove(partial)
		return fmt.Errorf("snapshot: %w", err)
	}
	return nil
}

/*
================
Store.drainWriter

Writes the queued asynchronous commits (#2802), outside the store lock: a
copy that begins afterwards holds every door that answered before this.
================
*/
func (s *Store) drainWriter() {
	s.mu.RLock()
	writer := s.writer
	s.mu.RUnlock()
	if writer != nil {
		writer.drain()
	}
}

/*
================
linkBootSpare

Gives the finished spare copy the snapshot's name too. Both files are only
ever read or replaced by a rename, so neither name can change the other's
bytes. False when the volume refuses the link: the caller then copies.
================
*/
func linkBootSpare(spare, path string) bool {
	partial := path + ".partial"
	if err := os.Remove(partial); err != nil && !os.IsNotExist(err) {
		return false
	}
	if err := os.Link(spare, partial); err != nil {
		return false
	}
	// Renaming one link of a file onto another does nothing and leaves both.
	defer os.Remove(partial)
	return os.Rename(partial, path) == nil
}

/*
================
Store.waitBootReads

Lets the boot verifier finish its check and spare copy, then gives the
checkpointer one turn, before another whole-file read starts. Each of
them pins the WAL for minutes and reads the same disk: beside each other
(2026-12-23) they covered the gap the verifier leaves for a checkpoint,
and the log passed 800 MB. The wait takes no store lock.
================
*/
func (s *Store) waitBootReads(ctx context.Context) error {
	s.mu.RLock()
	verifier, checkpoints := s.verifier, s.checkpoints
	s.mu.RUnlock()
	if verifier == nil {
		return ctx.Err()
	}
	select {
	case <-verifier.stopped:
	case <-ctx.Done():
		return ctx.Err()
	}
	checkpoints.betweenBootReads(ctx)
	return ctx.Err()
}
