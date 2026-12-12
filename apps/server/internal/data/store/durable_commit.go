/*
===========================================================================

durable_commit.go - a commit that is on disk before its door answers

Port-only, custom (SRO_SERVER_MISSIONS). Under SRO_STORE_ASYNC_COMMIT a
door answers once its batch is queued, and a crash may lose the last
batches (commit_writer.go). The Server Mission planes cannot take that:
a mission transition, an accepted contribution and an item identity
must survive a crash once the engine or the player has been told. Their
doors mark the change set durable (changeSet.durable), and such a commit
drains the writer's queue and applies on the caller, under the store
lock, exactly as the synchronous door does. Everything queued before it
is on disk first, so the prefix rule holds; nothing queues behind it
until it is done, because the lock is held.

Every other commit is untouched: with the flag off the writer does not
exist and this file does nothing, and a commit that carries no Server
Mission plane is never marked.

===========================================================================
*/
package store

import "errors"

// errDurableUnavailable refuses a durable commit while the asynchronous
// writer is failing: applying past a stuck batch would leave a gap.
var errDurableUnavailable = errors.New("durable commit refused: the asynchronous writer has failing batches queued")

/*
================
Store.MarkDurableInDoor

Marks the open door's commit durable. Only ever called from inside a
store door.
================
*/
func (s *Store) MarkDurableInDoor() {
	s.changes.durable = true
}

/*
================
prepareDurableLocked

For a durable commit under the asynchronous writer: drains the queue and
lets the commit apply on the caller. A writer still holding batches
after the drain (its head batch failed again) refuses: the commit fails
and its changes stay pending for the next commit, as on a dead disk.
================
*/
func (s *Store) prepareDurableLocked() error {
	if !s.changes.durable || s.writer == nil {
		return nil
	}
	s.writer.drain()
	if !s.writer.idle() {
		return errDurableUnavailable
	}
	s.applyNow = true
	return nil
}
