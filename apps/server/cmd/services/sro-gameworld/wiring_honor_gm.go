/*
===========================================================================

wiring_honor_gm.go - /HONOR, Activity Honor's GM tooling

Port-only, not native (SRO_ACTIVITY_HONOR). The GM lane (gmcommand/honor.go)
carries the typed text here:

	/HONOR eval             run the current period's evaluation now; its
	                        audit row (honor_evaluation_runs) names the GM
	                        and the grants it replaced
	/HONOR <name>           show the character's weekly score, balance and grant
	/HONOR <name> <points>  award points from source "gm" (both counters)

Each GM award gets its own reference, so the duplicate guard never
swallows a deliberate repeat; the ledger keeps who granted what.

===========================================================================
*/
package main

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
)

// gmHonorMaxAward bounds one GM award, as /SILK bounds its grant.
const gmHonorMaxAward = 1_000_000

/*
================
gmHonor

What /HONOR needs: the engine (nil on a native shard) and the
character lookup.
================
*/
type gmHonor struct {
	engine *honor.Engine
	deps   *enterworld.Deps
}

/*
================
HonorGM
================
*/
func (owner gmLaneOwner) HonorGM(division, gm, text string) (string, bool) {
	h := owner.honor
	if h.engine == nil {
		return "activity honor is off (" + honor.EnvEnabled + ")", false
	}
	fields := strings.Fields(text)
	switch {
	case len(fields) == 1 && strings.EqualFold(fields[0], "eval"):
		run, err := h.engine.EvaluateNow(gm)
		if err != nil {
			return "evaluation failed: " + err.Error(), false
		}
		period := time.UnixMilli(run.EpochMs).UTC().Format("2006-01-02 15:04 UTC")
		if run.Rerun {
			return fmt.Sprintf("re-evaluated the %s period: %d grants (replaced %d), logged as %s", period, run.Placements, run.Replaced, gm), true
		}
		return fmt.Sprintf("evaluated the %s period: %d grants, logged as %s", period, run.Placements, gm), true
	case len(fields) == 1 || len(fields) == 2:
	default:
		return "usage: /HONOR eval | /HONOR <name> [points]", false
	}
	c := h.deps.CharacterByName(division, fields[0])
	if c == nil || c.DeletePending {
		return "no character " + fields[0], false
	}
	if len(fields) == 1 {
		return fmt.Sprintf("%s: week %d, balance %d, buff tier %d", c.Name, h.engine.Weekly(c), h.engine.Balance(c), h.engine.Entitlement(c.ID)), true
	}
	points, err := strconv.ParseInt(fields[1], 10, 64)
	if err != nil || points < 1 || points > gmHonorMaxAward {
		return fmt.Sprintf("points must be 1..%d", gmHonorMaxAward), false
	}
	result, err := h.engine.Award(honor.Award{
		CharacterID: c.ID,
		Source:      honor.SourceGM,
		Ref:         fmt.Sprintf("%s@%d", gm, time.Now().UnixNano()),
		Points:      points,
	})
	if err != nil {
		return "award failed: " + err.Error(), false
	}
	return fmt.Sprintf("%s +%d: week %d, balance %d", c.Name, result.Granted, result.Weekly, result.Balance), true
}
