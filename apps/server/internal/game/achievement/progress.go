/*
===========================================================================

progress.go - one character's achievement progress: what an event
advances, when an achievement completes, what completing grants

The record logic alone, with no lock, door or wire: the runtime
(action/achievements.go) runs Advance inside the character's record
door and pays and announces the completions after it.

The native rules (iSRO-R _Achievement_PlayingData, _ManageAchievement):

  - Only an unlocked achievement advances: the character's level has
    reached its UnlockLevel and the time is inside its window. What
    happens before the unlock is not counted.
  - A counting condition adds the event's amount, held at its
    required value; a level condition is met once the level reaches
    its detail.
  - The achievement completes when every condition stands at its
    required value, once; its reward titles are granted at that
    instant.

The level conditions are evaluated on every event, not only on a
level change, so a character who stood at the level before this
server tracked it completes on its next event of any kind.

===========================================================================
*/
package achievement

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/title"
)

// msPerSecond turns an event's instant into the window's Unix seconds.
const msPerSecond = 1000

/*
================
Event

One thing a character did that a condition may count: its kind, the
monster's object id for a kill, the item's TypeID1-4 for a use, and
the amount (gold for the gold kinds, 1 otherwise). A level change is
an event of KindCharLevel with no amount. Refund takes the amount back
off an open condition instead of adding it (a buy-back undoing the
sale it bought back).
================
*/
type Event struct {
	Kind      uint32
	MonsterID uint32
	TypeIDs   [itemTypeFields]uint8
	Amount    uint64
	Refund    bool
}

/*
================
Advance

Runs events through the character's record at nowMs: advances the
conditions they match, completes every achievement they finish and
grants its titles. changed is whether the record moved; completed
names the achievements this call completed, in completion order.
================
*/
func Advance(c *domain.Character, events []Event, nowMs int64) (changed bool, completed []uint32) {
	touched := map[uint32]bool{}
	var order []uint32
	note := func(achieveID uint32) {
		if !touched[achieveID] {
			touched[achieveID] = true
			order = append(order, achieveID)
		}
	}
	for _, event := range events {
		for _, condition := range candidates(event) {
			if advanceCondition(c, condition, event, nowMs) {
				changed = true
			}
			note(condition.AchieveID)
		}
	}
	for _, condition := range loaded.byKind[KindCharLevel] {
		if advanceCondition(c, condition, Event{Kind: KindCharLevel}, nowMs) {
			changed = true
		}
		note(condition.AchieveID)
	}
	for _, achieveID := range order {
		if completeIfEarned(c, achieveID, nowMs) {
			changed = true
			completed = append(completed, achieveID)
		}
	}
	return changed, completed
}

/*
================
candidates

The conditions an event can match: the monster index for a kill,
every condition of the kind otherwise.
================
*/
func candidates(event Event) []Condition {
	if event.Kind == KindMonsterKill {
		return loaded.byMonster[event.MonsterID]
	}
	return loaded.byKind[event.Kind]
}

/*
================
advanceCondition

Advances one condition for one event when its achievement is open to
the character and the event matches it. True when the count moved.
================
*/
func advanceCondition(c *domain.Character, condition Condition, event Event, nowMs int64) bool {
	if !open(c, condition.AchieveID, nowMs) {
		return false
	}
	amount, ok := matchAmount(c, condition, event)
	if !ok {
		return false
	}
	before := c.AchievementProgressFor(condition.ID)
	if event.Refund {
		return c.RefundAchievementBy(condition.ID, amount) != before
	}
	return c.AdvanceAchievementBy(condition.ID, amount, condition.Required) != before
}

/*
================
open

Whether the achievement can advance for the character now: known,
not yet completed, and unlocked.
================
*/
func open(c *domain.Character, achieveID uint32, nowMs int64) bool {
	row, ok := loaded.achievements[achieveID]
	if !ok || c.AchievementCompleted(achieveID) {
		return false
	}
	return row.Unlocked(characterLevel(c), nowMs/msPerSecond)
}

/*
================
matchAmount

What the event adds to the condition, and whether it matches at all.
A level condition adds its whole requirement once the level reaches
its detail; an amount past a uint32 is held at the top.
================
*/
func matchAmount(c *domain.Character, condition Condition, event Event) (uint32, bool) {
	switch condition.Kind {
	case KindCharLevel:
		return condition.Required, characterLevel(c) >= int64(condition.Detail)
	case KindItemUseType:
		return clampAmount(event.Amount), ItemTypeMatches(condition.Detail, event.TypeIDs)
	case KindMonsterKill:
		return clampAmount(event.Amount), condition.Detail == event.MonsterID
	}
	return clampAmount(event.Amount), true
}

/*
================
characterLevel

The record's level; 0 while it has none.
================
*/
func characterLevel(c *domain.Character) int64 {
	if c.Level == nil {
		return 0
	}
	return *c.Level
}

/*
================
clampAmount
================
*/
func clampAmount(amount uint64) uint32 {
	if amount > uint64(^uint32(0)) {
		return ^uint32(0)
	}
	return uint32(amount)
}

/*
================
completeIfEarned

Completes the achievement when every condition stands at its
required value and grants its reward titles at nowMs. A reward the
title table does not carry grants nothing (the title cut skipped an
unlocalized title); GrantTitle keeps the first grant's instant.
================
*/
func completeIfEarned(c *domain.Character, achieveID uint32, nowMs int64) bool {
	if !Earned(c, achieveID) || !c.CompleteAchievement(achieveID) {
		return false
	}
	for _, titleID := range loaded.rewardsOf[achieveID] {
		if title.Known(titleID) {
			c.GrantTitle(titleID, nowMs)
		}
	}
	return true
}

/*
================
Earned

Whether every condition of the achievement stands at its required
value on the character's record.
================
*/
func Earned(c *domain.Character, achieveID uint32) bool {
	conditions := loaded.conditionsOf[achieveID]
	if len(conditions) == 0 {
		return false
	}
	for _, condition := range conditions {
		if c.AchievementProgressFor(condition.ID) < condition.Required {
			return false
		}
	}
	return true
}
