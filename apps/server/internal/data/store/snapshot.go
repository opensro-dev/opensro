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

===========================================================================
*/
package store

import (
	"context"
	"fmt"
	"os"
)

/*
================
SnapshotTo

Writes the committed authority to path through a separate connection,
replacing any earlier copy only once the new one is complete (VACUUM INTO
a sibling, then rename). Safe to call from any goroutine but
never from inside a door. The end of ctx stops the wait for the boot
reads and the copy, and leaves the earlier copy in place.
================
*/
func (s *Store) SnapshotTo(ctx context.Context, path string) error {
	if err := s.waitBootReads(ctx); err != nil {
		return fmt.Errorf("snapshot: %w", err)
	}
	s.mu.RLock()
	source, open, writer := s.dbPath, s.db != nil, s.writer
	s.mu.RUnlock()
	if !open {
		return fmt.Errorf("snapshot: no database open")
	}
	// Queued asynchronous commits are written first (#2802), outside the
	// store lock: the snapshot holds every door that answered before it.
	if writer != nil {
		writer.drain()
	}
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
