/*
===========================================================================

berserklook.go - the Berserk look scrolls (port-only custom, not native)

The v1.696 Magic POP pays three scrolls that change how a character looks
in Berserk: a panda, a penguin and a white tiger
(ITEM_ETC_WHAN_LOOK_CHANGE_C_*, type 3/3/13/13, Param1 6). Their rows give
the length in seconds (Param2), and the client's texts give the rules:

  - a scroll cannot be used while Berserk;
  - for that long, every Berserk wears the suit instead of the plain body;
  - another scroll replaces the look that is running.

No server of ours carries the use, so how it is kept and told is this
build's own. The look is one row on the buff bar (a param job naming the
scroll, which raises no parameter), and every client learns it from

	0x3FE5, little-endian: u32 object id, u8 look (berserkLooks; 0: none)

sent when a scroll is used and with a slow roster, as the Blue Berserk
level is (hwan.go). Off (SRO_BERSERK_LOOKS) the scrolls stay unusable.

===========================================================================
*/

package action

import (
	"math"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// EnvBerserkLooks turns the scrolls on.
	EnvBerserkLooks = "SRO_BERSERK_LOOKS"
	// OpBerserkLook is the port-only S->C look of one player (above).
	OpBerserkLook uint16 = 0x3FE5
	// berserkLookKind is the scrolls' Param1.
	berserkLookKind = 6
	// paramBerserkLook marks the bar row. No keeper has this id, so the row
	// raises nothing.
	paramBerserkLook uint16 = 0xffff
	// berserkLookMaxSeconds bounds the authored length.
	berserkLookMaxSeconds = 1 << 24
	// berserkLookPushMs paces the roster.
	berserkLookPushMs int64 = 2000
)

// berserkLooks are the wire numbers of the looks, by scroll. The items get
// their ids from the build, so the client knows a look by its number.
var berserkLooks = map[string]uint8{
	"ITEM_ETC_WHAN_LOOK_CHANGE_C_PANDA":          1,
	"ITEM_ETC_WHAN_LOOK_CHANGE_C_PENGUIN":        2,
	"ITEM_ETC_WHAN_LOOK_CHANGE_C_WHITEAUSTRALIA": 3,
}

/*
================
BerserkLooksFromEnv
================
*/
func BerserkLooksFromEnv() bool {
	return transportSwitch(EnvBerserkLooks)
}

/*
================
berserkLookJob

The bar row a scroll starts; false for a scroll of no known look or without
a usable length.
================
*/
func berserkLookJob(ref *enterworld.ItemRef, nowMs int64) (domain.ParamJob, bool) {
	seconds, ok := ref.NativeFields.Lookup("itemParam2_2a0")
	if berserkLooks[ref.Codename] == 0 || !ok || seconds <= 0 || seconds > berserkLookMaxSeconds || math.Trunc(seconds) != seconds {
		return domain.ParamJob{}, false
	}
	return domain.ParamJob{ItemRefObjID: ref.RefObjID, Codename: ref.Codename,
		Param: paramBerserkLook, EndUnixMs: nowMs + int64(seconds)*1000}, true
}

/*
================
berserkLook

The look the character's Berserk wears now, 0 for none.
================
*/
func berserkLook(c *enterworld.Character, nowMs int64) uint8 {
	for _, job := range c.ParamJobs {
		if job.Param == paramBerserkLook && job.EndUnixMs > nowMs {
			return berserkLooks[job.Codename]
		}
	}
	return 0
}

/*
================
berserkLookFrame
================
*/
func berserkLookFrame(objectID uint32, look uint8) wire.Frame {
	return wire.Frame{Opcode: OpBerserkLook, Payload: wire.NewWriter(5).U32(objectID).U8(look).Payload()}
}

/*
================
useBerserkLook

Runs inside the item use's character Update: refused while Berserk, else
one scroll is spent and its row replaces any look on the bar.
================
*/
func (rt *Runtime) useBerserkLook(use skillItemUse, c *enterworld.Character, tail []byte, result *OpResult) bool {
	if c.NativeBodyStatus == 1 {
		*result = itemUseFailure(hwanBerserkFailure)
		return false
	}
	job, ok := berserkLookJob(use.ref, use.nowMs)
	if !ok || len(tail) != 0 {
		return false
	}
	owner := enterworld.ObjectIDForCharacter(c)
	kept := make([]domain.ParamJob, 0, len(c.ParamJobs)+1)
	var ended []wire.Frame
	for _, row := range c.ParamJobs {
		if row.Param != paramBerserkLook {
			kept = append(kept, row)
			continue
		}
		if row.ItemRefObjID != job.ItemRefObjID {
			ended = append(ended, wire.Frame{Opcode: wire.OpParamJobEnd, Payload: wire.EncodeParamJobEnd(owner, row.ItemRefObjID)})
		}
	}
	jobs, placed := upsertParamJob(kept, job)
	if !placed {
		return false
	}
	c.ParamJobs = jobs
	look := berserkLookFrame(owner, berserkLooks[job.Codename])
	remaining := rt.consumeItemUseRow(c, use.row)
	frames := []wire.Frame{{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(use.request.Slot, remaining, use.request.TypeWord)}}
	frames = append(frames, ended...)
	frames = append(frames, wire.Frame{Opcode: wire.OpParamJobStart,
		Payload: wire.EncodeParamJobRow(owner, paramJobRemaining(job, use.nowMs), job.ItemRefObjID)}, look)
	*result = OpResult{Frames: append(frames, rt.updateQuestInventory(c)...), Broadcast: []wire.Frame{look}}
	rt.paramJobOwners.track(use.division, c.Name)
	return true
}

/*
================
runningBerserkLooks

The running look of every online player who has one, by object id. Item use
replaces ParamJobs under the write door, so the rows are read under one short
read of it.
================
*/
func (rt *Runtime) runningBerserkLooks(division string, views []simulation.SessionView, nowMs int64) map[uint32]uint8 {
	online, running := rt.onlineCharacters(division, views), map[uint32]uint8{}
	if len(online) == 0 {
		return running
	}
	rt.deps.Read(division, func() {
		for _, c := range online {
			if look := berserkLook(c, nowMs); look != 0 {
				running[enterworld.ObjectIDForCharacter(c)] = look
			}
		}
	})
	return running
}

/*
================
BerserkLookRosterFrames

Every online player's running look for the whole division, at the roster's
pace, so a player who comes into view later sees the suit too. A look that
ended is sent once as 0. Nil off the pace, with the switch off, and while
nobody has a look; the sessions are only listed when a push is due.
================
*/
func (rt *Runtime) BerserkLookRosterFrames(division string, sessions func() []simulation.SessionView, nowMs int64) []simulation.Frame {
	if !rt.BerserkLooks || nowMs < rt.berserkLookDueMs {
		return nil
	}
	rt.berserkLookDueMs = nowMs + berserkLookPushMs
	now := rt.runningBerserkLooks(division, sessions(), nowMs)
	var frames []simulation.Frame
	for owner, look := range now {
		frames = append(frames, simulation.Frame{Opcode: OpBerserkLook, Payload: berserkLookFrame(owner, look).Payload})
	}
	for owner := range rt.berserkLookSent {
		if now[owner] == 0 {
			frames = append(frames, simulation.Frame{Opcode: OpBerserkLook, Payload: berserkLookFrame(owner, 0).Payload})
		}
	}
	rt.berserkLookSent = now
	return frames
}
