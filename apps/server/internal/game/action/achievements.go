/*
===========================================================================

achievements.go - the achievement tracker: a character's events
advance its conditions inside its record door, and each completion
pays its honor and tells the player after the door (#3502, #6176)

Later-native behaviour (game/achievement, domain.AchievementState,
schema 70): the later client's achievements each ask for a set of
conditions and grant titles on completion. game/achievement owns the
rules (what an event matches, unlocking, completion, the titles);
this file owns the doors and what follows a completion.

Two ways in:

  - A kill's settlement records the credited killer (the same
    resolution the kill's other counters use - the fatal actor, or
    the winning representative when a companion landed the blow), and
    every lane that settles a kill drains its settlement's events
    here, one record-door update per killer.
  - Every other source (gold, item use, level, match wins:
    achievement_sources.go) queues its event, and the tick drains the
    queue (achievement_queue.go), one door per character.

What does not earn a kill: a GM-lane kill (the settlement's counting
switch is off there, so nothing is recorded) and a conjured monster
(GM-spawned) - hunted, not conjured, the seal board's rule for the
same settlement.

A completion pays Activity Honor by tier (port-only, custom;
achievement/tiers.go) and prints the later client's completion line,
UIIT_MSG_ACHIEVEMENT_COMPLETE, on the notice channel, both after the
door so neither runs under the record's lock.

===========================================================================
*/

package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
)

// The door labels the tracker commits under.
const (
	achievementKillDoor  = "achievement-kill"
	achievementEventDoor = "achievement"
)

// achievementCompleteNotice is the later client's
// UIIT_MSG_ACHIEVEMENT_COMPLETE (v1.696 textuisystem).
const achievementCompleteNotice = "The [%s] achievement has been completed."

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
		rt.recordAchievements(division, group.killer, achievementKillDoor, killEvents(group.kills), lastKillMs(group.kills))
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
killEvents

One kill event per recorded kill.
================
*/
func killEvents(kills []achievementKill) []achievement.Event {
	events := make([]achievement.Event, 0, len(kills))
	for _, kill := range kills {
		events = append(events, achievement.Event{Kind: achievement.KindMonsterKill, MonsterID: kill.monsterRefObjID, Amount: 1})
	}
	return events
}

/*
================
lastKillMs

The latest kill's instant: the grant instant a completion earns.
================
*/
func lastKillMs(kills []achievementKill) int64 {
	var at int64
	for _, kill := range kills {
		at = max(at, kill.nowMs)
	}
	return at
}

/*
================
recordAchievements

Runs one character's events through its record door, then settles
what they completed and pushes the page's snapshot once. Progress alone commits; events that touch no
open condition change nothing and the record stays unwritten.
================
*/
func (rt *Runtime) recordAchievements(division string, c *enterworld.Character, label string, events []achievement.Event, nowMs int64) {
	if c == nil || len(events) == 0 {
		return
	}
	var completed []uint32
	committed := rt.deps.UpdateDeferred(c, label, func() bool {
		var changed bool
		changed, completed = achievement.Advance(c, events, nowMs)
		return changed
	})
	if !committed {
		return
	}
	for _, achieveID := range completed {
		rt.settleAchievementCompletion(division, c, achieveID)
	}
	if len(completed) > 0 && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, []wire.Frame{achievementWindowFrame(c)})
	}
}

/*
================
settleAchievementCompletion

What follows one completion: its tier's honor, once (the ledger
reference is the guard), and the completion line to the player.
================
*/
func (rt *Runtime) settleAchievementCompletion(division string, c *enterworld.Character, achieveID uint32) {
	if rt.HonorAwards != nil {
		earning := honor.Earning{CharacterID: c.ID, Source: achievement.HonorSource(achieveID), Ref: achievement.HonorRef(achieveID, c.ID)}
		if _, err := rt.HonorAwards.Earn(earning); err != nil {
			log.WithError(err).WithField("character", c.ID).Warn("achievement honor: award refused")
		}
	}
	row, ok := achievement.Get(achieveID)
	if !ok || rt.PushCharacterFrames == nil {
		return
	}
	notice := wire.NotificationFrame(fmt.Sprintf(achievementCompleteNotice, row.Name))
	rt.PushCharacterFrames(division, c.Name, []wire.Frame{notice})
}
