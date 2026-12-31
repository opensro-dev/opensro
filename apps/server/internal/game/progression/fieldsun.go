/*
===========================================================================

fieldsun.go - how rarely an ordinary monster drops a degree-10 Sun

Port-only, custom (owner 2026-12-24). No rare row of the class table holds a
degree-10 Seal of Sun, so only a unique's guaranteed reward drops one.
SRO_FIELD_SUN_KILLS names a number of kills N: every kill of an ordinary
monster of level 91 or more then leaves one with chance 1/N
(action/fieldsun.go). The chance is its own roll, outside the shard's drop
rates, so a change of those never moves the Sun supply.

The deployed N is measured, not guessed: the shard's kill statistics count
about 7.4 million kills a week, about 87% of them on such a monster and
within the level gap, and the owner asked for about five Suns a week.
Unset, "off" or 0 rolls nothing.

===========================================================================
*/
package progression

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

// EnvFieldSunKills names the kills one field Sun is expected to take.
const EnvFieldSunKills = "SRO_FIELD_SUN_KILLS"

// maxFieldSunKills bounds the setting to the roll's own domain, two 15-bit
// draws: a larger number could not be drawn evenly.
const maxFieldSunKills = 1 << 30

/*
================
FieldSunKillsFromEnv

The kills one field Sun takes, 0 when off. A malformed value is an error: a
typo must stop the boot, not silently change the supply.
================
*/
func FieldSunKillsFromEnv() (uint32, error) {
	value := strings.ToLower(strings.TrimSpace(os.Getenv(EnvFieldSunKills)))
	if value == "" || value == "off" {
		return 0, nil
	}
	kills, err := strconv.ParseUint(value, 10, 32)
	if err != nil || kills > maxFieldSunKills {
		return 0, fmt.Errorf("%s=%q: want off or a number of kills up to %d", EnvFieldSunKills, value, maxFieldSunKills)
	}
	return uint32(kills), nil
}
