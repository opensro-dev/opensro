/*
===========================================================================

character_lookup.go - immutable division character lookup indexes

Runtime actors join targeting indexes without joining durable rosters.

===========================================================================
*/
package store

import (
	"opensro.online/server/internal/domain"
	"strings"
	"unicode"
	"unicode/utf8"
)

type characterLookupIndex struct {
	names map[string]*domain.Character
	exact map[string]*domain.Character
	ids   map[int64]*domain.Character
	// list is the division's roster as a slice copy taken at rebuild
	// time: the same records CharactersForDivision used to copy per
	// call, now published once per roster change and shared by every
	// reader until the next rebuild replaces it.
	list []*domain.Character
}

// Match strings.EqualFold, including Unicode simple-fold cycles. First source
// row wins, exactly as the former linear lookup did for ambiguous fixtures.
//
// An ASCII name folds to its uppercase: the least rune of an ASCII letter's
// fold cycle is the capital, and the other ASCII runes stand alone. The
// lookup is asked once per player per tick by the walk-in and resident-region
// passes (#4587), so the ASCII case takes strings.ToUpper instead of the
// per-rune simple-fold walk; that returns the name unchanged when it has no
// lowercase letter.
func characterLookupName(name string) string {
	ascii := true
	for index := 0; index < len(name); index++ {
		if name[index] >= utf8.RuneSelf {
			ascii = false
			break
		}
	}
	if ascii {
		return strings.ToUpper(name)
	}
	var key strings.Builder
	key.Grow(len(name))
	for _, r := range name {
		least := r
		for next := unicode.SimpleFold(r); next != r; next = unicode.SimpleFold(next) {
			if next < least {
				least = next
			}
		}
		key.WriteRune(least)
	}
	return key.String()
}

/*
================
characterLookup

The division's published index. Lock-free: lookups run inside store doors
and authority callbacks, which already hold s.mu, and a nested RLock there
deadlocks the moment a writer waits (#570's sibling, the 2026-10-10
freezes). Indexes are immutable; the roster writers rebuild them under the
write lock (rebuildCharacterLookupLocked). Character fields still require
the normal authority read or mutation door.
================
*/
func (s *Store) characterLookup(division string) *characterLookupIndex {
	if published := s.characterLookups.Load(); published != nil {
		if index := (*published)[division]; index != nil {
			return index
		}
	}
	return &characterLookupIndex{}
}

/*
================
rebuildCharacterLookupLocked

Rebuilds division's index from the live roster and publishes a new map.
Every roster change (create, reap, rename, load) calls it holding s.mu for
writing. First row wins, as the former linear lookup did.
================
*/
func (s *Store) rebuildCharacterLookupLocked(division string) {
	roster := append(append([]*domain.Character(nil), s.characters[division]...), s.runtimeCharacters[division]...)
	index := &characterLookupIndex{
		names: make(map[string]*domain.Character, len(roster)),
		exact: make(map[string]*domain.Character, len(roster)),
		ids:   make(map[int64]*domain.Character, len(roster)),
		list:  roster[:len(roster):len(roster)],
	}
	for _, c := range roster {
		if c == nil {
			continue
		}
		if index.exact[c.Name] == nil {
			index.exact[c.Name] = c
		}
		key := characterLookupName(c.Name)
		if index.names[key] == nil {
			index.names[key] = c
		}
		if index.ids[c.ID] == nil {
			index.ids[c.ID] = c
		}
	}
	next := map[string]*characterLookupIndex{}
	if published := s.characterLookups.Load(); published != nil {
		for d, i := range *published {
			next[d] = i
		}
	}
	next[division] = index
	s.characterLookups.Store(&next)
}

/*
================
rebuildAllCharacterLookupsLocked
================
*/
func (s *Store) rebuildAllCharacterLookupsLocked() {
	s.characterLookups.Store(&map[string]*characterLookupIndex{})
	for division := range s.characters {
		s.rebuildCharacterLookupLocked(division)
	}
}

func (src storeCharacterSource) CharacterByName(division, name string) *domain.Character {
	return src.s.characterLookup(division).names[characterLookupName(name)]
}
func (src storeCharacterSource) CharacterByID(division string, id int64) *domain.Character {
	return src.s.characterLookup(division).ids[id]
}

/*
================
CharacterByExactName

Session bindings use exact names. Share the immutable roster generation
with social lookups, including its first-match ordering.
================
*/
func (src storeCharacterSource) CharacterByExactName(division, name string) *domain.Character {
	return src.s.characterLookup(division).exact[name]
}
