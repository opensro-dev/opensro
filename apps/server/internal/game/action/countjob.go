/*
===========================================================================

countjob.go - a premium package's limited uses

A Gold Time package's UIL1 entries (compositeitem.go) let its owner use an
item's effect a few times each period without holding the item: instant
return and reverse return three times a day, resurrection once. The chat
commands /Return, /Reverse Return and /Resurrection send 0x76FD for the
board row (item/wire/countjob.go); the reference server's limited-use
work runs the item's own rule:

  - it dispatches by the item's type: the return
    scroll (its location check), the reverse return
    (the client's chosen point) and the
    resurrection scroll (its return condition);
  - a success spends one use;
  - its tick refills the uses to the maximum when the
    period passes (the next refill moves on
    by whole periods);
  - the work ends with its package (the keeper's end time).

A refusal answers [2][code] with the item rule's own category-1 code; an
exhausted work 0xC6 (UIIT_MSG_PREMIUM_USE_OVER) and a missing one 0xCC
(UIIT_MSG_PREMIUM_NOT_USE), the codes the client's own pre-checks raise.

INFERENCE: the limited use publishes no item-use visual (0x3449); the
item rules it shares publish theirs from the bag use only.

===========================================================================
*/

package action

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// errCodePremiumUseOver / errCodePremiumNotUse are category-1 notices
	// 454 and 460.
	errCodePremiumUseOver uint8 = 0xc6
	errCodePremiumNotUse  uint8 = 0xcc
)

// limitedUseKind is the item rule a UIL1 work runs (the native type switch).
type limitedUseKind uint8

const (
	limitedUseNone limitedUseKind = iota
	limitedUseReturn
	limitedUseReverseReturn
	limitedUseResurrection
	// limitedUseHwanCharge is the Energy of Life buff's charge (hwan.go).
	limitedUseHwanCharge
)

/*
================
limitedUseKindOf
================
*/
func limitedUseKindOf(ref *enterworld.ItemRef) limitedUseKind {
	switch {
	case ref.TypeIDs == [4]int64{3, 3, 3, 1} && ref.ReturnDestination == "RESURRECT":
		return limitedUseReturn
	case ref.TypeIDs == [4]int64{3, 3, 3, 3}:
		return limitedUseReverseReturn
	case ref.TypeIDs == [4]int64{3, 3, 13, 6}:
		return limitedUseResurrection
	case ref.TypeIDs == [4]int64{3, 3, 1, 8}:
		return limitedUseHwanCharge
	}
	return limitedUseNone
}

/*
================
countJobStartFrame
================
*/
func countJobStartFrame(job domain.CompositeJob, nowMs int64) wire.Frame {
	return wire.Frame{Opcode: wire.OpCountJobStart, Payload: wire.EncodeCountJobStart(job.PackageRefObjID,
		enterworld.PetSkillWindowRemaining(job.EndUnixMs, nowMs), job.Target, job.Uses)}
}

/*
================
refillCompositeJob

Natively, once the refill time passes, the uses return to
the maximum and the next refill moves on by whole periods.
================
*/
func refillCompositeJob(job *domain.CompositeJob, nowMs int64) bool {
	if job.MaxUses == 0 || job.PeriodSeconds <= 0 || nowMs < job.NextRefillUnixMs {
		return false
	}
	period := job.PeriodSeconds * 1000
	job.NextRefillUnixMs += ((nowMs-job.NextRefillUnixMs)/period + 1) * period
	job.Uses = job.MaxUses
	return true
}

/*
================
HandleCountJobUse

0x76FD: one limited use. The item rule runs inside the character door with
no bag row; the work spends a use only when it succeeds.
================
*/
func (rt *Runtime) HandleCountJobUse(division string, c *enterworld.Character, payload []byte) OpResult {
	result := rt.handleCountJobUse(division, c, payload)
	// A refused use is otherwise silent on the server: name it, as item-use does.
	if c != nil && len(result.Frames) > 0 && result.Frames[0].Opcode == wire.OpCountJobAnswer {
		log.WithFields(log.Fields{"character": c.Name, "answer": result.Frames[0].Payload, "payload": payload}).Info("count-job: use answered")
	}
	return result
}

