/*
===========================================================================

achievements.go - the achievement tracker: credited kills advance
conditions, completions grant their titles (#3502 slice C)

Later-native behaviour (game/achievement, domain.AchievementState,
schema 70): the later client's achievements each ask for a set of
conditions and grant titles on completion - the system's only
rewards in its tables. This slice tracks the monster-kill condition
kind: a kill's settlement records the credited killer (the same
resolution the kill's other counters use - the fatal actor, or the
winning representative when a companion landed the blow), and every
lane that settles a kill drains its settlement's events here, one
record-door update per killer.

Advancing, completing and granting all land inside that one update:
when every condition of an achievement stands at its required value
the achievement completes and each reward title the title table
carries is granted through the domain's GrantTitle, so the granted
title stands in the Title window's owned list from the same commit
that recorded the final kill. GrantTitle dedupes, so a source that
re-runs its rule cannot rewrite the original grant's instant.

What does not earn: a GM-lane kill (the settlement's counting switch
is off there, so nothing is recorded) and a conjured monster
(GM-spawned) - hunted, not conjured, the seal board's rule for the
same settlement. A linked body struck dead by its god's death
settles as its own kill of the same killer, so it records its own
event like any kill. Kinds other than the kill kind import with
their rows intact and never advance in this slice; their counters
(gold, trade, arena, fortress, job, level...) are not readable from
the tables alone and land with their own slices, as does the
achievement window's progress wire - a completion is visible today
through the title it grants.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/title"
)

// achievementKill is one credited kill a settlement recorded for the
// tracker: who is credited, which monster object died, and when.
type achievementKill struct {
	killer          *enterworld.Character
	monsterRefObjID uint32
	nowMs           int64
}

// achievementKillGroup is one killer's recorded kills, drained under
// that killer's single record-door update.
type achievementKillGroup struct {
	killer *enterworld.Character
	kills  []achievementKill
}

/*
================
trackAchievementKills

Drains a settlement's recorded kills: one deferred update per
credited killer, opened where the caller already runs the kill's
other deferred work (the quest-kill shares). A settlement with no
recorded kills never reaches a door.
================
*/
func (rt *Runtime) trackAchievementKills(division string, settlement *monsterSettlement) {
	for _, group := range groupAchievementKills(settlement.achievementKills) {
		rt.applyAchievementKills(group)
	}
}

/*
================
groupAchievementKills

Groups recorded kills by their credited killer, in first-seen
order, so each killer's whole settlement advances under one door.
================
*/
func groupAchievementKills(kills []achievementKill) []achievementKillGroup {
	groups := []achievementKillGroup{}
	index := map[*enterworld.Character]int{}
	for _, kill := range kills {
		at, ok := index[kill.killer]
		if !ok {
			at = len(groups)
			index[kill.killer] = at
			groups = append(groups, achievementKillGroup{killer: kill.killer})
		}
		groups[at].kills = append(groups[at].kills, kill)
	}
	return groups
}

/*
================
applyAchievementKills

Runs one killer's kills through the tracker inside its record door.
Progress alone commits; a killer whose kills touch no tracked
condition changes nothing and its record stays unwritten.
================
*/
func (rt *Runtime) applyAchievementKills(group achievementKillGroup) {
	rt.deps.UpdateDeferred(group.killer, "achievement-kill", func() bool {
		return advanceKillerAchievements(group.killer, group.kills)
	})
}

/*
================
advanceKillerAchievements

Advances every tracked condition the killer's kills name, then
completes each touched achievement whose conditions all stand at
their required value and grants its reward titles. True when the
record moved.
================
*/
func advanceKillerAchievements(killer *enterworld.Character, kills []achievementKill) bool {
	changed := false
	touched := touchedAchievements(killer, kills, &changed)
	for _, achieveID := range touched.order {
		if !achievementEarned(killer, achieveID) {
			continue
		}
		if !killer.CompleteAchievement(achieveID) {
			continue
		}
		changed = true
		grantAchievementTitles(killer, achieveID, touched.atMs[achieveID])
	}
	return changed
}

// touchedSet is the achievements a killer's kills advanced, in
// first-touched order, with the instant of the latest touch (the
// grant instant a completion earns).
type touchedSet struct {
	order []uint32
	atMs  map[uint32]int64
}

/*
================
touchedAchievements

Advances the tracked conditions of every kill and collects the
achievements they belong to. A completed achievement's conditions
no longer advance, so its progress rows stand as earned.
================
*/
func touchedAchievements(killer *enterworld.Character, kills []achievementKill, changed *bool) touchedSet {
	touched := touchedSet{atMs: map[uint32]int64{}}
	for _, kill := range kills {
		for _, condition := range achievement.ConditionsForMonster(kill.monsterRefObjID) {
			markTouched(&touched, kill, condition, killer, changed)
		}
	}
	return touched
}

/*
================
markTouched

Advances one condition for one kill and records its achievement as
touched at the kill's instant.
================
*/
func markTouched(touched *touchedSet, kill achievementKill, condition achievement.Condition, killer *enterworld.Character, changed *bool) {
	if killer.AchievementCompleted(condition.AchieveID) {
		return
	}
	before := killer.AchievementProgressFor(condition.ID)
	if killer.AdvanceAchievement(condition.ID, condition.Required) != before {
		*changed = true
	}
	if _, ok := touched.atMs[condition.AchieveID]; !ok {
		touched.order = append(touched.order, condition.AchieveID)
	}
	touched.atMs[condition.AchieveID] = kill.nowMs
}

/*
================
achievementEarned

Whether every condition of the achievement stands at its required
value on the killer's record.
================
*/
func achievementEarned(killer *enterworld.Character, achieveID uint32) bool {
	conditions := achievement.ConditionsOf(achieveID)
	if len(conditions) == 0 {
		return false
	}
	for _, condition := range conditions {
		if killer.AchievementProgressFor(condition.ID) < condition.Required {
			return false
		}
	}
	return true
}

/*
================
grantAchievementTitles

Grants the titles completing the achievement rewards, at the
completing kill's instant. A reward the title table does not carry
grants nothing (the title import skipped an unlocalized title), and
GrantTitle itself keeps the first grant's instant.
================
*/
func grantAchievementTitles(killer *enterworld.Character, achieveID uint32, nowMs int64) {
	for _, titleID := range achievement.RewardsOf(achieveID) {
		if title.Known(titleID) {
			killer.GrantTitle(titleID, nowMs)
		}
	}
}
