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

// flamePrefix names the Flame Mountain worlds, whose interior the client
// does not ship yet (docs/features/GOD.md).
const flamePrefix = "INS_GOD_FLAME_"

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
IsFlame

Whether a temple world is one of Flame Mountain's. Port-only use: entry
to these is refused until the Flame interior slice ships.
================
*/
func IsFlame(world World) bool {
	return strings.HasPrefix(world.CodeName, flamePrefix)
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