/*
================
handleCountJobUse

HandleCountJobUse without the log line.
================
*/
func (rt *Runtime) handleCountJobUse(division string, c *enterworld.Character, payload []byte) OpResult {
	refuse := func(code uint8) OpResult {
		return OpResult{Frames: []wire.Frame{{Opcode: wire.OpCountJobAnswer, Payload: wire.EncodeCountJobRefusal(code)}}}
	}
	if c == nil {
		return OpResult{}
	}
	pack, item, choice, err := wire.DecodeCountJobUse(payload)
	if err != nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	now := rt.Now().UnixMilli()
	var effect OpResult
	var revived *revivedWhereDead
	code := errCodePremiumNotUse
	committed := rt.deps.Update(c, "count-job-use", func() bool {
		index := -1
		for i, job := range c.CompositeJobs {
			if job.PackageRefObjID == pack && job.Target == item && job.Kind == domain.CompositeUsedItemLimit &&
				job.EndUnixMs > now {
				index = i
				break
			}
		}
		if index < 0 || c.DeletePending {
			return false
		}
		job := c.CompositeJobs[index]
		refillCompositeJob(&job, now)
		if job.Uses == 0 {
			code = errCodePremiumUseOver
			return false
		}
		ref, found := rt.deps.ItemReferences().ItemRefByCodename(job.TargetCodename)
		if !found || ref == nil {
			return false
		}
		effect = itemUseFailure(wire.ErrCodeInvalidRequest)
		if !rt.runLimitedUse(division, c, ref, choice, now, &effect, &revived) {
			code = itemUseFailureCode(effect)
			return false
		}
		if limitedUseKindOf(ref) == limitedUseHwanCharge {
			// The charge spends the whole buff: its row leaves the bar with it.
			jobs := append(append([]domain.CompositeJob(nil), c.CompositeJobs[:index]...), c.CompositeJobs[index+1:]...)
			c.CompositeJobs = jobs
			effect.Frames = append(effect.Frames, wire.Frame{Opcode: wire.OpCountJobEnd, Payload: wire.EncodeCountJobEnd(job.PackageRefObjID, job.Target)})
			return true
		}
		job.Uses--
		jobs := append([]domain.CompositeJob(nil), c.CompositeJobs...)
		jobs[index] = job
		c.CompositeJobs = jobs
		return true
	})
	if !committed {
		// A port rule's own line (exchangeBanner) goes out beside the code.
		refused := refuse(code)
		for _, frame := range effect.Frames {
			if frame.Opcode == chat.OpChatBroadcast {
				refused.Frames = append(refused.Frames, frame)
			}
		}
		return refused
	}
	result := OpResult{Frames: []wire.Frame{{Opcode: wire.OpCountJobAnswer, Payload: wire.EncodeCountJobSpent(pack, item)}}}
	result.Frames = append(result.Frames, effect.Frames...)
	result.Broadcast = effect.Broadcast
	if revived != nil {
		actor, peers := rt.revivalFrames(division, c, *revived, now)
		result.Frames = append(result.Frames, actor...)
		result.Broadcast = append(result.Broadcast, peers...)
	}
	return result
}

/*
================
itemUseFailureCode

The notice code of an item rule's [2][code] refusal.
================
*/
func itemUseFailureCode(result OpResult) uint8 {
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpItemUseResponse && len(frame.Payload) == 2 && frame.Payload[0] == wire.ResultError {
			return frame.Payload[1]
		}
	}
	return wire.ErrCodeInvalidRequest
}

/*
================
runLimitedUse

The native type switch over the item rules, with no bag row. Runs inside the
character door; a resurrection leaves its revival for the caller to
publish after the commit.
================
*/
func (rt *Runtime) runLimitedUse(division string, c *enterworld.Character, ref *enterworld.ItemRef, choice uint8, now int64, result *OpResult, revived **revivedWhereDead) bool {
	switch limitedUseKindOf(ref) {
	case limitedUseReturn:
		duration, mode, ok := returnScrollTiming(ref)
		if !ok || mode != teleportModeBlocking || !rt.resurrectScrollAdmission(division, c, result) {
			return false
		}
		at := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
		if !rt.startReturnCast(returnCast{division: division, character: c, row: -1, duration: duration, now: now, mode: mode}, result) {
			return false
		}
		// A recall point keeps its world (recordedPoint).
		if point, ok := recordedPoint(c, at); ok {
			c.World.LastRecallPoint = point
		}
		return true
	case limitedUseReverseReturn:
		if choice != reverseReturnLastRecall && choice != reverseReturnLastDeath {
			return false
		}
		if rt.jobRefusesScroll(tunables.JobBlockReverseReturnScroll, c, result) {
			return false
		}
		// The same reverse handler as the bag's scroll: its
		// world tests run ahead of the shared checks.
		if rt.reverseWorldRefused(division, c, result) {
			return false
		}
		duration, ok := returnScrollDuration(ref)
		if !ok || !rt.returnScrollAdmission(division, c, result) {
			return false
		}
		destination, refusal := reverseReturnPoint(c, choice)
		if refusal != 0 {
			*result = itemUseFailure(refusal)
			return false
		}
		if rt.reverseLimitRefused(c, choice, now, result) {
			return false
		}
		return rt.startReturnCast(returnCast{division: division, character: c, row: -1, duration: duration,
			destination: &destination, now: now, reverse: choice}, result)
	case limitedUseResurrection:
		done, ok := rt.resurrectWithScroll(division, c, ref, now, result)
		if ok {
			*revived = &done
		}
		return ok
	case limitedUseHwanCharge:
		return rt.hwanCharge(c, ref, now, result)
	}
	return false
}

/*
================
advanceCompositeJobs

One tick of an online owner's composite works: refilled limits are
re-raised on the board (end, then start: the client's count map keeps
the first insert of a key), ended works leave it.
================
*/
func (rt *Runtime) advanceCompositeJobs(character *enterworld.Character, nowMs int64) []wire.Frame {
	due := false
	for _, job := range character.CompositeJobs {
		if job.EndUnixMs <= nowMs || job.MaxUses != 0 && job.Uses < job.MaxUses && nowMs >= job.NextRefillUnixMs {
			due = true
			break
		}
	}
	if !due {
		return nil
	}
	var frames []wire.Frame
	rt.deps.UpdateDeferred(character, "composite-job-tick", func() bool {
		frames = nil
		kept := make([]domain.CompositeJob, 0, len(character.CompositeJobs))
		for _, job := range character.CompositeJobs {
			board := job.Kind == domain.CompositeUsedItemLimit
			if job.EndUnixMs <= nowMs {
				if board {
					frames = append(frames, wire.Frame{Opcode: wire.OpCountJobEnd, Payload: wire.EncodeCountJobEnd(job.PackageRefObjID, job.Target)})
				}
				continue
			}
			if refillCompositeJob(&job, nowMs) && board {
				frames = append(frames, wire.Frame{Opcode: wire.OpCountJobEnd, Payload: wire.EncodeCountJobEnd(job.PackageRefObjID, job.Target)},
					countJobStartFrame(job, nowMs))
			}
			kept = append(kept, job)
		}
		character.CompositeJobs = kept
		return true
	})
	return frames
}
