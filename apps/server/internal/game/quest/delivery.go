/*
===========================================================================

delivery.go - selected-NPC quest handoffs and inventory refusals

NPC identity comes from the conversation owner. Delivery grants and progress
commit together, so retrying a full-bag refusal cannot duplicate quest items.

===========================================================================
*/
package quest

import (
	"errors"
	"fmt"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"slices"
	"strings"
)

/*
================
playerRefusal

A quest rule turned the player's own request down: nothing failed. A
kind-2 quest shows its Reward button from the start, so a claim before the
objective is met is an ordinary press.
================
*/
type playerRefusal struct{ reason string }

func (e *playerRefusal) Error() string { return e.reason }

/*
================
refused
================
*/
func refused(format string, args ...any) error {
	return &playerRefusal{fmt.Sprintf(format, args...)}
}

/*
================
byRule

Whether err is a quest rule's answer rather than a failure of the server.
================
*/
func byRule(err error) bool {
	var player *playerRefusal
	var dialogue *dialogueRefusal
	return errors.As(err, &player) || errors.As(err, &dialogue)
}

/*
================
dialogueRefusal

Carries authored client text alongside the underlying inventory failure.
================
*/
type dialogueRefusal struct {
	cause  error
	symbol string
}

/*
================
Error
================
*/
func (e *dialogueRefusal) Error() string {
	return e.cause.Error()
}

/*
================
Unwrap
================
*/
func (e *dialogueRefusal) Unwrap() error {
	return e.cause
}

/*
================
DialogueSymbol
================
*/
func (e *dialogueRefusal) DialogueSymbol() string {
	return e.symbol
}

/*
================
inventoryRefusal

Use the quest's inventory-full line only for an actual capacity failure.
================
*/
func inventoryRefusal(def *Definition, err error) error {
	var fault *inventory.Fault
	if errors.As(err, &fault) && fault.Code == wire.ErrCodeStorageFull && def.InventoryFullSymbol != "" {
		return &dialogueRefusal{err, def.InventoryFullSymbol}
	}
	return err
}

/*
================
rewardFullDefinition

The definition whose bag-full line answers a refused reward.
================
*/
func rewardFullDefinition(def *Definition) *Definition {
	if def.RewardFullSymbol == "" {
		return def
	}
	d := *def
	d.InventoryFullSymbol = def.RewardFullSymbol
	return &d
}

/*
================
AdvanceNpcQuest

Uses action's selection-bound NPC identity. The client cannot substitute an
intermediate delivery NPC or complete a stale tutorial stage.
================
*/
func (rt *Runtime) AdvanceNpcQuest(c *enterworld.Character, code, npc string) (OpResult, error) {
	if strings.HasPrefix(code, captureSupplyPrefix) {
		return rt.finishCaptureSupply(c, code, npc)
	}
	if strings.HasPrefix(code, rahid6TravelPrefix) {
		return rt.advanceRahid6Travel(c, npc)
	}
	if strings.HasPrefix(code, generalOrder4TravelPrefix) {
		return rt.advanceGeneralOrder4Travel(c, npc)
	}
	if strings.HasPrefix(code, baekryoung10TravelPrefix) {
		return rt.advanceBaekryoung10Travel(c, npc)
	}
	if strings.HasPrefix(code, baekryoung17TravelPrefix) {
		return rt.advanceBaekryoung17Travel(c, npc)
	}
	if strings.HasPrefix(code, baekryoung13TravelPrefix) {
		return rt.advanceBaekryoung13Travel(c, npc)
	}
	if strings.HasPrefix(code, baekryoung14TravelPrefix) {
		return rt.advanceBaekryoung14Travel(c, npc)
	}
	if strings.HasPrefix(code, baekryoung15TravelPrefix) {
		return rt.advanceBaekryoung15Travel(c, npc)
	}
	if strings.HasPrefix(code, baekryoung16TravelPrefix) {
		return rt.advanceBaekryoung16Travel(c, npc)
	}
	if strings.HasPrefix(code, easteu21GrantPrefix) {
		return rt.advanceEasteu21Grant(c, npc)
	}
	if strings.HasPrefix(code, ivy3GrantPrefix) {
		return rt.advanceIvy3Grant(c, npc)
	}
	if strings.HasPrefix(code, goria7EntryPrefix) {
		return rt.advanceGoria7Entry(c, npc)
	}
	if strings.HasPrefix(code, hwanEntryPrefix) {
		return rt.advanceHwanEntry(c, code, npc)
	}
	if strings.HasPrefix(code, sideTalkPrefix) {
		return rt.hearSideTalk(c, code, npc)
	}
	if strings.HasPrefix(code, handOverPrefix) {
		return rt.handOverDelivery(c, strings.TrimPrefix(code, handOverPrefix), npc)
	}
	base, stage, staged := parseStageToken(code)
	def, ok := rt.Defs.ByCodename(base)
	if !ok {
		return OpResult{}, fmt.Errorf("unknown NPC quest %s", code)
	}
	if len(def.Stages) > 0 {
		if !staged {
			return OpResult{}, fmt.Errorf("stage-bound NPC confirmation required")
		}
		return rt.completeRewardAt(c, def, &stage, npc)
	}
	if staged {
		return OpResult{}, fmt.Errorf("unexpected quest stage token")
	}
	if def.DeliveryNpcCodename != "" && npc == def.DeliveryNpcCodename {
		return rt.collectDelivery(c, def)
	}
	if !rewardNpcMatches(def, npc) {
		return OpResult{}, fmt.Errorf("quest %s wrong completion NPC", code)
	}
	return rt.CompleteNpcQuest(c, code)
}

