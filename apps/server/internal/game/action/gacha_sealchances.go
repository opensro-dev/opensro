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

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/progression"
)

// EnvMagicPopSealChances names the port-only Magic Pop seal win chances
// (owner 2026-12-01), as percents per tier with up to two decimals:
// "star=50,moon=5,sun=2.5" (owner 2026-12-06: half the unique chances).
// Unset keeps the shipped tables' chances; a named value is applied to
// every sealed prize after the catalog loads
// (gacha.Catalog.ApplySealChances).
const EnvMagicPopSealChances = "SRO_MAGIC_POP_SEAL_CHANCES"

// hundredthsOfAPercentScale is the hundredths in a whole roll: a chance
// in hundredths of a percent scales to gachaRollDenominator by it.
const hundredthsOfAPercentScale = 10000

// magicPopSealTiers names each seal tier by its index (enterworld.SealStar,
// SealMoon, SealSun) as the knob spells it.
var magicPopSealTiers = [3]string{"star", "moon", "sun"}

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
	hundredthsByTier, err := progression.SealHundredths(EnvMagicPopSealChances, os.Getenv(EnvMagicPopSealChances), magicPopSealTiers[:]...)
	if err != nil || len(hundredthsByTier) == 0 {
		return chances, false, err
	}
	for tier, name := range magicPopSealTiers {
		hundredths, ok := hundredthsByTier[name]
		if !ok {
			return chances, false, fmt.Errorf("%s: star, moon and sun must all be named", EnvMagicPopSealChances)
		}
		chances[tier] = hundredths * (gachaRollDenominator / hundredthsOfAPercentScale)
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
