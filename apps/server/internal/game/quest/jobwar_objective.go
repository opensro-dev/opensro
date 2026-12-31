/*
===========================================================================

jobwar_objective.go - the Job War daily's objective: taking part in a run

Port-only, custom. An ObjectiveJobWar quest has one step, done when the
character took part in a Job War run on the daily's day: the event
credited it a hunter base (eleven minutes beside the caravan) or a thief
sale (the run's goods resold at Thief Town). The event writes each
credit's key and day into the character's record (game/action PayJobWar),
so the record alone answers (jobwar.ParticipatedOn): no store of the
quest's own, and an offline earner's credit at its next world entry
completes the daily as a live one does.

The progress is a one-step counter, as a kill objective's: set at the
acceptance (a run done before the quest was taken counts) and by
JobWarUpdater, which PayJobWar runs inside its door after a credit.
Nothing lowers it: a daily once done stays done until it is turned in.

===========================================================================
*/
package quest

import (
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
)

const (
	// jobWarObjectiveCount is the one step an ObjectiveJobWar quest has.
	jobWarObjectiveCount = 1
	// jobWarDayFormat prints a packed YYYYMMDD day as the paid entries'
	// credit day (jobwar.PaidDateLayout).
	jobWarDayFormat = "%08d"
)

/*
================
Runtime.jobWarProgress

The objective's progress for c on the daily's day: 1 when the record
holds a participation credited that day, else 0.
================
*/
func (rt *Runtime) jobWarProgress(c *enterworld.Character) uint32 {
	if c == nil || !jobwar.ParticipatedOn(c.PaidJobWarKeys(), fmt.Sprintf(jobWarDayFormat, rt.dailyToday())) {
		return 0
	}
	return jobWarObjectiveCount
}

/*
================
Runtime.JobWarUpdater

The updater PayJobWar runs inside its door once a payout is credited:
every active ObjectiveJobWar quest not yet done is completed when the
record now shows a participation that day, and its progress is sent.
Opens no door of its own.
================
*/
func (rt *Runtime) JobWarUpdater() func(*enterworld.Character) ([]wire.Frame, bool) {
	return func(c *enterworld.Character) ([]wire.Frame, bool) {
		if c == nil || c.DeletePending || rt.jobWarProgress(c) == 0 {
			return nil, false
		}
		frames := rt.creditRoadEscort(c)
		for index, record := range c.ActiveQuests {
			def, ok := rt.Defs.ByRefID(record.RefID)
			if !ok || def.Objective != ObjectiveJobWar || recordProgress(record) >= jobWarObjectiveCount {
				continue
			}
			updated, _ := withJournalTargets(c, def, BuildActiveQuestRecord(def, jobWarObjectiveCount))
			c.ActiveQuests[index] = updated
			frames = append(frames, missionProgressFrames(def, record, updated)...)
		}
		return frames, len(frames) > 0
	}
}

/*
================
holdsRewardJob

Whether c can take def's job EXP: a quest paying none always can; one
paying some needs a hunter or a thief job (the Job War's two sides), so
the experience never lands in a trader's job or nowhere.
================
*/
func holdsRewardJob(c *enterworld.Character, def *Definition) bool {
	if def.RewardJobExp <= 0 {
		return true
	}
	return c.Job.Type == domain.JobHunter || c.Job.Type == domain.JobThief
}

/*
================
Runtime.payJobExperience

Pays def's job EXP inside the reward transaction. A refused grant puts
the job record back and refuses the turn-in, so the daily is kept for a
later one; /COMPQ (force) completes without it instead, as it does at
the level cap, and skips it outside a hunter or thief job.
================
*/
func (rt *Runtime) payJobExperience(c *enterworld.Character, def *Definition, force bool) ([]wire.Frame, error) {
	if def.RewardJobExp <= 0 || force && !holdsRewardJob(c, def) {
		return nil, nil
	}
	job := c.Job
	var frames []wire.Frame
	applied := false
	if rt.ApplyJobExperience != nil {
		frames, applied = rt.ApplyJobExperience(c, def.RewardJobExpPercent, def.RewardJobExp)
	}
	if applied {
		return frames, nil
	}
	c.Job = job
	if force {
		return nil, nil
	}
	return nil, fmt.Errorf("quest reward: %s (id %d) job EXP could not be applied", def.Codename, def.RefID)
}
