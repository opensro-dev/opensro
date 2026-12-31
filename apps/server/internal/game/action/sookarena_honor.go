/*
===========================================================================

sookarena_honor.go - the Activity Honor a Survival Arena run pays

Port-only, custom (owner 2026-12-16). A finished run (a win or a death)
that killed at least one monster pays the runner Activity Honor beside
its gold: 20 at level 80 or above, 10 below, the split the unique hunts
and Capture the Flag use. The arena's three entries a day bound it.
The award is one engine call under the run's own reference, so a
repeated end of the same run pays once; without the honor engine
(SRO_ACTIVITY_HONOR off) nothing is paid.

===========================================================================
*/
package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
)

const (
	// SookArenaHonorLow and SookArenaHonorHigh are a finished run's
	// honor below and at or above SookArenaHonorHighLevel.
	SookArenaHonorLow  = 10
	SookArenaHonorHigh = 20
	// SookArenaHonorHighLevel is the level the high award starts at,
	// the floor of Capture the Flag's high brackets.
	SookArenaHonorHighLevel = 80
	// sookArenaHonorRef names one run: division, instance and start.
	sookArenaHonorRef = "sook/%s/%d/%d"
)

/*
================
sookArenaHonorPoints

The honor a run of kills pays a runner of level, or 0 for no kill.
================
*/
func sookArenaHonorPoints(level uint8, kills int) int64 {
	if kills <= 0 {
		return 0
	}
	if level >= SookArenaHonorHighLevel {
		return SookArenaHonorHigh
	}
	return SookArenaHonorLow
}

/*
================
paySookArenaHonor

Pays a finished run's honor. Called after the gold payout's door has
closed: the engine takes its own store door.
================
*/
func (rt *Runtime) paySookArenaHonor(run *sookArenaRun, c *enterworld.Character) {
	if rt.HonorAwards == nil || c == nil || c.ID <= 0 {
		return
	}
	points := sookArenaHonorPoints(characterLevelByte(c), run.program.Kills)
	if points == 0 {
		return
	}
	ref := fmt.Sprintf(sookArenaHonorRef, run.division, run.lease.ID, run.program.Started)
	award := honor.Award{CharacterID: c.ID, Source: honor.SourceSurvivalArena, Ref: ref, Points: points}
	if _, err := rt.HonorAwards.Award(award); err != nil {
		log.WithError(err).Warn("survival arena honor: award refused")
	}
}
