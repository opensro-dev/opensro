/*
===========================================================================

v1696.go - the v1.696 social features switch

Port-only, not native. One shard switch, SRO_V1696_SOCIAL (owner,
2026-12-03), gates every party, guild and community action the v1.696
interface adds over the v1.150 wire. Off, the native default, registers
none of their handlers, so a request gets the answer any unknown request
gets. The world reference tells the browser the switch is on
(v1696Social), and the client enables a control only when that field is
there and its v1.696 interface option is on.

===========================================================================
*/
package social

import (
	"os"
	"strings"
)

// EnvV1696Social turns the v1.696 social features on ("on", "1", "true").
const EnvV1696Social = "SRO_V1696_SOCIAL"

/*
================
V1696SocialFromEnv

Read once at boot by the GameWorld's wiring.
================
*/
func V1696SocialFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvV1696Social))) {
	case "on", "1", "true":
		return true
	}
	return false
}
