/*
===========================================================================

gacha_sealchances.go - the port-only Magic Pop seal win chances

Owns SRO_MAGIC_POP_SEAL_CHANCES (owner 2026-12-01): the strict
tier=percent parse and its application to a freshly loaded catalogue of
either table generation, so the owner's seal chances land identically on
the v1.696 and the v1.150 machine. Unset keeps the shipped tables.

===========================================================================
*/

package action

import (
	"fmt"
	"os"
	"strconv"
	"strings"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
)

// EnvMagicPopSealChances names the port-only Magic Pop seal win chances
// (owner 2026-12-01), as percents per tier: "star=50,moon=10,sun=5".
// Unset keeps the shipped tables' chances; a named value is applied to
// every sealed prize after the catalog loads
// (gacha.Catalog.ApplySealChances).
const EnvMagicPopSealChances = "SRO_MAGIC_POP_SEAL_CHANCES"

/*
================
MagicPopSealChancesFromEnv

The seal chances of EnvMagicPopSealChances as ChancePer10000 by
enterworld seal tier; named is false while the setting is unset. A
malformed value is an error: a typo must stop the boot, not silently
pay the shipped chances.
================
*/
func MagicPopSealChancesFromEnv() (chances [3]uint32, named bool, err error) {
	text := strings.TrimSpace(os.Getenv(EnvMagicPopSealChances))
	if text == "" {
		return chances, false, nil
	}
	seen := [3]bool{}
	for _, field := range strings.Split(text, ",") {
		name, value, found := strings.Cut(field, "=")
		if !found {
			return chances, false, fmt.Errorf("%s: %q is not tier=percent", EnvMagicPopSealChances, field)
		}
		var tier int
		switch strings.ToLower(strings.TrimSpace(name)) {
		case "star":
			tier = enterworld.SealStar
		case "moon":
			tier = enterworld.SealMoon
		case "sun":
			tier = enterworld.SealSun
		default:
			return chances, false, fmt.Errorf("%s: unknown seal tier %q", EnvMagicPopSealChances, name)
		}
		percent, convErr := strconv.Atoi(strings.TrimSpace(value))
		if convErr != nil || percent < 0 || percent > 100 {
			return chances, false, fmt.Errorf("%s: %s chance %q is not a percent 0..100", EnvMagicPopSealChances, name, value)
		}
		if seen[tier] {
			return chances, false, fmt.Errorf("%s: seal tier %q named twice", EnvMagicPopSealChances, name)
		}
		seen[tier] = true
		chances[tier] = uint32(percent) * (gachaRollDenominator / 100)
	}
	if seen != [3]bool{true, true, true} {
		return chances, false, fmt.Errorf("%s: star, moon and sun must all be named", EnvMagicPopSealChances)
	}
	return chances, true, nil
}

/*
================
MagicPopSealChancesActive

Whether the seal chances are named and parse (public_rules.go reads
it); ConfigureGacha refuses a malformed value at boot, so a shard that
runs at all parses.
================
*/
func MagicPopSealChancesActive() bool {
	_, named, err := MagicPopSealChancesFromEnv()
	return err == nil && named
}

/*
================
applyMagicPopSealChances

Applies EnvMagicPopSealChances to a freshly loaded catalog of either
table generation; a no-op while the setting is unset.
================
*/
func (rt *Runtime) applyMagicPopSealChances(catalog *gacha.Catalog) error {
	chances, named, err := MagicPopSealChancesFromEnv()
	if err != nil {
		return err
	}
	if !named {
		return nil
	}
	if err := catalog.ApplySealChances(rt.deps.ItemReferences(), chances); err != nil {
		return err
	}
	log.Infof("gacha: port-only seal chances active (%s): star %d, moon %d, sun %d per 10000; the shipped tables are untouched",
		EnvMagicPopSealChances, chances[enterworld.SealStar], chances[enterworld.SealMoon], chances[enterworld.SealSun])
	return nil
}
