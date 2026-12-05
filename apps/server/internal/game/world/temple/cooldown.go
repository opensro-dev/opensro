/*
===========================================================================

cooldown.go - the Forgotten World's re-entry cooldown (port-only setting)

Port-only, not native (owner 2026-12-04). The v1.188 rows give the
Dimension Hole's COOLTIME and the GROUP_INS_GOD re-entry keeper the same
300 minutes (CooldownMs, forgotten-world-entry-v1188.md claims 4.2 and
7.1). On a small shard a death or a short run then ends a player's
evening, so SRO_FORGOTTEN_WORLD_COOLDOWN_MINUTES names one length for both.

The Hole's half is written into the item rows at build time
(scripts/content/temple_entry_import.py), so the client's own reuse
clock and the server's item gate read one value. The keeper's half is
server-only and read here. Unset, or any value that is not a whole
number of minutes in range, is the native 300.

===========================================================================
*/
package temple

import (
	"os"
	"strconv"
	"strings"
)

// EnvCooldownMinutes names the Hole and re-entry cooldown in minutes.
const EnvCooldownMinutes = "SRO_FORGOTTEN_WORLD_COOLDOWN_MINUTES"

const (
	// minuteMs is one minute in the clock's milliseconds.
	minuteMs int64 = 60 * 1000
	// minCooldownMinutes and maxCooldownMinutes bound a named length:
	// at least one minute, at most the native 300.
	minCooldownMinutes = 1
	maxCooldownMinutes = 300
)

/*
================
EntryCooldownMs

The re-entry keeper's length: the named minutes while
SRO_FORGOTTEN_WORLD_COOLDOWN_MINUTES holds a whole number from 1 to
300, the native CooldownMs otherwise.
================
*/
func EntryCooldownMs() int64 {
	minutes, err := strconv.Atoi(strings.TrimSpace(os.Getenv(EnvCooldownMinutes)))
	if err != nil || minutes < minCooldownMinutes || minutes > maxCooldownMinutes {
		return CooldownMs
	}
	return int64(minutes) * minuteMs
}
