/*
===========================================================================

entry.go - Forgotten World entry positions and layer clocks

forgotten-world-entry-v1188.md claims 6.1 and 7.1-7.2: the v1.188
world/group rows, not the shorter later-client cooldowns.

===========================================================================
*/
package temple

import "strings"

const (
	Group               = "GROUP_INS_GOD"
	CooldownMs    int64 = 300 * 60 * 1000
	DurationMs    int64 = 2 * 60 * 60 * 1000
	EmptyRemainMs int64 = 10 * 60 * 1000
)

// CloseWarningsMs is every Forgotten World group's native disappearance
// rows (GAMEWORLD_DISAPPEARANCE_TIME 3,600,000 / 600,000 / 300,000): the
// remaining times at which a layer warns its residents that it is about
// to end (#5284).
var CloseWarningsMs = []int64{60 * 60 * 1000, 10 * 60 * 1000, 5 * 60 * 1000}

/*
================
StartPosition
================
*/
type StartPosition struct {
	RegionID uint16
	X, Y, Z  float64
}

// The four _RefInstance_World_Start_Pos rows (claim 7.2), one per area
// codename prefix; every world of an area starts at its area's row.
var starts = [...]struct {
	prefix string
	start  StartPosition
}{
	{"INS_GOD_TOGUI_", StartPosition{32484, 1063, 693, 1125}},
	{"INS_GOD_FLAME_", StartPosition{32786, 10897, 165, -6110}},
	{"INS_GOD_WRECK_IN_", StartPosition{29427, 264, -770, 1745}},
	{"INS_GOD_WRECK_OUT_", StartPosition{28644, 1257, -247, 1771}},
}

/*
================
Entry

Claim 7.2: four _RefInstance_World_Start_Pos rows map all 22 worlds.
================
*/
func Entry(id int) (World, StartPosition, bool) {
	for _, world := range worlds {
		if world.ID != id {
			continue
		}
		for _, row := range starts {
			if strings.HasPrefix(world.CodeName, row.prefix) {
				return world, row.start, true
			}
		}
		return World{}, StartPosition{}, false
	}
	return World{}, StartPosition{}, false
}

/*
================
WorldByName
================
*/
func WorldByName(code string) (World, bool) {
	for _, world := range worlds {
		if world.CodeName == code {
			return world, true
		}
	}
	return World{}, false
}
