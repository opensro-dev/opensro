/*
===========================================================================

shipwreck90.go - the Shipwreck's 91-100 band admits level 90 (port-only)

Port-only, not native (owner 2026-12-04). The v1.188 server refuses a
character below a world's ENTER_LIMIT_CONDITION_LEVEL_MINIMUM_NUM:
TeleportCondition_Evaluate (0x609C30) returns transfer status 0x14, which
0x5F9950 maps to 0x1C2C. The Shipwreck's lower band authors 91, so at
the level-90 cap a character can be dealt the band's pillar (killer
77-107, pillar.go) and its Holes but can never use them.

SRO_SHIPWRECK_FROM_90 lowers that band's minimum to 90: the four
91-100 Shipwreck worlds (ids 77-80) at the gate and party summon
(Band), and their Holes at use (HoleMinimum). Every other band, the top
of every band and the 101-110 Shipwreck keep their authored levels.
"off" is native.

===========================================================================
*/
package temple

import (
	"os"
	"strings"
)

// EnvShipwreckFrom90 switches the 91-100 Shipwreck's minimum to 90.
const EnvShipwreckFrom90 = "SRO_SHIPWRECK_FROM_90"

const (
	// shipwreckEarlyMinimum is the minimum the rule admits: the native
	// level cap.
	shipwreckEarlyMinimum = 90
	// shipwreckLowerBandMinimum is the 91-100 band's authored minimum,
	// the only minimum the rule lowers.
	shipwreckLowerBandMinimum = 91
	// shipwreckLowerBandFirstWorld and shipwreckLowerBandLastWorld are
	// the 91-100 Shipwreck worlds (INS_GOD_WRECK_*_91_100_LEVEL_1..4).
	shipwreckLowerBandFirstWorld = 77
	shipwreckLowerBandLastWorld  = 80
)

/*
================
ShipwreckFrom90Enabled
================
*/
func ShipwreckFrom90Enabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvShipwreckFrom90))) {
	case "1", "on", "true":
		return true
	}
	return false
}

/*
================
EnterMinimum

The minimum level worldID admits, given its authored minimum: 90 for
the 91-100 Shipwreck while the rule is on, the authored value
otherwise.
================
*/
func EnterMinimum(worldID, authored int) int {
	if worldID < shipwreckLowerBandFirstWorld || worldID > shipwreckLowerBandLastWorld {
		return authored
	}
	if authored != shipwreckLowerBandMinimum || !ShipwreckFrom90Enabled() {
		return authored
	}
	return shipwreckEarlyMinimum
}

/*
================
HoleMinimum

The minimum level a Dimension Hole bound for worldID accepts, given its
item's Param3. The Hole and the world it opens share one band, so the
rule lowers both together.
================
*/
func HoleMinimum(worldID int, param3 float64) float64 {
	return float64(EnterMinimum(worldID, int(param3)))
}
