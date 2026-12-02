/*
===========================================================================

marker_test.go - the goods marker round trip and the alias guarantee

===========================================================================
*/
package jobwar_test

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/jobwar"
)

func TestMarkerRoundTrip(t *testing.T) {
	const id = "20261124-2000-donwhang-hotan"
	got, ok := jobwar.ParseMarker(jobwar.Marker(id))
	if !ok || got != id {
		t.Fatalf("ParseMarker(Marker(%q)) = %q, %v", id, got, ok)
	}
	for _, owner := range []string{"", "Shadow", jobwar.MarkerPrefix, "x" + jobwar.Marker(id)} {
		if _, ok := jobwar.ParseMarker(owner); ok {
			t.Errorf("ParseMarker(%q) accepted a string Marker never built", owner)
		}
	}
}

// Every alias the validator accepts is a native goods owner; none may
// read as a marker, and no marker may pass as an alias.
func TestMarkerNeverAnAlias(t *testing.T) {
	aliases := []string{"ab", "Shadow", "jobwar", "JobWar", "jobwar_x", "a_b_c_d_e_f_", "0123456789ab", "jobwar2026"}
	for _, alias := range aliases {
		if !action.JobAliasShapeValid(alias) {
			t.Fatalf("test alias %q is not a valid alias; fix the table", alias)
		}
		if _, ok := jobwar.ParseMarker(alias); ok {
			t.Errorf("alias %q parsed as a marker", alias)
		}
		if id, ok := jobwar.ParseMarker(jobwar.MarkerPrefix + alias); !ok || id != alias {
			t.Errorf("marker of %q did not round trip: %q %v", alias, id, ok)
		}
	}
	for _, id := range []string{"a", "20261124-2000-donwhang-hotan", strings.Repeat("z", 40)} {
		if action.JobAliasShapeValid(jobwar.Marker(id)) {
			t.Errorf("Marker(%q) passes the job alias validator", id)
		}
	}
	if action.JobAliasShapeValid(jobwar.MarkerPrefix) {
		t.Error("the bare prefix passes the job alias validator")
	}
}