/*
================
collectDelivery

Plan the missing delivery items before committing inventory and objectives.
================
*/
func (rt *Runtime) collectDelivery(c *enterworld.Character, def *Definition) (OpResult, error) {
	if rt.PlanInventory == nil {
		return OpResult{}, fmt.Errorf("delivery inventory owner unavailable")
	}
	var refusal error
	var frames []wire.Frame
	changed := rt.deps.Update(c, "quest-delivery", func() bool {
		if c == nil || c.DeletePending || activeQuestIndex(c, def.RefID) < 0 {
			refusal = fmt.Errorf("delivery quest is not active")
			return false
		}
		held := heldCollectCount(c, def)
		if held >= def.CollectCount {
			refusal = fmt.Errorf("delivery item already held")
			return false
		}
		rows, updates, err := rt.PlanInventory(c, nil, []inventory.ItemAmount{{Codename: def.CollectItemCodename, Count: def.CollectCount - held}})
		if err != nil {
			refusal = inventoryRefusal(def, err)
			return false
		}
		c.MissionInventory = rows
		objectives, _ := rt.applyInventoryChange(c)
		frames = append(updates, objectives...)
		return true
	})
	if refusal != nil {
		return OpResult{}, refusal
	}
	if !changed {
		return OpResult{}, fmt.Errorf("delivery character no longer authoritative")
	}
	return OpResult{Frames: frames}, nil
}

// handOverPrefix marks the dialogue token of a two-leg delivery's hand-over.
const handOverPrefix = "hand-over:"

/*
================
handOverToken
================
*/
func handOverToken(code string) string {
	return handOverPrefix + code
}

/*
================
rewardNpcMatches

Where a quest pays: its end NPC, or a two-leg delivery's hand-over NPC
(the server's quest-NPC check admits every NPC of the quest's table, and the base
talk pays an achieved quest at either). This only names the NPC: payment
still needs objectiveMet, which for a two-leg delivery is the hand-over
latch, so the hand-over NPC cannot pay before the hand-over.
================
*/
func rewardNpcMatches(def *Definition, npc string) bool {
	if questNpcMatches(def, def.EndNpcCodename, npc) {
		return true
	}
	for _, m := range deliveryMissions(def) {
		if m.HandOverNpcCodename != "" && m.HandOverNpcCodename == npc {
			return true
		}
	}
	return false
}

/*
================
handOverMissions

The missions an NPC talk latches: each delivery mission of a parallel
quest, and each visit (a dialogue mission whose talk is the objective).
================
*/
func handOverMissions(def *Definition) []*Definition {
	var out []*Definition
	for i := 0; i < missionCount(def); i++ {
		if m := missionDefinition(def, i); m.Objective == ObjectiveDelivery || m.Objective == ObjectiveTalk {
			out = append(out, m)
		}
	}
	return out
}

/*
================
pendingHandOver

The delivery mission npc still has to take, and its node in record: the
first not yet handed over (a parallel quest's missions each name their own
NPC, so at most one matches).
================
*/
func pendingHandOver(record enterworld.ActiveQuestRecord, def *Definition, npc string) (*Definition, int) {
	for _, m := range handOverMissions(def) {
		if m.HandOverNpcCodename == "" || m.HandOverNpcCodename != npc {
			continue
		}
		at := missionNodeIndex(record.Contents, m.missionIndex+1, m.ContentsSymbol)
		if at < 0 || missionCompletionReached(record.Contents[at]) {
			continue
		}
		return m, at
	}
	return nil, -1
}

