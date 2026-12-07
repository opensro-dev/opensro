/*
===========================================================================

wiring_sealpity.go - the seal pity rollup sink and rules row (#1690)

Port-only, not native (SRO_SEAL_PITY, owner decision 2026-10-27): with
the rule counting (shadow or on, wired in wiring_gameplay.go), the
gameplay runtime accrues debt, natural and forced drops per (UTC day,
degree, tier); this wiring drains the rollup into the economy history
every few minutes and once at shutdown, and the economy service serves
it to the staff console (/economy/v1/sealpity). Off (default) nothing
counts and the route answers 404. The counters themselves persist on
the characters, so a missing sink loses only the measurement, never a
player's debt.

===========================================================================
*/
package main

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/platform/economy"
)

/*
================
sealPityPublicRule

The seal pity row of the public rules page (public_rules.go), reading
as on only while the shard forces drops.
================
*/
func sealPityPublicRule() publicstats.Rule {
	// Boot refuses a malformed SRO_SEAL_PITY before this page serves,
	// so the error cannot reach here; a bad value reads as off.
	rule, _ := progression.SealPityFromEnv()
	return publicstats.Rule{Flag: progression.EnvSealPity, On: rule.ForcesDrops(),
		Native: "A seal drops only when its own roll wins; dry spells run as long as luck runs.",
		Now:    "Every hunted kill is worth its own chance at a degree-9 Moon or Sun as progress: once your misses add up to one and a half expected drops (only kills close to your level count), the next monster of a tier you are owed pays that Moon or Sun itself, at most one of each per day, and the count starts again.",
		Why:    "Owner decision 2026-10-27 (#1690), so a long dry spell at the top tier ends in a drop the player earned; the original luck returns with one setting."}
}

/*
================
wireSealPityStats
================
*/
func (game *gameplayPlane) wireSealPityStats(application *gameWorldApplication) {
	if !game.items.SealPity.Enabled() {
		return
	}
	if application.economy == nil {
		log.Warnf("seal pity: %s is %s but the economy aggregates are off (%s=0); the counters persist on characters but nothing will be measured",
			progression.EnvSealPity, game.items.SealPity.Mode().Name(), economy.EnvSnapshotHours)
		return
	}
	game.items.SealPityStatsFlush = func(rows []action.SealPityStatRow) error {
		flushed := make([]economy.SealPityStatRow, len(rows))
		for i, row := range rows {
			flushed[i] = economy.SealPityStatRow{DayS: row.DayS, Degree: row.Degree, Tier: row.Tier,
				DebtAccrued: row.DebtAccrued, NaturalDrops: row.NaturalDrops, ForcedDrops: row.ForcedDrops,
				DailyCapHits: row.DailyCapHits, OverThreshold: row.OverThreshold}
		}
		return application.economy.RecordSealPityStats(flushed)
	}
	application.economy.SetSealPityStatsEnabled(true)
	application.sealPityFlush = game.items.FlushSealPityStats
	log.Infof("seal pity: debt and drop rollup by day, degree and tier counted (%s, port-only, not native)", progression.EnvSealPity)
}
