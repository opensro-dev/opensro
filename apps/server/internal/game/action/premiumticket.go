/*
===========================================================================

premiumticket.go - the premium time tickets

The gold, silver and EXP-help tickets (3/3/13/4) and the skill time
service tickets (3/3/13/5) are native special-consumable cases 3 and 4: each refuses while a
premium job already runs (0x1894) and otherwise starts an owner timed job
(type 3, or 9 for the skill tickets) for Param1 seconds. The tickets carry
Param4 (EXP +%) and Param5 (skill EXP +%); the kill-reward distributor
adds ParamKeeper 0xBA and 0xCA to every award, so the port raises
those two keepers as param jobs (paramjob.go), shown on the client's
param-job board like any other.

Param3 is the daily allotment in milliseconds: the keepers apply only
while the day's allotment lasts (premiumclock.go). Param2 is the EXP a
death keeps
(the premium keeper's ParamKeeper 0x101, read by the death penalty);
every shipped ticket authors zero, and a nonzero one raises it as
a third param job.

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

// EnvPremiumUpgrade turns the port-only premium switch-over on ("on",
// "1", "true"): a premium used while another runs replaces it and
// inherits its remaining time (premiumUpgradePlan), instead of the
// native 0x1894 refusal - unless the new ticket is the weaker grade,
// which keeps the refusal (owner 2026-12-07, #5962). Default off is
// native (#1624, #3146, owner 2026-12-03: players switch over).
const EnvPremiumUpgrade = "SRO_PREMIUM_UPGRADE"

/*
================
PremiumUpgradeFromEnv
================
*/
func PremiumUpgradeFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvPremiumUpgrade))) {
	case "on", "1", "true":
		return true
	}
	return false
}

// errCodePremiumActive is the low byte of the native 0x1894.
const errCodePremiumActive uint8 = 0x94

// premiumMsPerSecond turns a ticket's authored seconds (Param1) into the
// job clocks' milliseconds.
const premiumMsPerSecond = 1000

/*
================
premiumTicketPlan

The keepers and the daily clock a ticket starts (native cases 3 and 4,
or a premium package's UIU1 entry). skillOnly is case 4: the skill time
service raises only the skill-EXP keeper.
================
*/
func premiumTicketPlan(ref *enterworld.ItemRef, nowMs int64, skillOnly bool) ([]domain.ParamJob, *domain.PremiumClock, bool) {
	seconds, _ := ref.NativeFields.Lookup("itemParam1_29c")
	expPercent, _ := ref.NativeFields.Lookup("itemParam4_2a8")
	skillPercent, _ := ref.NativeFields.Lookup("itemParam5_2ac")
	keepPercent, _ := ref.NativeFields.Lookup("itemParam2_2a0")
	dailyMs, _ := ref.NativeFields.Lookup("itemParam3_2a4")
	if seconds <= 0 || dailyMs <= 0 {
		return nil, nil, false
	}
	end := nowMs + int64(seconds)*premiumMsPerSecond
	var jobs []domain.ParamJob
	if !skillOnly && expPercent > 0 {
		jobs = append(jobs, domain.ParamJob{ItemRefObjID: ref.RefObjID, Codename: ref.Codename,
			Param: paramPremiumExpRate, Value: int64(expPercent), EndUnixMs: end})
	}
	if skillPercent > 0 {
		jobs = append(jobs, domain.ParamJob{ItemRefObjID: ref.RefObjID, Codename: ref.Codename,
			Param: paramPremiumSkillExpRate, Value: int64(skillPercent), EndUnixMs: end})
	}
	if !skillOnly && keepPercent > 0 {
		jobs = append(jobs, domain.ParamJob{ItemRefObjID: ref.RefObjID, Codename: ref.Codename,
			Param: paramDeathExpKept, Value: int64(keepPercent), EndUnixMs: end})
	}
	if len(jobs) == 0 {
		return nil, nil, false
	}
	return jobs, newPremiumClock(ref.RefObjID, nowMs, end, int64(dailyMs)), true
}

/*
================
premiumRunning

The native 0x1894 test: a premium job already runs.
================
*/
func premiumRunning(c *enterworld.Character, nowMs int64) bool {
	for _, job := range c.ParamJobs {
		if (job.Param == paramPremiumExpRate || job.Param == paramPremiumSkillExpRate) && job.EndUnixMs > nowMs {
			return true
		}
	}
	return false
}

