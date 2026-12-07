/*
===========================================================================

suncurve.go - the field Sun curve fix (port-only, not native)

Port-only, not native (owner 2026-12-01). In the native rare table the
degree-8 Seal of Sun class is narrower than the degree-9 one (7 pockets
against 29 at the top levels), so a level-71 monster's Sun expects more
kills than a level-88 one's: the higher degree is the easier Sun. With
SRO_SUN_CURVE_FIX on, the degree-8 Sun class of every rare row is widened
to the degree-9 class's effective width (loot raises it to a floor of 10
pockets: degree 9's 29 land at a Sun keep of 1/3 under the beta seal
rates, degree 8 keeps its full 3/3), so a field Sun expects the same
kills at either degree and no degree is the better Sun farm. Every other
class keeps its native width. Off, every row is native.

===========================================================================
*/
package progression

import (
	"os"
	"strings"
)

// EnvSunCurveFix turns the degree-8 Sun widening on ("on", "1", "true").
const EnvSunCurveFix = "SRO_SUN_CURVE_FIX"

/*
================
SunCurveFixFromEnv
================
*/
func SunCurveFixFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvSunCurveFix))) {
	case "on", "1", "true":
		return true
	}
	return false
}
