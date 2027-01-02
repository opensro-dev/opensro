/*
===========================================================================

skilljobs.go - online timed-effect checkpoints and actor admission

Persistent duration advances on the simulation clock and survives reconnect.
Admission restores companion binding and effects before bootstrap projection.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/world/simulation"
	"slices"
	"strings"
	"sync/atomic"
)

/*
================
checkpointSkillJobs
================
*/
func (rt *Runtime) checkpointSkillJobs(c *enterworld.Character, effects []statuseffect.Effect, now int64) bool {
	var jobs []domain.TimedSkillJob
	// Job ownership is independent of effect installation. An absent effect
	// (missing producer or refused restoration) does not prove job retirement.
	// Explicit teardown removes jobs in retireSkillJobs; resident expired or
	// stopped effects are excluded below without reviving their old checkpoint.
	for _, job := range c.TimedSkillJobs {
		resident := false
		for _, effect := range effects {
			if effect.Persistent && effect.SkillID == job.SkillID && effect.InstanceToken == job.Token {
				resident = true
				break
			}
		}
		if !resident && job.RemainingMs != 0 {
			jobs = append(jobs, job)
		}
	}
	for _, e := range effects {
		if e.Persistent && !e.StopRequested && !e.Expired(now) {
			jobs = append(jobs, domain.TimedSkillJob{SkillID: e.SkillID, Token: e.InstanceToken, RemainingMs: e.PersistentRemainingMs(now)})
		}
	}
	changed := len(jobs) != len(c.TimedSkillJobs)
	if !changed {
		for i := range jobs {
			if jobs[i] != c.TimedSkillJobs[i] {
				changed = true
				break
			}
		}
	}
	if changed {
		c.TimedSkillJobs = jobs
	}
	return changed
}

/*
================
retireSkillJobs
================
*/
func (rt *Runtime) retireSkillJobs(c *enterworld.Character, ended []statuseffect.Effect) bool {
	jobs := make([]domain.TimedSkillJob, 0, len(c.TimedSkillJobs))
	for _, job := range c.TimedSkillJobs {
		remove := false
		for _, e := range ended {
			if e.Persistent && e.InstanceToken == job.Token {
				remove = true
				break
			}
		}
		if !remove {
			jobs = append(jobs, job)
		}
	}
	if len(jobs) == len(c.TimedSkillJobs) {
		return false
	}
	c.TimedSkillJobs = jobs
	return true
}

// Called under the division lock before serializing entry. Duplicate bootstrap
// reads retain existing deadlines and tokens; reconnect cannot refresh duration.
/*
================
restoreSkillJobs
================
*/
func (rt *Runtime) restoreSkillJobs(division, name string) {
	c := rt.findCharacter(division, name)
	if c == nil || rt.deps.SkillData() == nil {
		return
	}
	rt.deps.Update(c, "restore-skill-jobs", func() bool {
		if len(c.TimedSkillJobs) == 0 {
			return false
		}
		jobs := append([]domain.TimedSkillJob(nil), c.TimedSkillJobs...)
		var restored []domain.TimedSkillJob
		c.TimedSkillJobs = nil
		nowMs := rt.Now().UnixMilli()
		for _, job := range jobs {
			if job.RemainingMs == 0 {
				continue
			}
			resident := false
			for _, effect := range rt.effects.Snapshot(division, name) {
				if effect.Persistent && effect.SkillID == job.SkillID {
					// Includes pending retirement: admission must not resurrect it.
					job.Token = effect.InstanceToken
					resident = true
					break
				}
			}
			if resident {
				restored = append(restored, job)
				continue
			}
			// A premium package's buff ends with its ticket (below):
			// offline time counts against it, and a ticket that ended
			// while the owner was away takes the buff with it (#5931).
			if end, tied := rt.premiumBuffTicketEnd(c, job.SkillID); tied {
				left := end - nowMs
				if left <= 0 {
					continue
				}
				if left < int64(job.RemainingMs) {
					job.RemainingMs = uint32(left)
				}
			}
			if rt.skillJobCannotEngage(job.SkillID) {
				log.WithFields(log.Fields{"division": division, "character": name, "skill": job.SkillID}).Info("timed skill job dropped: its skill cannot engage (missing, no duration or monster-only)")
				continue
			}
			row, ok := rt.restorableSkillJob(job.SkillID)
			if !ok {
				log.WithFields(log.Fields{"division": division, "character": name, "skill": job.SkillID}).Error("timed skill job retained: execution producer unavailable")
				restored = append(restored, job)
				continue
			}
			if job.RemainingMs < row.EffectDurationMs {
				row.EffectDurationMs = job.RemainingMs
			}
			token := atomic.AddUint32(&rt.castTokenCounter, 1)
			if token == 0 {
				token = atomic.AddUint32(&rt.castTokenCounter, 1)
			}
			if _, applied := rt.commitCharacterEffectWithCheckpoint(division, c, row, token, statuseffect.StateActive, false, EffectPresentation{Phase: 2}, rt.Now().UnixMilli(), false); applied {
				job.Token = token
				job.RemainingMs = row.EffectDurationMs / 1000 * 1000
			} else {
				log.WithFields(log.Fields{"division": division, "character": name, "skill": job.SkillID}).Error("timed skill job retained: effect installation refused")
			}
			restored = append(restored, job)
		}
		c.TimedSkillJobs = restored
		return !slices.Equal(jobs, restored)
	})
}

