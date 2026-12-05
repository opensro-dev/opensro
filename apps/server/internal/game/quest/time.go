/*
===========================================================================

time.go - admitted quest pulses and mission-item cleanup

Ordinary timed quests count in-world seconds (#5740): the holder's
tick takes one second off per second, the record is saved, and the
countdown resumes at the next entry, so offline time is never spent.
Captured-monster timers instead run on the minute pulse, release their
item and retain the quest. Both transitions commit under one character
door and publish only the resulting inventory and journal state.

===========================================================================
*/
package quest

import (
	"fmt"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
packQuestMinutes

The server's journal timer packs hours/minutes, not milliseconds: the hours split into days
(hours / 24) and the hour of the day. v1.150 5C2A30 consumes days at bit
10, hours at bit 15 and minutes at bit 20.
================
*/
func packQuestMinutes(minutes uint16) uint32 {
	hours := uint32(minutes / 60)
	return (hours/24)&0x1f<<10 | (hours%24)<<15 | uint32(minutes%60)&0x3f<<20
}

// timedGaugeEverySeconds is how often the timed quest's gauge is sent
// while it runs down (the server's ten-second gauge, #5740).
const timedGaugeEverySeconds = 10

// secondsPerMinute converts the record's seconds for the journal's
// minute-packed timer (packQuestMinutes).
const secondsPerMinute = 60

/*
================
timedSecondsLeft

The seconds left on an ordinary timed quest. A record saved before
seconds were kept carries whole minutes instead; those resume as
seconds (minutes x 60) rather than reading expired.
================
*/
func timedSecondsLeft(record enterworld.ActiveQuestRecord) uint16 {
	if record.RemainingSeconds > 0 {
		return record.RemainingSeconds
	}
	return uint16(record.RemainingMinutes) * secondsPerMinute
}

/*
================
AdvanceMinute

Runs from the admitted character's action pulse: capture timers and
waiting branches (Rahid) count whole online minutes here. Ordinary
timed quests count seconds instead (AdvanceSecond, #5740). Disconnect
removes the actor and preserves both counters instead of spending
offline time.
================
*/
func (rt *Runtime) AdvanceMinute(c *enterworld.Character) []wire.Frame {
	var out []wire.Frame
	committed := rt.deps.UpdateDeferred(c, "quest-minute", func() bool {
		if c == nil || c.DeletePending {
			return false
		}
		changed := false
		for at := 0; at < len(c.ActiveQuests); {
			record := c.ActiveQuests[at]
			def, ok := rt.Defs.ByRefID(record.RefID)
			if ok {
				if rule, capture := captureRuleForQuest(def.Codename); capture {
					var frames []wire.Frame
					var advanced bool
					if record.RemainingMinutes == 0 && captureItemCount(c, rule.item) > 0 {
						frames, advanced = rt.releaseCapture(c, at, rule, rule.expired)
					} else {
						frames, advanced = rt.advanceCaptureMinute(c, at, rule)
					}
					out = append(out, frames...)
					changed = changed || advanced
					at++
					continue
				}
			}
			if ok && waitingBranch(def, record) {
				frames, advanced := advanceWaitMinute(c, def, at)
				out = append(out, frames...)
				changed = changed || advanced
				at++
				continue
			}
			at++
		}
		return changed
	})
	if !committed {
		return nil
	}
	return out
}

/*
================
AdvanceSecond

Runs from the admitted character's per-second pulse. An ordinary
timed quest's record keeps the seconds left; each in-world second
takes one off and saves the record (#5740). Nothing runs while the
holder is offline, so the countdown resumes from the saved seconds at
the next entry instead of spending the time away. Every ten seconds
the gauge is sent (the journal packs whole minutes; the browser
counts the intervening seconds locally, as for captures). At zero the
quest aborts and says its time-out words.
================
*/
func (rt *Runtime) AdvanceSecond(c *enterworld.Character) []wire.Frame {
	var out []wire.Frame
	committed := rt.deps.UpdateDeferred(c, "quest-second", func() bool {
		if c == nil || c.DeletePending {
			return false
		}
		changed := false
		for at := 0; at < len(c.ActiveQuests); {
			frames, next, advanced := rt.advanceTimedSecond(c, at)
			out = append(out, frames...)
			changed = changed || advanced
			at = next
		}
		return changed
	})
	if !committed {
		return nil
	}
	return out
}

/*
================
advanceTimedSecond

One ordinary timed quest's second. Capture quests and waiting
branches keep their minute counters and are skipped. A record saved
in whole minutes converts on its first in-world second; afterwards
the seconds own the timer.
================
*/
func (rt *Runtime) advanceTimedSecond(c *enterworld.Character, at int) ([]wire.Frame, int, bool) {
	record := c.ActiveQuests[at]
	def, ok := rt.Defs.ByRefID(record.RefID)
	if !ok || def.TimeLimitSeconds == 0 || waitingBranch(def, record) {
		return nil, at + 1, false
	}
	if _, capture := captureRuleForQuest(def.Codename); capture {
		return nil, at + 1, false
	}
	seconds := timedSecondsLeft(record)
	if seconds > 0 {
		seconds--
	}
	record.RemainingSeconds = seconds
	record.RemainingMinutes = 0
	if seconds == 0 {
		frames, removed := rt.expireTimedQuest(c, def, at, record)
		if removed {
			return frames, at, true
		}
		return frames, at + 1, true
	}
	record.Progress = packQuestMinutes(seconds / secondsPerMinute)
	record.Flags |= 4
	c.ActiveQuests[at] = record
	if seconds%timedGaugeEverySeconds != 0 {
		return nil, at + 1, true
	}
	delta := record
	delta.Flags = 4
	return []wire.Frame{{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateUpdate(delta)}}, at + 1, true
}

/*
================
expireTimedQuest

The native automatic abort uses the same mission-item cleanup as
cancellation: the complete removal is planned before it is committed.
A cleanup the inventory transaction refuses retains an expired,
non-rewardable record; the next pulse retries. On success the caller
keeps iterating at the same index, because the record leaves the list.
================
*/
func (rt *Runtime) expireTimedQuest(c *enterworld.Character, def *Definition, at int, record enterworld.ActiveQuestRecord) ([]wire.Frame, bool) {
	rows, frames, err := rt.planQuestCleanup(c, def)
	if err != nil {
		record.Progress = 0
		record.Flags |= 4
		c.ActiveQuests[at] = record
		delta := record
		delta.Flags = 4
		return []wire.Frame{{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateUpdate(delta)}}, false
	}
	var out []wire.Frame
	c.MissionInventory = rows
	out = append(out, frames...)
	c.ActiveQuests = append(append([]enterworld.ActiveQuestRecord(nil), c.ActiveQuests[:at]...), c.ActiveQuests[at+1:]...)
	if len(frames) > 0 {
		updates, _ := rt.applyInventoryChange(c)
		out = append(out, updates...)
	}
	out = append(out, wire.Frame{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateAbandon(record.RefID)})
	if def.TimeoutSymbol != "" {
		out = append(out, wire.Frame{Opcode: 0x36bf, Payload: wire.NewWriter(64).U16(uint16(len(def.TimeoutSymbol))).Bytes([]byte(def.TimeoutSymbol)).Payload()})
	}
	return out, true
}

/*
================
planQuestCleanup

The server's abort-and-cleanup removes all stacks of each mission item. Display progress is capped
at the objective count; cleanup uses inventory truth, including surplus. A class abort that keeps
the gathered items (QuestSpec.GiveUpKeepsCollected) skips them; the quest's cleanup items
(QuestSpec.QuestItemCleanup) always go.
================
*/
func (rt *Runtime) planQuestCleanup(c *enterworld.Character, def *Definition) ([]enterworld.InventoryRow, []wire.Frame, error) {
	codes := make(map[uint32]string)
	for i := 0; i < missionCount(def); i++ {
		m := missionDefinition(def, i)
		if m.Objective == ObjectiveCollect && !def.GiveUpKeepsCollected {
			codes[m.CollectItemRefID] = m.CollectItemCodename
		}
	}
	counts := make(map[string]uint32)
	var order []string
	for _, row := range c.MissionInventory {
		code := codes[uint32(row.RefObjID)]
		if code == "" || !inventory.InBag(c, row.Slot) {
			continue
		}
		if counts[code] == 0 {
			order = append(order, code)
		}
		counts[code] += uint32(max(row.StackCount, 1))
	}
	var consume []inventory.ItemAmount
	for _, code := range order {
		consume = append(consume, inventory.ItemAmount{Codename: code, Count: counts[code]})
	}
	consume = append(consume, deliveryCleanup(c, def)...)
	consume = append(consume, captureSupplyCleanup(c, def)...)
	consume = append(consume, questToolCleanup(c, def)...)
	consume = append(consume, questItemCleanup(c, def, consume)...)
	consume = append(consume, clearOnEndAmounts(c, def)...)
	if len(consume) == 0 {
		return c.MissionInventory, nil, nil
	}
	if rt.PlanInventory == nil {
		return nil, nil, fmt.Errorf("quest cleanup inventory owner unavailable")
	}
	return rt.PlanInventory(c, consume, nil)
}

/*
================
advanceWaitMinute

The server's Rahid 2 wait tick, once per online minute while the branch is not yet achieved
(+0xA): a positive count (+0xC) drops by one, and the journal timer is
sent (0x30D5) unless the new count is a multiple of ten. A count
already at zero sets the achieved word, announces the branch's achieved-now
line and republishes the record (slot 0x114), so the branch stands
achieved on the minute after the last one is spent.
================
*/
func advanceWaitMinute(c *enterworld.Character, def *Definition, at int) ([]wire.Frame, bool) {
	record := c.ActiveQuests[at]
	if record.WaitAchieved {
		return nil, false
	}
	if record.WaitMinutes == 0 {
		record.WaitAchieved = true
		c.ActiveQuests[at] = record
		branch, _ := recordBranch(def, record)
		delta := record
		delta.Flags = 4
		update := wire.Frame{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateUpdate(delta)}
		return []wire.Frame{update, questNotification(branch.AchievedNowSymbol)}, true
	}
	record.WaitMinutes--
	record.Progress = packQuestMinutes(record.WaitMinutes)
	record.Flags |= 4
	c.ActiveQuests[at] = record
	if record.WaitMinutes%10 == 0 {
		return nil, true
	}
	delta := record
	delta.Flags = 4
	return []wire.Frame{{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateUpdate(delta)}}, true
}
