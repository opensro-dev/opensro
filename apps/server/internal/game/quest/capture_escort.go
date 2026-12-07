/*
===========================================================================

capture_escort.go - the Dream Powder capture (QNO_TQ_BAEKRYOUNG_4)

CQNO_TQ_BAEKRYOUNG_4's powder handler, its minute and its COS
event, ported onto the capture family's clock (capture_time.go): the
powder works on the selected Sarin Yeom within reach 300, is spent on
either roll, and on success converts the snake into the player's one
captured follower (action/questescort.go) for sixty minutes. The
follower's death and the owner's are the family's releases; Yangyun
pays only while the snake stands (objectiveMet's capture arm).

Two native details survive as port shape, not code: the handler's
second per-minute counter at record +2 (its reader beside the supply's
day stamp was never found) and the conversion itself, which natively
turns the wild actor where it stands; the port retires it and raises
the follower beside its captor, which walks to the same heel.

===========================================================================
*/
package quest

import (
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// The wild Sarin Yeom and the follower it becomes (the kind
	// tomb_escort_cos_import stages; its initializer resolves
	// the COS row by name).
	baekryoung4WildSnake     = "MOB_TQ_SNAKEMAN_CLON"
	baekryoung4CapturedSnake = "MOB_QT_TQ_SNAKEMAN_CLON_COS"
	// The escort clock: 0x3C minutes, written by the powder
	// handler and promised by the quest popup ("lasts 60 minutes").
	baekryoung4CaptureMinutes = 60
	// The powder handler refuses a target past 0x12C (300) with
	// the too-far line.
	escortCaptureRange = 300
)

/*
================
useBaekryoung4Powder

One Dream Powder use. Admission answers false and keeps the powder;
the roll answers true on either outcome, like the handler returning 1
after its state word lands. Retirement precedes the raise so a failed
raise cannot leave a wild snake wearing the follower's place, and the
raise's own refusals (a living follower, no owner session) are read
before the retirement commits anything.
================
*/
func (rt *Runtime) useBaekryoung4Powder(c *enterworld.Character, at simulation.Spawn) ([]wire.Frame, bool) {
	def, exists := rt.Defs.ByCodename(baekryoung4QuestCodename)
	index := -1
	if exists {
		index = activeQuestIndex(c, def.RefID)
	}
	if index < 0 {
		return []wire.Frame{questNotification(cannotUseQuestTool)}, false
	}
	rule, _ := escortCaptureRuleForQuest(def.Codename)
	record := c.ActiveQuests[index]
	if record.RemainingMinutes > 0 || (c.CapturedCOS != nil && c.CapturedCOS.Summoned) {
		return []wire.Frame{questNotification(rule.already)}, false
	}
	if rt.SelectedMonster == nil || rt.RetireSelectedMonster == nil || rt.RaiseCapturedFollower == nil {
		return nil, false
	}
	target, where, selected := rt.SelectedMonster(c)
	if !selected {
		return []wire.Frame{questNotification(noSelectedTarget)}, false
	}
	if simulation.WorldDistance2D(at, where) > escortCaptureRange {
		return []wire.Frame{questNotification(rule.tooFar)}, false
	}
	if target != rule.monster {
		return []wire.Frame{questNotification(rule.wrongTarget)}, false
	}
	roll := rt.CaptureRoll
	if roll == nil {
		roll = combat.SecureRoll32767
	}
	value, err := roll()
	if err != nil || value > captureMaximumRoll {
		return nil, false
	}
	level := int64(1)
	if c.Level != nil {
		level = *c.Level
	}
	if !captureChance(def.Level, level, value) {
		return []wire.Frame{questNotification(rule.failure)}, true
	}
	if !rt.RetireSelectedMonster(c) {
		return nil, false
	}
	frames := rt.RaiseCapturedFollower(c, rule.cos)
	if frames == nil {
		return nil, false
	}
	record.RemainingMinutes = rule.minutes
	record.Progress = packQuestMinutes(uint16(rule.minutes))
	record.Flags |= 4
	c.ActiveQuests[index] = record
	record.Flags = 4
	frames = append(frames,
		wire.Frame{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateUpdate(record)},
		questNotification(rule.success))
	return frames, true
}

/*
================
NoteCapturedFollowerDeath

The action lane's answer when the captured follower dies
(CapturedFollowerDied, wired by the composition root): the escort
quest loses its capture and hears so, and the player may try again.
The caller holds the character door (the companion death settle), so
the clock clears in the same transaction as the record.
================
*/
func (rt *Runtime) NoteCapturedFollowerDeath(c *enterworld.Character) []wire.Frame {
	if c == nil || c.DeletePending || rt.Defs == nil {
		return nil
	}
	for at, record := range c.ActiveQuests {
		def, found := rt.Defs.ByRefID(record.RefID)
		if !found {
			continue
		}
		rule, escort := escortCaptureRuleForQuest(def.Codename)
		if !escort || record.RemainingMinutes == 0 {
			continue
		}
		return []wire.Frame{clearCaptureClock(c, at), questNotification(rule.cosDeath)}
	}
	// Sinmu's death is the escort step's own failure: the step
	// fails and step 13 reopens (baekryoung14_layer.go).
	if frames := rt.failBaekryoung14Locked(c); frames != nil {
		return frames
	}
	// Moonshadow's death fails The Truth 2 the same way, and
	// The Truth 1 reopens (baekryoung16_layer.go).
	return rt.failBaekryoung16Locked(c)
}

/*
================
baekryoung4EscortReady

Whether Yangyun's completion row may open: every quest but the
capture is ready as soon as its own objective rule says so; the
capture additionally waits for the snake beside the player (the
native talk pays only while its captured state stands). The talk-row
pass asks this of every definition, so any other codename answers
ready at once.
================
*/
func (rt *Runtime) baekryoung4EscortReady(c *enterworld.Character, def *Definition) bool {
	if def.Codename != baekryoung4QuestCodename {
		return true
	}
	index := activeQuestIndex(c, def.RefID)
	return index >= 0 && c.ActiveQuests[index].RemainingMinutes > 0
}
