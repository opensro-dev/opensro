/*
===========================================================================

population_requirements_test.go - registry rules at build and boot

===========================================================================
*/
package monster

import (
	"strings"
	"testing"

	"opensro.online/server/internal/config/shardsettings"
)

/*
================
TestPopulationRequirements

Every registered parent must exist and resolve on the direct loader path.
A caller can override the environment in either direction.
================
*/
func TestPopulationRequirements(t *testing.T) {
	count := 0
	for _, row := range shardsettings.Settings {
		if row.Requires == "" {
			continue
		}
		count++
		if populationParents[row.Env] != row.Requires {
			t.Fatalf("%s pairing stale: run python -m core.population_parents from scripts/", row.Env)
		}
		t.Run(row.Env, func(t *testing.T) {
			checkPopulationPair(t, row)
		})
	}
	if len(populationParents) != count {
		t.Fatal("obsolete population pairing: run python -m core.population_parents from scripts/")
	}
}

/*
================
checkPopulationPair
================
*/
func checkPopulationPair(t *testing.T, row shardsettings.Setting) {
	parent := shardsettings.Lookup(row.Requires)
	if parent.Env == row.Env {
		t.Fatal("circular dependency")
	}
	t.Setenv(parent.Env, "")
	err := requirePopulation(row.Env, nil)
	if err == nil || !strings.Contains(err.Error(), row.Env+" requires "+parent.Env) {
		t.Fatalf("missing dependency: %v", err)
	}
	if err := requirePopulation(row.Env, map[string]bool{parent.Env: true}); err != nil {
		t.Fatal(err)
	}
	t.Setenv(parent.Env, " True ")
	if err := requirePopulation(row.Env, nil); err != nil {
		t.Fatal(err)
	}
	if requirePopulation(row.Env, map[string]bool{parent.Env: false}) == nil {
		t.Fatal("environment overrode an explicitly disabled parent")
	}
}