/*
================
premiumBuffTicketEnd

The wall-clock end of the premium ticket a package buff belongs to. A
premium package starts its ticket (UIU1) and its buff (USU1) together
for one authored period - the buff skill's duration, the ticket's
Param1 and the package's other timed parts all author the same span -
so the ticket's end is the buff's end, though the job's own saved
remainder only ever counted online time. packageBuffsOf makes the same
package-to-buff tie when a switch retires the replaced premium's buff.
Zero/false: the job is no premium package buff, or its ticket is not on
this character's board (its end is then not this function's to know).
================
*/
func (rt *Runtime) premiumBuffTicketEnd(c *enterworld.Character, skillID uint32) (int64, bool) {
	items := rt.deps.ItemReferences()
	if items == nil {
		return 0, false
	}
	seen := map[uint32]bool{}
	for _, work := range c.CompositeJobs {
		if seen[work.PackageRefObjID] {
			continue
		}
		seen[work.PackageRefObjID] = true
		pkg, found := items.ItemRefByID(work.PackageRefObjID)
		if !found || pkg == nil {
			continue
		}
		if end, tied := rt.packageBuffTicketEnd(pkg, c, skillID); tied {
			return end, true
		}
	}
	return 0, false
}

/*
================
packageBuffTicketEnd

The end of a ticket pkg carried, when skillID is one of pkg's buff
skills: each UIU1 entry naming a premium or skill-time ticket is tried
in turn.
================
*/
func (rt *Runtime) packageBuffTicketEnd(pkg *enterworld.ItemRef, c *enterworld.Character, skillID uint32) (int64, bool) {
	items := rt.deps.ItemReferences()
	entries, ok := compositeEntries(pkg)
	if !ok {
		return 0, false
	}
	for _, entry := range entries {
		if entry.tag != compositeUseInternalItem {
			continue
		}
		ticket, found := items.ItemRefByCodename(entry.args[0])
		if !found || ticket == nil {
			continue
		}
		family := admittedItemUseFamily(ticket)
		if family != itemUsePremiumTicket && family != itemUseSkillTimeTicket {
			continue
		}
		if !slices.Contains(rt.packageBuffsOf(pkg, entry.args[0]), skillID) {
			continue
		}
		if end, tied := premiumTicketBoardEnd(c, ticket); tied {
			return end, true
		}
	}
	return 0, false
}

/*
================
premiumTicketBoardEnd

The wall-clock end the named ticket runs to on this character: its
keepers share one end (premiumRemainingMs reads the same fact by
reference); when no keeper survives, the ticket's own premium clock is
the record. False: the ticket is not on the board at all.
================
*/
func premiumTicketBoardEnd(c *enterworld.Character, ticket *enterworld.ItemRef) (int64, bool) {
	var end int64
	for _, job := range c.ParamJobs {
		if job.Codename != ticket.Codename {
			continue
		}
		switch job.Param {
		case paramPremiumExpRate, paramPremiumSkillExpRate, paramDeathExpKept:
			end = max(end, job.EndUnixMs)
		}
	}
	if end > 0 {
		return end, true
	}
	if c.PremiumClock != nil && c.PremiumClock.ItemRefObjID == ticket.RefObjID {
		return c.PremiumClock.EndUnixMs, true
	}
	return 0, false
}

