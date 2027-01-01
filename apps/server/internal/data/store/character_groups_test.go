/*
===========================================================================

character_groups_test.go - the roster walk that lets writers in between

===========================================================================
*/
package store

import (
	"runtime"
	"sync/atomic"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestReadCharacterGroupsLetsAWriterInBetween

Every record is visited once, in groups of the asked size, and a writer
that waits during one group is served before the next one is read.
================
*/
func TestReadCharacterGroupsLetsAWriterInBetween(t *testing.T) {
	const records, size = 5, 2
	s := &Store{characters: map[string][]*domain.Character{}}
	for id := range int64(records) {
		s.characters[testDivision] = append(s.characters[testDivision], &domain.Character{ID: id + 1})
	}
	var wrote atomic.Bool
	seen, groups := map[int64]int{}, 0
	s.ReadCharacterGroups(s.characters[testDivision], size, func(group []*domain.Character) {
		groups++
		for _, c := range group {
			seen[c.ID]++
		}
		if groups == 1 {
			go func() {
				s.mu.Lock()
				defer s.mu.Unlock()
				wrote.Store(true)
			}()
			// A waiting writer keeps new readers out.
			for s.mu.mu.TryRLock() {
				s.mu.mu.RUnlock()
				runtime.Gosched()
			}
			return
		}
		if !wrote.Load() {
			t.Error("the next group was read before the waiting writer wrote")
		}
	})
	if groups != 3 || len(seen) != records {
		t.Fatal(groups, seen)
	}
}