/*
================
handOverRow

The server hand-over at a delivery mission's own NPC: the hand-over row while its items
are held, its not-delivered line while they are missing. handled reports
that the NPC belongs to a pending hand-over, so no other row of the quest
is offered there.
================
*/
func handOverRow(c *enterworld.Character, def *Definition, npc string) (*NpcOption, bool) {
	at := activeQuestIndex(c, def.RefID)
	if at < 0 {
		return nil, false
	}
	m, _ := pendingHandOver(c.ActiveQuests[at], def, npc)
	if m == nil {
		// A heard visit answers its repeat line at its own NPC.
		for _, visit := range handOverMissions(def) {
			if visit.Objective != ObjectiveTalk || visit.HandOverNpcCodename != npc || visit.repeatSymbol == "" {
				continue
			}
			node := missionNodeIndex(c.ActiveQuests[at].Contents, visit.missionIndex+1, visit.ContentsSymbol)
			if node >= 0 && missionCompletionReached(c.ActiveQuests[at].Contents[node]) {
				return &NpcOption{Codename: def.Codename, TitleSymbol: def.TitleSymbol,
					PromptSymbol: visit.repeatSymbol, Informational: true}, true
			}
		}
		return nil, false
	}
	if m.Objective == ObjectiveTalk {
		return &NpcOption{Codename: handOverToken(def.Codename), TitleSymbol: def.TitleSymbol, PromptSymbol: m.HandOverSymbol,
			Pages: m.HandOverPages, Complete: true}, true
	}
	if deliveryMet(c, m) {
		return &NpcOption{Codename: handOverToken(def.Codename), TitleSymbol: def.TitleSymbol, PromptSymbol: m.HandOverSymbol,
			Pages: m.HandOverPages, Complete: true}, true
	}
	if m.NotAchievedSymbol != "" {
		return &NpcOption{Codename: def.Codename, TitleSymbol: def.TitleSymbol, PromptSymbol: m.NotAchievedSymbol, Informational: true}, true
	}
	return nil, true
}

/*
================
handOverDelivery

The server's hand-over at the mission's NPC: check the bag has room for the
exchange, take the delivered items unless the mission keeps them, give the
exchange back and latch the mission. One inventory transaction; the
journal update and the achieved-now banner follow the latch.
================
*/
func (rt *Runtime) handOverDelivery(c *enterworld.Character, code, npc string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(code)
	if !ok || !slices.ContainsFunc(handOverMissions(def), func(m *Definition) bool { return m.HandOverNpcCodename != "" && m.HandOverNpcCodename == npc }) {
		return OpResult{}, fmt.Errorf("quest %s has no hand-over at %s", code, npc)
	}
	if rt.PlanInventory == nil {
		return OpResult{}, fmt.Errorf("hand-over inventory owner unavailable")
	}
	var refusal error
	var frames []wire.Frame
	changed := rt.deps.Update(c, "quest-hand-over", func() bool {
		at := -1
		if c != nil && !c.DeletePending {
			at = activeQuestIndex(c, def.RefID)
		}
		// The latch lives in the mission's own node (the server keeps one bit of
		// quest-user +3 per mission); a record without that node is refused,
		// never indexed.
		var m *Definition
		node := -1
		if at >= 0 {
			m, node = pendingHandOver(c.ActiveQuests[at], def, npc)
		}
		if m == nil || m.Objective != ObjectiveTalk && !deliveryMet(c, m) {
			refusal = fmt.Errorf("quest %s hand-over is not due", code)
			return false
		}
		var taken []inventory.ItemAmount
		if !m.DeliveryKeepsItems {
			taken = deliveryAmounts(m)
		}
		var given []inventory.ItemAmount
		for _, item := range m.ExchangeItems {
			given = append(given, inventory.ItemAmount{Codename: item.ItemCodename, Count: item.Count})
		}
		rows, updates, err := rt.PlanInventory(c, taken, given)
		if err != nil {
			var fault *inventory.Fault
			if errors.As(err, &fault) && fault.Code == wire.ErrCodeStorageFull && m.ExchangeFullSymbol != "" {
				refusal = &dialogueRefusal{err, m.ExchangeFullSymbol}
			} else {
				// Without its own +0xC8 line the quest's bag-full word answers.
				refusal = inventoryRefusal(def, err)
			}
			return false
		}
		c.MissionInventory = rows
		previous := c.ActiveQuests[at]
		record := previous
		record.Contents = append([]enterworld.ActiveQuestContentsNode(nil), previous.Contents...)
		record.Contents[node].CompletionReached, record.Contents[node].Kind = true, 0
		record, _ = withJournalTargets(c, def, record)
		c.ActiveQuests[at] = record
		frames = append(updates, missionProgressFrames(def, previous, record)...)
		frames = append(frames, pendingNotices(def, record)...)
		objectives, _ := rt.applyInventoryChange(c)
		frames = append(frames, objectives...)
		return true
	})
	if refusal != nil {
		return OpResult{}, refusal
	}
	if !changed {
		return OpResult{}, fmt.Errorf("hand-over character no longer authoritative")
	}
	return OpResult{Frames: frames}, nil
}

/*
================
pendingNotices

After a hand-over, each parallel delivery still waiting sends its +0x108
line ("Doji's medicine has been delivered. Deliver Bori's book to Chau.").
================
*/
func pendingNotices(def *Definition, record enterworld.ActiveQuestRecord) []wire.Frame {
	var frames []wire.Frame
	for i := range def.Objectives {
		spec := def.Objectives[i]
		if spec.Objective != ObjectiveDelivery || spec.PendingNoticeSymbol == "" {
			continue
		}
		at := missionNodeIndex(record.Contents, uint8(i)+1, spec.ContentsSymbol)
		if at >= 0 && !missionCompletionReached(record.Contents[at]) {
			frames = append(frames, questNotification(spec.PendingNoticeSymbol))
		}
	}
	return frames
}
