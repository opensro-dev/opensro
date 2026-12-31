/*
===========================================================================

quiet_door.go - a door that changed nothing stored runs no transaction

An immediate door commits before its handler answers. Many change only
what is never stored: a walk's first step (the record keeps the place the
walk began), the move event that ended no effect, a chase that holds its
course, any door over an AI caravan actor. Their commit wrote one row, its
own time stamp, and held the store and the division's operations for it.
One that came while the tick's batch was open also wrote every row the
tick had deferred so far, in the middle of the tick waiting for it (#4587).

Such a door leaves without a commit. It has nothing of its own to put on
disk, so all its handler answers is committed before the answer, as ever.
The rows deferred doors left stay with the tick's flush, where they would
be without this door. The disk stays one consistent image of memory: no
commit ran, so no part of one did.

The rule covers all that commitTxLocked writes. A plane added there is
read here through changeSet.empty, or needs its own line below.

===========================================================================
*/
package store

import "opensro.online/server/internal/domain"

/*
================
doorIsQuietLocked

Whether the door that just ran over cs leaves nothing for a commit of its
own: every record reads as the last commit wrote it, and nothing else
changed. finishDoorLocked asks before it marks the records. A store whose
last write failed has no quiet door, so each one retries that write.
================
*/
func (s *Store) doorIsQuietLocked(cs []*domain.Character) bool {
	if s.health.FailedWrites > 0 || s.factsWaitLocked() || !s.waitingIsBatchedLocked() {
		return false
	}
	declared := false
	for _, c := range cs {
		if c == nil {
			continue
		}
		if !s.storedAsIsLocked(c) {
			return false
		}
		declared = true
	}
	return declared
}

/*
================
finishQuietDoorLocked

The end of a quiet door. Its records still count the write: the caches
keyed on it also hold what is never stored.
================
*/
func (s *Store) finishQuietDoorLocked(label string, cs []*domain.Character) {
	for _, c := range cs {
		if c != nil {
			s.noteCharacterWriteLocked(c)
			s.bumpCharacterRevisionLocked(c)
		}
	}
	s.noteDoorLocked(label)
	s.commits.quietDoors.Add(1)
}

/*
================
waitingIsBatchedLocked

Whether a commit is already coming for all that waits beside the door's
own records: it is what the open batch's deferred doors left for the
flush, or nothing waits at all. A ground item that moved since the last of
those doors is not theirs, so it takes this door's commit.
================
*/
func (s *Store) waitingIsBatchedLocked() bool {
	if !s.changes.onlyCharacters() {
		return false
	}
	if s.batch.open && s.batch.pending {
		return s.groundRevisionLocked() == s.batch.ground
	}
	return !s.batch.pending && len(s.changes.characters) == 0 && !s.ledgersWaitLocked() && !s.groundWaitsLocked()
}

/*
================
changeSet.onlyCharacters

Whether the set names character rows at most.
================
*/
func (changes changeSet) onlyCharacters() bool {
	changes.characters = nil
	return changes.empty() && !changes.durable
}

/*
================
factsWaitLocked

Whether a fact waits that no record shows: a card or alchemy attempt noted
in this door, a trade, an honor change. The last two do not say which door
noted them, so any of them keeps the commit.
================
*/
func (s *Store) factsWaitLocked() bool {
	for i := range s.door.open {
		if before := &s.door.open[i]; len(before.gacha) > 0 || len(before.alchemy) > 0 {
			return true
		}
	}
	s.trades.mu.Lock()
	trades := len(s.trades.pending)
	s.trades.mu.Unlock()
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	return trades > 0 || len(s.honor.pending) > 0 || len(s.honor.dirty) > 0
}

/*
================
storedAsIsLocked

Whether the disk already holds c as it reads now. A runtime-only actor is
never stored, so nothing of it can be missing. A record a deferred door
marked does not count even when it reads the same: this door may have
undone that change, and the ledgers owe the disk both.
================
*/
func (s *Store) storedAsIsLocked(c *domain.Character) bool {
	division, known := s.charDivision[c]
	if !known || s.changes.characters[c] {
		return false
	}
	if c.RuntimeOnly {
		return true
	}
	committed, kept := s.committedRows[committedCharacterKey{division: division, id: c.ID}]
	return kept && !characterChanged(c, committed)
}
