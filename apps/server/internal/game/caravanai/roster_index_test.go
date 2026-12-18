/*
===========================================================================

roster_index_test.go - the division roster's name index

findAgentLocked answers an exact unit name from the index the roster
load builds; padded or differently-cased names walk the roster as
before. The test pins that every unit of the loaded roster is in the
index and that every query form still resolves the same unit.

===========================================================================
*/
package caravanai

import (
	"strings"
	"testing"
)

/*
================
TestFindAgentLockedIndexMatchesRoster

Every loaded unit is indexed by its exact name, and both the indexed
and the walking query forms (case fold, padding, unknown) answer what
the roster holds.
================
*/
func TestFindAgentLockedIndexMatchesRoster(t *testing.T) {
	d := newSyntheticCaravanDivision(t)
	const division = "bench"
	roster := d.rt.EnsureDivisionRoster(division)
	if len(roster) == 0 {
		t.Fatal("roster loaded no units")
	}

	d.rt.mu.Lock()
	indexed := len(d.rt.agentIndex[division])
	d.rt.mu.Unlock()
	if indexed != len(roster) {
		t.Fatalf("agent index holds %d names for a %d-unit roster", indexed, len(roster))
	}

	for _, unit := range roster {
		queries := []string{unit.Name, strings.ToUpper(unit.Name), "  " + unit.Name + "\t"}
		for _, query := range queries {
			got := d.rt.findAgentLocked(division, query)
			if got == nil || got.Name != unit.Name {
				t.Fatalf("findAgentLocked(%q) = %+v, want %s", query, got, unit.Name)
			}
		}
	}
	if got := d.rt.findAgentLocked(division, "[AI]Nobody"); got != nil {
		t.Fatalf("unknown agent resolved to %s", got.Name)
	}
	if got := d.rt.findAgentLocked("  "+division+" ", roster[0].Name); got == nil || got.Name != roster[0].Name {
		t.Fatalf("padded division did not resolve %s", roster[0].Name)
	}
}

/*
================
BenchmarkFindAgentLocked

An exact-name lookup as the tick makes it: one per unit per step.
================
*/
func BenchmarkFindAgentLocked(b *testing.B) {
	d := newSyntheticCaravanDivision(b)
	const division = "bench"
	roster := d.rt.EnsureDivisionRoster(division)
	names := make([]string, len(roster))
	for i, unit := range roster {
		names[i] = unit.Name
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if d.rt.findAgentLocked(division, names[i%len(names)]) == nil {
			b.Fatal("lookup missed a roster unit")
		}
	}
}
