/*
===========================================================================

npc_headings_arena_test.go - the arena officers face their nests' heading

Port-only (#3910): every manager and exchanger the roster stands faces
the heading its stand's ISRO-R nest row authors
(battlearena.OfficerStands), and every stand the roster uses has such
a row. Before, no stand had one and every officer faced 0 (the Jangan
manager stood turned away from its plaza).

===========================================================================
*/
package simulation

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
arenaOfficerStandFor

The evidence stand an officer at a spawn stands on: same codename and
region, within the shared-stand radius.
================
*/
func arenaOfficerStandFor(codename string, spawn Spawn) (battlearena.OfficerStand, bool) {
	for _, stand := range battlearena.OfficerStands() {
		if stand.Codename == codename && stand.RegionID == spawn.RegionID &&
			math.Hypot(stand.X-spawn.X, stand.Z-spawn.Z) <= arenaStandSharedRadius {
			return stand, true
		}
	}
	return battlearena.OfficerStand{}, false
}

/*
================
TestArenaOfficersFaceTheirNestHeading
================
*/
func TestArenaOfficersFaceTheirNestHeading(t *testing.T) {
	const stagedManager, stagedExchanger = 51798, 51799
	const maxTab, maxGroup int32 = 500, 90
	t.Setenv(battlearena.Env, "on")
	t.Setenv(styria.Env, "on")
	index := testArenaIndex(testArenaRef(stagedManager, styria.ManagerCodename),
		testArenaRef(stagedExchanger, battlearena.ExchangerCodename))
	roster := appendArenaManager(nil, index, worldNpcLookups{})
	roster = appendArenaExchanger(roster, index, worldNpcLookups{}, maxTab, maxGroup)
	if len(roster) != len(styria.ManagerPlacements)+1 {
		t.Fatalf("roster = %d officers, want %d managers and the exchanger", len(roster), len(styria.ManagerPlacements))
	}
	used := map[int]bool{}
	for _, npc := range roster {
		stand, ok := arenaOfficerStandFor(npc.Codename, npc.Spawn)
		if !ok {
			t.Fatalf("%s at %+v stands where no nest row authors it", npc.Codename, npc.Spawn)
		}
		if npc.Spawn.Angle != stand.Heading {
			t.Fatalf("%s in region %d faces %d, want nest %d's heading %d",
				npc.Codename, npc.Spawn.RegionID, npc.Spawn.Angle, stand.Nest, stand.Heading)
		}
		used[stand.Nest] = true
	}
	if len(used) != len(battlearena.OfficerStands()) {
		t.Fatalf("the roster used %d of the %d officer stands", len(used), len(battlearena.OfficerStands()))
	}
}