/*
================
restorableSkillJob
================
*/
func (rt *Runtime) restorableSkillJob(skillID uint32) (enterworld.SkillRow, bool) {
	if rt.deps.SkillData() == nil {
		return enterworld.SkillRow{}, false
	}
	row, ok := rt.deps.SkillData().SkillByID(skillID)
	return row, ok && row.TimedJobExecutable()
}

/*
================
skillJobCannotEngage

A saved skill job engages only when its skill exists and authors a
duration: the reference server's keeper makes the job at load only when
the skill engages, and a skill without dura cannot (error 0x3003).
A monster attack can author a duration for its own effects (Isis attack
06 does), but cannot restore a timed player job. Keep unimplemented
player buffs for a later producer.
Live held 15 such jobs (33093, 33095, 33432, 33434, 33472), unchanged
since at least 2026-12-08: ids saved before skill ids were pinned to
their codes (#3935), which this data gives to monster attacks. Kept,
each logged an error at every login and blocked the operator's stat reset.
================
*/
func (rt *Runtime) skillJobCannotEngage(skillID uint32) bool {
	row, ok := rt.deps.SkillData().SkillByID(skillID)
	return !ok || !row.EffectDurationPresent && row.EffectDurationMs == 0 ||
		strings.HasPrefix(row.Codename, "MSKILL_") && !row.TimedJobExecutable()
}

// Native keeper commits each 300 online seconds and on actor teardown. An
// abnormal process loss can recover the last checkpoint, as in that protocol.
/*
================
checkpointOnlineSkillJobs
================
*/
func (rt *Runtime) checkpointOnlineSkillJobs(now int64) {
	// The maintenance barrier waits out every in-flight division operation
	// and blocks new ones; take it only on the ticks with a checkpoint due
	// (#1820: the every-tick barrier showed up as 100-585 ms tick steps).
	if !rt.effects.AnyJobCheckpointDue(now) {
		return
	}
	rt.maintenance.Lock()
	defer rt.maintenance.Unlock()
	for _, batch := range rt.effects.TakeJobCheckpoints(now) {
		if c := rt.findCharacter(batch.DivisionID, batch.CharacterName); c != nil {
			rt.deps.UpdateDeferred(c, "checkpoint-skill-jobs", func() bool {
				return rt.checkpointSkillJobs(c, batch.Effects, now)
			})
		}
	}
}

/*
================
EntryMovementSpeeds
================
*/
func (rt *Runtime) EntryMovementSpeeds(division, name string) (float32, float32) {
	c := rt.characterSnapshot(division, rt.findCharacter(division, name))
	if c == nil {
		return simulation.WalkSpeed, simulation.RunSpeed
	}
	world := rt.Worlds.Snapshot(simulation.WorldKey(division, name), func() simulation.WorldState { return simulation.SeedWorldState(c) })
	return world.MovementSpeeds()
}

// New authenticated admission restores jobs; in-world resets only project them.
/*
================
RestoreTimedSkillJobs
================
*/
func (rt *Runtime) RestoreTimedSkillJobs(division, name string) {
	unlock := rt.lockDivision(division)
	defer unlock()
	rt.restoreEntryState(division, name)
}

/*
================
restoreEntryState

Both admission paths hold the division lock. Production replaces the
fallback hook, so restore and repair before either takes its snapshot.
================
*/
func (rt *Runtime) restoreEntryState(division, name string) {
	rt.restoreCharacterCOS(division, name)
	rt.restoreSpirit(division, name)
	rt.restoreBalloon(division, name)
	rt.restoreSkillJobs(division, name)
	rt.repairBagTradeGoods(division, name)
}

// Claim runtime lifetime before projecting entry effects/speeds. A displaced
// socket can close while the replacement is still loading, before pet binding.
/*
================
AdmitCharacterSession
================
*/
func (rt *Runtime) AdmitCharacterSession(division, name string, session uint64) error {
	unlock := rt.lockDivision(division)
	defer unlock()
	if err := rt.admitPopulationSession(division, name, session); err != nil {
		return err
	}
	rt.restoreEntryState(division, name)
	rt.restorePKRecord(division, name)
	if character := rt.findCharacter(division, name); character != nil {
		rt.resumeVoyage(division, character)
		rt.bindPetSession(division, character, session, false)
	}
	return nil
}
