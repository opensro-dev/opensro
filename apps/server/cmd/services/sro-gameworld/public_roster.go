/*
===========================================================================

public_roster.go - the website's copies of characters

The site's answers are built from detached copies. Copying the whole
roster in one hold of the store's read lock kept writers waiting for all
of it, and the tick waiting behind them: 28 of the 52 slow tick starts of
2026-12-30 fell into one. So the roster is copied in small groups, and an
answer that names a few characters copies only those.

Most of the roster is offline and does not change. A copy is kept with its
record's write epoch and serves again until the record is written. The
answers read worn and avatar items only, so a copy leaves the bag out.

===========================================================================
*/
package main

import (
	"sync"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
)

// publicRosterGroup is how many records one hold of the read lock copies.
const publicRosterGroup = 32

/*
================
rosterCopy

One record's copy and the write epoch read just before it was taken.
================
*/
type rosterCopy struct {
	epoch uint64
	copy  *domain.Character
}

/*
================
rosterCopies

The shard's copies as of the last read, by record. The answers share them
and none writes to one.
================
*/
type rosterCopies struct {
	mu   sync.Mutex
	kept map[*domain.Character]rosterCopy
}

/*
================
rosterCopies.read

Copies of every record of the shard, taken anew only for the records written
since the last read. The epochs are read before the copies, so a write in
between leaves a copy that is newer than its epoch and is taken again next
time, never one that is older. A record that left the roster is forgotten.
================
*/
func (r *rosterCopies) read(authority *store.Store, shard string) []*domain.Character {
	r.mu.Lock()
	defer r.mu.Unlock()
	var roster []*domain.Character
	authority.ReadCharacters(shard, func(characters []*domain.Character) { roster = characters })
	kept := make(map[*domain.Character]rosterCopy, len(roster))
	var written []*domain.Character
	for i, epoch := range authority.CharacterWriteEpochs(roster) {
		c := roster[i]
		old, known := r.kept[c]
		if known && old.epoch == epoch {
			kept[c] = old
			continue
		}
		kept[c] = rosterCopy{epoch: epoch}
		written = append(written, c)
	}
	authority.ReadCharacterGroups(written, publicRosterGroup, func(group []*domain.Character) {
		for _, c := range group {
			kept[c] = rosterCopy{epoch: kept[c].epoch, copy: c.SnapshotCombat()}
		}
	})
	r.kept = kept
	out := make([]*domain.Character, len(roster))
	for i, c := range roster {
		out[i] = kept[c].copy
	}
	return out
}

/*
================
publicCharacters

Copies of the named records alone. An id nobody has is left out, and so is
a runtime-only character, which the roster does not list either.
================
*/
func publicCharacters(authority *store.Store, shard string, ids []int64) []*domain.Character {
	lookup, ok := authority.Characters().(domain.CharacterLookup)
	if !ok {
		return nil
	}
	out := make([]*domain.Character, 0, len(ids))
	for _, id := range ids {
		c := lookup.CharacterByID(shard, id)
		if c == nil {
			continue
		}
		authority.ReadState(func() {
			if !c.RuntimeOnly {
				out = append(out, c.SnapshotCombat())
			}
		})
	}
	return out
}