/*
================
runningPremium

The ticket of the premium now running, if any: the reference its live
EXP or skill-EXP keeper names.
================
*/
func (rt *Runtime) runningPremium(c *enterworld.Character, nowMs int64) (*enterworld.ItemRef, bool) {
	for _, job := range c.ParamJobs {
		if job.EndUnixMs <= nowMs {
			continue
		}
		if job.Param != paramPremiumExpRate && job.Param != paramPremiumSkillExpRate {
			continue
		}
		return rt.deps.ItemReferences().ItemRefByCodename(job.Codename)
	}
	return nil, false
}

/*
================
premiumTicketGrade

A premium ticket's grade among tickets of the same rates: its daily
allotment (Param3, milliseconds) first, then its course (Param1,
seconds). The rates themselves are premiumRateBelow's.
================
*/
func premiumTicketGrade(ref *enterworld.ItemRef) (dailyMs int64, seconds int64) {
	daily, _ := ref.NativeFields.Lookup("itemParam3_2a4")
	course, _ := ref.NativeFields.Lookup("itemParam1_29c")
	return int64(daily), int64(course)
}

/*
================
premiumRateBelow

True when the incoming ticket raises EXP (Param4) or skill EXP (Param5)
by less than the running one does. Only a rate both tickets carry is
compared, so the skill tickets, which author no EXP rate, still switch
with the full ones. The shipped rates are 50, 60 and 100, and the 60%
and 100% EXP helpers share one allotment and course.
================
*/
func premiumRateBelow(incoming *enterworld.ItemRef, running *enterworld.ItemRef) bool {
	for _, param := range [...]string{"itemParam4_2a8", "itemParam5_2ac"} {
		in, _ := incoming.NativeFields.Lookup(param)
		run, _ := running.NativeFields.Lookup(param)
		if in > 0 && in < run {
			return true
		}
	}
	return false
}

/*
================
premiumGradeBelow

True when the incoming ticket is the weaker grade and so must not
cancel the running one: a lower rate, a smaller daily allotment, or
the same allotment over a shorter course. Equal is not weaker. A higher
rate alone does not win: the replaced ticket's time is credited, so a
one-day 100% helper would turn weeks of a 60% ticket into weeks at 100%.
================
*/
func premiumGradeBelow(incoming *enterworld.ItemRef, running *enterworld.ItemRef) bool {
	if premiumRateBelow(incoming, running) {
		return true
	}
	inDaily, inSeconds := premiumTicketGrade(incoming)
	runDaily, runSeconds := premiumTicketGrade(running)
	if inDaily != runDaily {
		return inDaily < runDaily
	}
	return inSeconds < runSeconds
}

/*
================
premiumUpgradePlan

Port-only, not native (SRO_PREMIUM_UPGRADE): native refuses every
premium ticket while one runs (0x1894; the item-use handler's cases 3
and 4 and the package entry, 0049c2b0). With the flag on a player may
switch over: a premium used while another runs replaces it and the
replaced ticket's unused time is credited onto the new one
(creditPremiumPlan), so a switch never costs paid time (owner
2026-12-03, Discord report "the yellow hand won't let me activate
Premium Plus"; #1624 and #3146 allowed only a higher grade). A weaker
ticket never cancels a stronger one, though: below the running grade
the native refusal stands and nothing is consumed (owner 2026-12-07,
#5962). Returns the running ticket to retire, or nil when the native
refusal stands (flag off, a weaker incoming ticket, or a running keeper
whose ticket no longer resolves).
================
*/
func (rt *Runtime) premiumUpgradePlan(c *enterworld.Character, nowMs int64, incoming *enterworld.ItemRef) *enterworld.ItemRef {
	if !rt.PremiumUpgrade {
		return nil
	}
	running, ok := rt.runningPremium(c, nowMs)
	if !ok || premiumGradeBelow(incoming, running) {
		return nil
	}
	return running
}

/*
================
premiumRemainingMs

The time left on the premium being replaced: its keepers share one
end, so the latest end among them minus now (never negative).
================
*/
func premiumRemainingMs(c *enterworld.Character, nowMs int64, replaced *enterworld.ItemRef) int64 {
	var end int64
	for _, job := range c.ParamJobs {
		if job.ItemRefObjID != replaced.RefObjID {
			continue
		}
		switch job.Param {
		case paramPremiumExpRate, paramPremiumSkillExpRate, paramDeathExpKept:
			if job.EndUnixMs > end {
				end = job.EndUnixMs
			}
		}
	}
	if end <= nowMs {
		return 0
	}
	return end - nowMs
}

