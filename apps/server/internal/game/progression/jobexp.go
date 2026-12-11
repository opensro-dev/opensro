/*
===========================================================================

jobexp.go - a job member's job experience and grade

The server's player job-EXP add and its job-info add. A gain below
grade 7 that reaches the grade's requirement (leveldata column 6 + job - 1
of the grade's row) advances one grade and keeps the remainder; any other
gain accumulates. A loss floors at zero and does nothing when there is no
job experience. Before either, a thief's or hunter's delta also moves the
week's contribution (the job-info contribution add, +0x24, clamped to
0..2,000,000,000; domain.CharacterJob.WeeklyReward), which the weekly close
ranks and pays from the pools. Each change publishes v1.150
0x35EE [u8 job][u8 grade][u32 exp] (v1.188 0x30E6).

QuestJobExp (port-only, custom: the Job War daily) pays a quest's job EXP
as a percent of the current grade's requirement, under a ceiling, through
the job-info add alone: a daily's reward never moves the week's
contribution, which the event's own payouts already moved.

===========================================================================
*/

package progression

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// OpJobExpUpdate is v1.150 CPSMission_OnJobTypeLevelUpdate0x35EE.
	OpJobExpUpdate uint16 = 0x35ee
	// maxJobGrade is the job-info add's grade < 7 gate.
	maxJobGrade = 7
	// maxJobContribution is the contribution add's clamp (TrijobMgr.cpp line 0x132).
	maxJobContribution = 2000000000
	// percentBase turns QuestJobExp's percent into a fraction.
	percentBase = 100
)

/*
================
AddJobExp

The caller owns the character transaction. False: nothing changed (no
job, no curve row, or a loss with no experience to lose).
================
*/
func AddJobExp(c *enterworld.Character, levels enterworld.JobLevelDataSource, delta int64) ([]wire.Frame, bool) {
	if c == nil || c.Job.Type == 0 || delta == 0 || levels == nil {
		return nil, false
	}
	job := &c.Job
	if job.Type != domain.JobTrader {
		job.WeeklyReward = int32(min(max(int64(job.WeeklyReward)+delta, 0), maxJobContribution))
	}
	return addJobInfoExp(c, levels, delta)
}

/*
================
QuestJobExp

A quest's job EXP: percent of the current grade's requirement (the top
grade, which has none, reads the last one), at most ceiling, through the
job-info add without the contribution add. The caller owns the character
transaction. False: nothing changed (no job, no curve row, or nothing to
pay).
================
*/
func QuestJobExp(c *enterworld.Character, levels enterworld.JobLevelDataSource, percent, ceiling int64) ([]wire.Frame, bool) {
	if c == nil || c.Job.Type == 0 || levels == nil || percent <= 0 || ceiling <= 0 {
		return nil, false
	}
	need, ok := levels.JobExpRequired(int64(min(c.Job.Grade, maxJobGrade-1)), c.Job.Type)
	if !ok {
		return nil, false
	}
	gain := min(need*percent/percentBase, ceiling)
	if gain <= 0 {
		return nil, false
	}
	return addJobInfoExp(c, levels, gain)
}

/*
================
addJobInfoExp

The job-info add: a gain below grade 7 that reaches the requirement
advances one grade and keeps the remainder; any other gain accumulates;
a loss floors at zero.
================
*/
func addJobInfoExp(c *enterworld.Character, levels enterworld.JobLevelDataSource, delta int64) ([]wire.Frame, bool) {
	job := &c.Job
	exp := int64(job.Exp)
	if delta < 0 {
		if exp == 0 {
			return nil, false
		}
		job.Exp = uint32(max(0, exp+delta))
		return jobExpFrames(c), true
	}
	// The grade < 7 gate comes before the curve: the grade 7 row holds -1
	// (leveldata keeps no value), so a top-grade gain only accumulates.
	if job.Grade >= maxJobGrade {
		job.Exp = uint32(min(exp+delta, int64(^uint32(0))))
		return jobExpFrames(c), true
	}
	need, ok := levels.JobExpRequired(int64(job.Grade), job.Type)
	if !ok {
		return nil, false
	}
	if exp+delta >= need {
		job.Grade++
		job.Exp = uint32(exp - need + delta)
	} else {
		job.Exp = uint32(exp + delta)
	}
	return jobExpFrames(c), true
}

/*
================
JobExperienceUpdater

The door-free job EXP updater combat calls inside its own character
transaction (a job kill's share).
================
*/
func (rt *Runtime) JobExperienceUpdater() func(*enterworld.Character, int64) ([]wire.Frame, bool) {
	return func(c *enterworld.Character, delta int64) ([]wire.Frame, bool) {
		levels, _ := rt.deps.LevelData().(enterworld.JobLevelDataSource)
		return AddJobExp(c, levels, delta)
	}
}

/*
================
QuestJobExperienceUpdater

The door-free QuestJobExp a quest turn-in calls inside its reward
transaction (port-only, custom: the Job War daily).
================
*/
func (rt *Runtime) QuestJobExperienceUpdater() func(c *enterworld.Character, percent, ceiling int64) ([]wire.Frame, bool) {
	return func(c *enterworld.Character, percent, ceiling int64) ([]wire.Frame, bool) {
		levels, _ := rt.deps.LevelData().(enterworld.JobLevelDataSource)
		return QuestJobExp(c, levels, percent, ceiling)
	}
}

/*
================
jobExpFrames
================
*/
func jobExpFrames(c *enterworld.Character) []wire.Frame {
	payload := wire.NewWriter(6).U8(c.Job.Type).U8(c.Job.Grade).U32(c.Job.Exp).Payload()
	return []wire.Frame{{Opcode: OpJobExpUpdate, Payload: payload}}
}
