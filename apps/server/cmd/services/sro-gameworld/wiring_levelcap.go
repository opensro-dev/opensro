/*
===========================================================================

wiring_levelcap.go - the shard's max level on the progression runtime

wiring_gameplay.go is at the source-size limit, so the max-level lookup
lives here, with the beta growth bands that go with it and the boot
warnings for content above the max. The native cap is
progression.LevelCap; the max above it is port-only, not native and off
by default (owner 2026-10-27: the cap-110 expansion names it when it
ships, #1751; owner 2026-11-30: the 100 stop; owner 2026-12-06:
SRO_MAX_LEVEL names any level, SRO_LEVEL_CAP kept as its alias, and
content above the max warns at boot and stays, #5013). A malformed
SRO_BETA_GROWTH_BANDS refuses the boot.

===========================================================================
*/
package main

import (
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/config/shardsettings"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/world/monster"
)

// arabiaOpenLevel is the level Arabia's content opens at: its monsters
// run 120-130 (world/monster's arabia.go), its quests open at 121
// (buildQuestDataAsset.mjs), and the owner set the reachability bar
// there (2026-12-06, #5013), so a max below it warns.
var arabiaOpenLevel = shardsettings.Lookup(monster.EnvArabia).MinLevel

/*
================
applyLevelCap

Sets the runtime's level limit from the environment and says so when it
differs from the native cap; refuses a malformed growth band list rather
than running the all-pace fallback silently. When the two spellings of
the max disagree, the numeric one has already won in the resolution;
the boot names the disagreement instead of hiding it.
================
*/
func applyLevelCap(stats *progression.Runtime) error {
	resolution, err := progression.MaxLevelFromEnv()
	if err != nil {
		return err
	}
	if _, err := progression.GrowthBandsFromEnv(); err != nil {
		return err
	}
	if _, err := progression.HuntSkillFloorFromEnv(); err != nil {
		return err
	}
	stats.LevelLimit = resolution.Level
	if resolution.Conflict {
		log.Warnf("progression: %s names max level %d but %s names %d; %s wins - set one spelling (#5013)",
			resolution.Source, resolution.Level, resolution.OtherSource, resolution.Other, resolution.Source)
	}
	if resolution.Level != progression.LevelCap {
		source := resolution.Source
		if source == "" {
			source = progression.EnvMaxLevel
		}
		log.Infof("progression: level cap %d with the installed v1.150 curve (%s)", resolution.Level, source)
	}
	return nil
}

/*
================
unreachableContentWarnings

The boot lines for loaded content no character at the shard's max
level can reach (owner 2026-12-06, #5013): content above the max
warns and stays - nothing here refuses, clamps or removes it. Arabia
imported under a max below the level it opens at is the named case;
any loaded quest above the max counts the same way.
================
*/
func unreachableContentWarnings(limit int64, defs []*quest.Definition, arabiaEnabled bool) []string {
	var lines []string
	if count, highest := quest.CountAboveLevel(defs, limit); count > 0 {
		noun := "quests"
		if count == 1 {
			noun = "quest"
		}
		lines = append(lines, fmt.Sprintf("progression: %d loaded %s ask for a level above the max level %d (highest %d); they stay loaded but cannot be taken",
			count, noun, limit, highest))
	}
	if arabiaEnabled && limit < arabiaOpenLevel {
		lines = append(lines, fmt.Sprintf("progression: Arabia is imported but unreachable: it opens at level %d, above the max level %d; its content stays loaded",
			arabiaOpenLevel, limit))
	}
	return lines
}

/*
================
warnUnreachableContent

unreachableContentWarnings, logged once each at boot. The shard's own
settings chose the cap and the content, so the lines are information.
================
*/
func warnUnreachableContent(limit int64, defs []*quest.Definition, arabiaEnabled bool) {
	for _, line := range unreachableContentWarnings(limit, defs, arabiaEnabled) {
		log.Info(line)
	}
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