/*
================
creditPremiumPlan

Port-only (#1624, owner decision): the replaced ticket's unused time
moves the new ticket's end later - every keeper and the daily clock
end creditMs after the fresh plan's own end. The clock otherwise
restarts exactly as a fresh ticket's (full grant, no carry).
================
*/
func creditPremiumPlan(jobs []domain.ParamJob, clock *domain.PremiumClock, creditMs int64) {
	if creditMs <= 0 {
		return
	}
	for i := range jobs {
		jobs[i].EndUnixMs += creditMs
	}
	if clock != nil {
		clock.EndUnixMs += creditMs
	}
}

/*
================
withoutPremiumJobs
================
*/
func withoutPremiumJobs(jobs []domain.ParamJob, ticket *enterworld.ItemRef) []domain.ParamJob {
	kept := make([]domain.ParamJob, 0, len(jobs))
	for _, job := range jobs {
		if job.ItemRefObjID == ticket.RefObjID {
			switch job.Param {
			case paramPremiumExpRate, paramPremiumSkillExpRate, paramDeathExpKept:
				continue
			}
		}
		kept = append(kept, job)
	}
	return kept
}

/*
================
installPremiumSwap

Retires the replaced ticket and installs the new plan's jobs as one
step: a plan that does not fit changes nothing.
================
*/
func installPremiumSwap(c *enterworld.Character, replaced *enterworld.ItemRef, jobs []domain.ParamJob) bool {
	next := append([]domain.ParamJob(nil), c.ParamJobs...)
	if replaced != nil {
		next = withoutPremiumJobs(next, replaced)
	}
	for _, job := range jobs {
		var placed bool
		if next, placed = upsertParamJob(next, job); !placed {
			return false
		}
	}
	c.ParamJobs = next
	return true
}

/*
================
usePremiumTicket

Runs inside the item use's character Update.
================
*/
func (rt *Runtime) usePremiumTicket(use skillItemUse, c *enterworld.Character, tail []byte, skillOnly bool, result *OpResult) bool {
	if len(tail) != 0 {
		return false
	}
	// Port-only, not native (SRO_PREMIUM_UPGRADE): the ticket replaces
	// the running premium and inherits its remaining time
	// (premiumUpgradePlan). Off: any running premium refuses (0x1894).
	var replaced *enterworld.ItemRef
	if premiumRunning(c, use.nowMs) {
		replaced = rt.premiumUpgradePlan(c, use.nowMs, use.ref)
		if replaced == nil {
			*result = itemUseFailure(errCodePremiumActive)
			return false
		}
	}
	jobs, clock, ok := premiumTicketPlan(use.ref, use.nowMs, skillOnly)
	if !ok {
		return false
	}
	if replaced != nil {
		creditPremiumPlan(jobs, clock, premiumRemainingMs(c, use.nowMs, replaced))
	}
	if !installPremiumSwap(c, replaced, jobs) {
		return false
	}
	retiredPublic, retiredActor := rt.retireReplacedPremiumBuffs(use.division, c, replaced, use.nowMs)
	retiredWorks := rt.retireReplacedPackageWorks(c, replaced)
	c.PremiumClock = clock
	remaining := rt.consumeItemUseRow(c, use.row)
	// One board row per ticket: every keeper shares its reference.
	frames := []wire.Frame{
		{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(use.request.Slot, remaining, use.request.TypeWord)},
	}
	if replaced != nil {
		frames = append(frames, wire.Frame{Opcode: wire.OpParamJobEnd,
			Payload: wire.EncodeParamJobEnd(enterworld.ObjectIDForCharacter(c), replaced.RefObjID)})
	}
	frames = append(frames, retiredWorks...)
	frames = append(frames, wire.Frame{Opcode: wire.OpParamJobStart,
		Payload: wire.EncodeParamJobRow(enterworld.ObjectIDForCharacter(c), paramJobRemaining(jobs[0], use.nowMs), use.ref.RefObjID)})
	frames = append(frames, retiredPublic...)
	frames = append(frames, retiredActor...)
	*result = OpResult{Frames: frames, Broadcast: retiredPublic}
	result.Frames = append(result.Frames, rt.updateQuestInventory(c)...)
	rt.paramJobOwners.track(use.division, c.Name)
	return true
}
