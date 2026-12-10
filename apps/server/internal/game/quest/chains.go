/*
===========================================================================

chains.go - shared quest prerequisite admission and graph validation

Completed predecessors and currently active companions are distinct native
conditions. NPC offers, map markers and acceptance use the same predicate.

===========================================================================
*/
package quest

import (
	"fmt"
	"slices"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
prerequisitesMet

An active requirement cannot be satisfied by an already completed quest.
Every required quest must be completed, as many times as its count asks;
every required ended quest must be ended and never completed; of the
any-of list, one.
================
*/
func prerequisitesMet(c *enterworld.Character, def *Definition) bool {
	if def.AcceptanceUnavailable != "" {
		return false
	}
	for i, id := range def.RequiredQuestIDs {
		need := uint32(1)
		if i < len(def.RequiredQuestCompletions) {
			need = def.RequiredQuestCompletions[i]
		}
		if !questCompleted(c, id) || completionCount(c, id) < need {
			return false
		}
	}
	for _, id := range def.RequiredActiveQuestIDs {
		if activeQuestIndex(c, id) < 0 {
			return false
		}
	}
	for _, id := range def.RequiredEndedQuestIDs {
		if !questEnded(c, id) || completionCount(c, id) > 0 {
			return false
		}
	}
	if !heldItemsMet(c, def) || !jobConditionMet(c, def.JobCondition) {
		return false
	}
	return len(def.RequiredAnyQuestIDs) == 0 || slices.ContainsFunc(def.RequiredAnyQuestIDs, func(id uint32) bool {
		return questCompleted(c, id)
	})
}

/*
================
heldItemsMet

The server's prerequisite check under flag 4: every RequiredHeldItems
codename held at least once (an item count above zero), and one of
RequiredAnyHeldItems when listed. The count's location argument (2) is
taken to mean the bag: inference, as every item these lists name is a
quest item that only the bag holds.
================
*/
func heldItemsMet(c *enterworld.Character, def *Definition) bool {
	for _, code := range def.RequiredHeldItems {
		if captureItemCount(c, code) == 0 {
			return false
		}
	}
	return len(def.RequiredAnyHeldItems) == 0 || slices.ContainsFunc(def.RequiredAnyHeldItems, func(code string) bool {
		return captureItemCount(c, code) > 0
	})
}

/*
================
JobCondition

The prerequisite check under flag 0x1000: byte +0x21 set requires the job state
(the server's player job state, the worn suit's job, zero outside job mode)
to equal +0x20; clear, to differ from it. The trade quests require a
dressed trader (1, set); Rahid 3 and 4 refuse a dressed thief (2, clear).
================
*/
type JobCondition struct {
	Job      uint8
	Required bool
}

/*
================
jobConditionMet
================
*/
func jobConditionMet(c *enterworld.Character, condition *JobCondition) bool {
	if condition == nil {
		return true
	}
	return (enterworld.DressedJob(c) == condition.Job) == condition.Required
}

/*
================
admissionLevel

The lowest level that may take def: its MinLevel when the class sets one,
else the questdata level.
================
*/
func admissionLevel(def *Definition) int64 {
	if def.MinLevel > 0 {
		return int64(def.MinLevel)
	}
	return int64(def.Level)
}

/*
================
levelAdmitted

Whether a character of this level may be offered and take the quest:
at its admission level or above, and at its MaxLevel or below when it
names one (port-only, custom, #6167).
================
*/
func levelAdmitted(def *Definition, level int64) bool {
	return level >= admissionLevel(def) && (def.MaxLevel == 0 || level <= int64(def.MaxLevel))
}

/*
================
CountAboveLevel

How many of defs no character capped at limit can take, and the
highest level any of them asks: the boot warning's count (#5013).
Content above the max stays loaded; this only measures it, on the
same admission level the quest offer checks.
================
*/
func CountAboveLevel(defs []*Definition, limit int64) (int, int64) {
	count, highest := 0, int64(0)
	for _, def := range defs {
		if def == nil {
			continue
		}
		if level := admissionLevel(def); level > limit {
			count++
			highest = max(highest, level)
		}
	}
	return count, highest
}

/*
================
validateQuestChains

Check both dependency families at load time, never recursively on NPC clicks.
================
*/
func validateQuestChains(defs *Definitions) error {
	visited := map[uint32]uint8{}
	var visit func(*Definition) error
	visit = func(def *Definition) error {
		if visited[def.RefID] == 1 {
			return fmt.Errorf("cyclic quest dependency at %s", def.Codename)
		}
		if visited[def.RefID] == 2 {
			return nil
		}
		visited[def.RefID] = 1
		parents := append([]uint32(nil), def.RequiredQuestIDs...)
		parents = append(parents, def.RequiredActiveQuestIDs...)
		parents = append(parents, def.RequiredAnyQuestIDs...)
		for _, id := range parents {
			parent, ok := defs.ByRefID(id)
			if !ok {
				if defs.externalPrerequisites[id] {
					continue
				}
				return fmt.Errorf("missing predecessor %d", id)
			}
			if err := visit(parent); err != nil {
				return err
			}
		}
		visited[def.RefID] = 2
		return nil
	}
	for _, def := range defs.All() {
		if err := visit(def); err != nil {
			return err
		}
	}
	return nil
}
