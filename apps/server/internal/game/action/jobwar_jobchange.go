/*
===========================================================================

jobwar_jobchange.go - changing sides under the Job War

Port-only, not native (SRO_JOB_WAR, owner 2026-11-30). Natively a thief
or hunter who withdraws from the guild waits seven days before joining
again and loses the job's grade, experience and alias. While the Job
War is on:

  - the wait is jobWarRejoinWaitMs (30 minutes) from the withdrawal,
    read from the native record (RejoinAtMs less the native seven days),
    so a record written before the switch is read the same way and the
    native wait comes back whole when the event is off;
  - SRO_JOB_CHANGE_COOLDOWN=off lifts the wait (test worlds);
  - a withdrawal keeps the job's grade, experience and alias
    (Character.KeepJob), and joining that league again gives them back;
    a kept alias stays taken meanwhile.

===========================================================================
*/
package action

import (
	"os"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// EnvJobChangeCooldown set to off lifts the Job War's rejoin wait.
	EnvJobChangeCooldown = "SRO_JOB_CHANGE_COOLDOWN"
	// jobWarRejoinWaitMs is the Job War's wait between withdrawing and
	// joining again (owner, 2026-11-30: 30 minutes).
	jobWarRejoinWaitMs = 30 * 60 * 1000
)

/*
================
JobChangeCooldownOffFromEnv

Whether SRO_JOB_CHANGE_COOLDOWN asks to lift the Job War's rejoin wait.
================
*/
func JobChangeCooldownOffFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvJobChangeCooldown))) {
	case "off", "0", "false":
		return true
	}
	return false
}

/*
================
jobRejoinAtMs

When c may join a guild again: the native record's time, or under the
Job War jobWarRejoinWaitMs after the withdrawal it records (0 with the
cooldown off).
================
*/
func (rt *Runtime) jobRejoinAtMs(c *enterworld.Character) int64 {
	if rt.JobWar == nil || c.Job.RejoinAtMs == 0 {
		return c.Job.RejoinAtMs
	}
	if rt.JobChangeCooldownOff {
		return 0
	}
	return c.Job.RejoinAtMs - jobRejoinWaitMs + jobWarRejoinWaitMs
}

/*
================
keepWithdrawnJob

Under the Job War, keeps the job c is withdrawing from for its return.
Called inside the withdrawal's door, before the record is cleared.
================
*/
func (rt *Runtime) keepWithdrawnJob(c *enterworld.Character) {
	if rt.JobWar == nil || c.Job.Type == domain.JobNone {
		return
	}
	c.KeepJob(domain.KeptJob{Type: c.Job.Type, Grade: c.Job.Grade, Exp: c.Job.Exp, Alias: c.Job.Alias})
}

/*
================
restoreKeptJob

Gives back the grade, experience and alias c kept for the league it is
joining (inside the join's door, once c.Job names the new league). A
kept record is taken whether or not the Job War is still on: it is the
character's own.
================
*/
func (rt *Runtime) restoreKeptJob(c *enterworld.Character) {
	kept, ok := c.TakeKeptJob(c.Job.Type)
	if !ok {
		return
	}
	c.Job.Grade, c.Job.Exp, c.Job.Alias = max(kept.Grade, jobStartGrade), kept.Exp, kept.Alias
}

/*
================
jobAliasAnswer

The alias create answer (0xB620 [1][1][alias]), which the client applies
to its job record: sent after a join that gave a kept alias back.
================
*/
func jobAliasAnswer(alias string) wire.Frame {
	payload := wire.NewWriter(3 + len(alias)).U8(1).U8(jobAliasModeCreate).Str(alias).Payload()
	return wire.Frame{Opcode: opJobAliasResponse, Payload: payload}
}

/*
================
keptAliasHolds

Whether other keeps alias for a league it withdrew from.
================
*/
func keptAliasHolds(other *enterworld.Character, alias string) bool {
	for _, kept := range other.KeptJobs() {
		if kept.Alias != "" && strings.EqualFold(kept.Alias, alias) {
			return true
		}
	}
	return false
}
