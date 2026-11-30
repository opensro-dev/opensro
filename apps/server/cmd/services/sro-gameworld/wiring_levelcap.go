/*
===========================================================================

wiring_levelcap.go - the optional level cap on the progression runtime

wiring_gameplay.go is at the source-size limit, so the SRO_LEVEL_CAP lookup
lives here, with the beta growth bands that go with it. The native cap is
progression.LevelCap; the 100 and 110 caps are port-only, not native and
off by default (owner 2026-10-27: the cap-110 expansion names it when it
ships, #1751; owner 2026-11-30: the 100 stop). A malformed
SRO_BETA_GROWTH_BANDS refuses the boot.

===========================================================================
*/
package main

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/progression"
)

/*
================
applyLevelCap

Sets the runtime's level limit from the environment and says so when it
differs from the native cap; refuses a malformed growth band list rather
than running the all-pace fallback silently.
================
*/
func applyLevelCap(stats *progression.Runtime) error {
	limit, err := progression.LevelCapFromEnv()
	if err != nil {
		return err
	}
	if _, err := progression.GrowthBandsFromEnv(); err != nil {
		return err
	}
	stats.LevelLimit = limit
	if limit != progression.LevelCap {
		log.Infof("progression: level cap %d with the installed v1.150 curve (%s)", limit, progression.EnvLevelCap)
	}
	return nil
}

/*
================
publishedLevelCap

The cap the world-entry blob publishes: the configured cap itself when
it differs from the native one, and nothing (0) at the native cap, so
the native blob stays byte-identical (#1749).
================
*/
func publishedLevelCap(limit int64) int64 {
	if limit == progression.LevelCap {
		return 0
	}
	return limit
}
