/*
===========================================================================

character_achievement.go - the achievement progress on the character record

The later client's achievements (#3502 slice C): each achievement is
a set of conditions in its tables (game/achievement), and a
character completes one when every condition reaches its required
value. Progress is one count per condition ever advanced, the
completed list the achievement ids finished; both ride behind one
pointer (store schema 70) so the record shell grows one word and
the combat copies that clone the shell per pulse do not pay slice
headers for progress they never read. Only the tracker advances
this state (action/achievements.go), inside the record door.

===========================================================================
*/
package domain

/*
================
AchievementProgress

One advanced condition's count, capped by the tracker at the
condition's required value. Order is first-advanced order.
================
*/
type AchievementProgress struct {
	ConditionID uint32 `json:"conditionId"`
	Count       uint32 `json:"count"`
}

/*
================
AchievementState

The character's achievement progress: one row per condition ever
advanced and the achievements completed, in completion order. Nil
on the record until the first condition advances.
================
*/
type AchievementState struct {
	Progress  []AchievementProgress `json:"progress,omitempty"`
	Completed []uint32              `json:"completed,omitempty"`
}

/*
================
AchievementProgressFor

The count recorded for one condition; 0 while it never advanced.
================
*/
func (c *Character) AchievementProgressFor(conditionID uint32) uint32 {
	if c.Achievements == nil {
		return 0
	}
	for _, row := range c.Achievements.Progress {
		if row.ConditionID == conditionID {
			return row.Count
		}
	}
	return 0
}

/*
================
AdvanceAchievement

Advance one condition by one (AdvanceAchievementBy).
================
*/
func (c *Character) AdvanceAchievement(conditionID, required uint32) uint32 {
	return c.AdvanceAchievementBy(conditionID, 1, required)
}

/*
================
AdvanceAchievementBy

Advance one condition by amount, never past its required value, and
return the recorded count. The state is created on the first
advance, so an untracked character stays nil; an amount of zero
records nothing.
================
*/
func (c *Character) AdvanceAchievementBy(conditionID, amount, required uint32) uint32 {
	if amount == 0 {
		return c.AchievementProgressFor(conditionID)
	}
	if c.Achievements == nil {
		c.Achievements = &AchievementState{}
	}
	for i, row := range c.Achievements.Progress {
		if row.ConditionID != conditionID {
			continue
		}
		c.Achievements.Progress[i].Count = cappedProgress(row.Count, amount, required)
		return c.Achievements.Progress[i].Count
	}
	count := cappedProgress(0, amount, required)
	c.Achievements.Progress = append(c.Achievements.Progress, AchievementProgress{ConditionID: conditionID, Count: count})
	return count
}

/*
================
RefundAchievementBy

Take amount back off one condition, never below zero, and return the
recorded count. A character with no record of the condition records
nothing.
================
*/
func (c *Character) RefundAchievementBy(conditionID, amount uint32) uint32 {
	if c.Achievements == nil {
		return 0
	}
	for i, row := range c.Achievements.Progress {
		if row.ConditionID == conditionID {
			c.Achievements.Progress[i].Count = row.Count - min(row.Count, amount)
			return c.Achievements.Progress[i].Count
		}
	}
	return 0
}

/*
================
cappedProgress

count plus amount, held at required and safe from wrapping.
================
*/
func cappedProgress(count, amount, required uint32) uint32 {
	if count >= required || amount >= required-count {
		return max(count, required)
	}
	return count + amount
}

/*
================
AchievementCompleted

Whether the character already completed the achievement.
================
*/
func (c *Character) AchievementCompleted(id uint32) bool {
	if c.Achievements == nil {
		return false
	}
	for _, done := range c.Achievements.Completed {
		if done == id {
			return true
		}
	}
	return false
}

/*
================
CompleteAchievement

Mark the achievement completed: true when this call completed it,
false when it already stood completed, so a source that re-runs
its rule cannot grant its rewards twice.
================
*/
func (c *Character) CompleteAchievement(id uint32) bool {
	if c.AchievementCompleted(id) {
		return false
	}
	if c.Achievements == nil {
		c.Achievements = &AchievementState{}
	}
	c.Achievements.Completed = append(c.Achievements.Completed, id)
	return true
}
