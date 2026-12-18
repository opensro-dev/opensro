/*
===========================================================================
bound_character_test.go - exact session binding on published character indexes
===========================================================================
*/
package enterworld

import (
	"testing"
)

type bindingIndex struct {
	StaticCharacterSource
	names map[string]*Character
	walks int
}

func (s *bindingIndex) CharacterByExactName(division, name string) *Character {
	if division != DefaultDivisionID {
		return nil
	}
	return s.names[name]
}

func (s *bindingIndex) CharactersForDivision(division string) []*Character {
	s.walks++
	return s.StaticCharacterSource[division]
}

/*
================
TestBoundCharacterUsesOnlyExactIndexHits
================
*/
func TestBoundCharacterUsesOnlyExactIndexHits(t *testing.T) {
	exact := &Character{Name: "River"}
	other := &Character{Name: "RIVER"}
	roster := StaticCharacterSource{DefaultDivisionID: {nil, other, exact}}
	idx := &bindingIndex{StaticCharacterSource: roster, names: map[string]*Character{"River": exact}}
	deps := &Deps{Characters: idx}
	if boundCharacter(deps, DefaultDivisionID, "River") != exact || idx.walks != 0 {
		t.Fatal("indexed binding walked the roster or lost the live pointer")
	}
	idx.names["River"] = other
	if boundCharacter(deps, DefaultDivisionID, "River") != exact || idx.walks != 1 {
		t.Fatal("case collision did not return the exact bound record")
	}
	if boundCharacter(deps, DefaultDivisionID, "river") != nil || boundCharacter(deps, "elsewhere", "River") != nil {
		t.Fatal("binding crossed a name or division boundary")
	}
	if boundCharacter(roster, DefaultDivisionID, "River") != exact {
		t.Fatal("unindexed roster lost its binding")
	}
}

/*
================
BenchmarkBoundCharacter

Compare the same last-row session against the store-shaped lookup facet
and roster-only fallback. Includes no networking or store writes.
================
*/
func BenchmarkBoundCharacter(b *testing.B) {
	roster := make([]*Character, 2000)
	other := &Character{Name: "Other"}
	for i := range roster {
		roster[i] = other
	}
	last := &Character{Name: "River"}
	roster[len(roster)-1] = last
	plain := StaticCharacterSource{DefaultDivisionID: roster}
	indexed := &Deps{Characters: &bindingIndex{StaticCharacterSource: plain, names: map[string]*Character{"River": last}}}
	for label, source := range map[string]CharacterSource{"roster": plain, "index-facet": indexed} {
		b.Run(label, func(b *testing.B) {
			for b.Loop() {
				if boundCharacter(source, DefaultDivisionID, "River") != last {
					b.Fatal("binding lost")
				}
			}
		})
	}
}
