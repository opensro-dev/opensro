/*
===========================================================================

player_kill_objective.go - the Anubis player-kill objective (#5994)

Port-only, later-native. The v1.188 server's three Anubis "Bloody Fatal
Combat" repeatables (QNO_SD_GU_008, _014, _020) ask for twenty enemy-job
players at level 105 or higher killed in the Shrine. The later client
strings name the victim's job, level and place; the port has no later
quest script to read, so the region test is an inference: the seven
Pharaoh Temple dungeons (pharaohtemple.IsRegion), the same temple set
the association entry count uses.

Progress is the record's counter, as a monster kill objective's: it starts
at zero at the acceptance and PlayerKillUpdater adds one for each matching
fatal player kill, up to KillCount. The action lane calls it inside the
fatal hit's door with the killer and the victim's job suit, pre-death
level and current region. The killer's own line suit gates the counter
(jobConditionMet): an active line the killer has withdrawn from keeps its
progress for later, so one kill cannot advance two job lines at once. A
PvP kill counts for the killer alone, never through the monster party
fan-out.

===========================================================================
*/
package quest

import (
	"fmt"
	"slices"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
PlayerKillRule

One player-kill objective's target rule: the victim must wear one of
Jobs, be at least MinLevel, and stand in one of Regions when it falls.
================
*/
type PlayerKillRule struct {
	Jobs     []uint8
	MinLevel uint8
	Regions  []uint16
}

/*
================
validatePlayerKillRule

Refuse a player-kill objective without a complete target rule, and a
rule attached to any other objective.
================
*/
func validatePlayerKillRule(spec QuestSpec) error {
	if spec.Objective != ObjectivePlayerKill {
		if spec.PlayerKill != nil {
			return fmt.Errorf("quest %s carries a player-kill rule on objective %d", spec.Codename, spec.Objective)
		}
		return nil
	}
	if spec.KillCount == 0 || spec.PlayerKill == nil ||
		len(spec.PlayerKill.Jobs) == 0 || spec.PlayerKill.MinLevel == 0 || len(spec.PlayerKill.Regions) == 0 {
		return fmt.Errorf("quest definitions: %s has no player-kill target/count", spec.Codename)
	}
	return nil
}

/*
================
Runtime.PlayerKillUpdater

The updater the action lane runs inside the fatal hit's door for a
player kill: every active ObjectivePlayerKill quest whose rule matches
the victim's job suit, pre-death level and region counts one more kill,
and its progress is sent. Opens no door of its own.
================
*/
func (rt *Runtime) PlayerKillUpdater() func(*enterworld.Character, uint8, int64, uint16) ([]wire.Frame, bool) {
	return func(killer *enterworld.Character, victimJob uint8, victimLevel int64, regionID uint16) ([]wire.Frame, bool) {
		if killer == nil || killer.DeletePending {
			return nil, false
		}
		var frames []wire.Frame
		for index, record := range killer.ActiveQuests {
			def, ok := rt.Defs.ByRefID(record.RefID)
			if !ok || def.Objective != ObjectivePlayerKill || recordProgress(record) >= def.KillCount {
				continue
			}
			if !jobConditionMet(killer, def.JobCondition) ||
				!playerKillMatches(def.PlayerKill, victimJob, victimLevel, regionID) {
				continue
			}
			updated, _ := withJournalTargets(killer, def, BuildActiveQuestRecord(def, recordProgress(record)+1))
			killer.ActiveQuests[index] = updated
			frames = append(frames, missionProgressFrames(def, record, updated)...)
		}
		return frames, len(frames) > 0
	}
}

/*
================
playerKillMatches

Whether one victim meets the rule: its worn job suit, level at the blow
and region at the fall.
================
*/
func playerKillMatches(rule *PlayerKillRule, victimJob uint8, victimLevel int64, regionID uint16) bool {
	if rule == nil || victimLevel < int64(rule.MinLevel) {
		return false
	}
	return slices.Contains(rule.Jobs, victimJob) && slices.Contains(rule.Regions, regionID)
}
