/*
===========================================================================

population_requirements.go - apply registered dependencies at the loader

A caller can supply a switch explicitly, even with no environment. Use
that value first, including false. A shard profile is a deployment input
and never supplies missing switches to a standalone GameWorld.

===========================================================================
*/
package monster

import (
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/config/shardsettings"
)

/*
================
requirePopulation

Check only the family being loaded. Child loaders can run before a parent
has read its data, so do not scan unrelated families here.
================
*/
func requirePopulation(name string, resolved map[string]bool) error {
	required := shardsettings.Lookup(name).Requires
	if required == "" {
		return nil
	}
	enabled, supplied := resolved[required]
	if !supplied {
		enabled = populationSwitch(required)
	}
	if !enabled {
		return fmt.Errorf("%s requires %s", name, required)
	}
	return nil
}

/*
================
populationSwitch

Keep a parent's own loader and its dependent loaders on the same words.
================
*/
func populationSwitch(name string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(name))) {
	case "1", "on", "true":
		return true
	}
	return false
}
