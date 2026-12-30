/*
===========================================================================

public_roster.go - the website's copies of characters

The site's answers are built from detached copies. Copying the whole
roster in one hold of the store's read lock kept writers waiting for all
of it, and the tick waiting behind them: 28 of the 52 slow tick starts of
2026-12-30 fell into one. So the roster is copied in small groups, and an
answer that names a few characters copies only those.

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
)

// publicRosterGroup is how many records one hold of the read lock copies.
const publicRosterGroup = 32

/*
================
publicRoster

Copies of every record of the shard.
================
*/
func publicRoster(authority *store.Store, shard string) []*domain.Character {
	var out []*domain.Character
	authority.ReadCharacterGroups(shard, publicRosterGroup, func(group []*domain.Character) {
		for _, c := range group {
			out = append(out, c.Snapshot())
		}
	})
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
				out = append(out, c.Snapshot())
			}
		})
	}
	return out
}
