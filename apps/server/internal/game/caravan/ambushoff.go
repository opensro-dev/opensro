/*
===========================================================================

ambushoff.go - switch that suppresses native trade caravan ambushes

Port-only, custom. The native trade caravan timer spawns a thief or hunter
pack around a loaded transport on a battlefield region. A shard operator
can suppress that spawn without changing the timer, the star table or the
cap: the flag is checked by the spawn owner and returns before any bandit
is drawn or spawned.

SRO_CARAVAN_AMBUSH_OFF "on", "1" or "true" suppresses the native ambush;
unset, "off" or any other value keeps the native spawn.

===========================================================================
*/
package caravan

import (
	"os"
	"strings"
)

// EnvAmbushOff names the switch that suppresses native caravan ambushes.
const EnvAmbushOff = "SRO_CARAVAN_AMBUSH_OFF"

/*
================
AmbushOffFromEnv

Whether the shard suppresses the native caravan ambush spawn. Unset or
"off" is native.
================
*/
func AmbushOffFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvAmbushOff))) {
	case "on", "1", "true":
		return true
	}
	return false
}
