/*
===========================================================================

road.go - stop a beta export that promises an unavailable chapter or hunt

===========================================================================
*/
package main

import (
	"fmt"
	"slices"

	"opensro.online/server/internal/catalogue"
	"opensro.online/server/internal/game/quest"
)

const (
	caveB3         = 0x8005
	caveB4         = 0x8004
	firstB4Chapter = 96
)

/*
================
verifyRoadCatalogue

Check against the actual exported monster nests and quests together.
================
*/
func verifyRoadCatalogue(rows []catalogue.Quest, monsters []catalogue.Monster) error {
	if !quest.RoadEnabled() {
		return nil
	}
	byID := make(map[uint32]*catalogue.Quest, len(rows))
	for i := range rows {
		byID[rows[i].ID] = &rows[i]
	}
	byCode := make(map[string]*catalogue.Monster, len(monsters))
	for i := range monsters {
		byCode[monsters[i].Codename] = &monsters[i]
	}
	for _, r := range quest.RoadContracts() {
		if err := verifyRoadChapter(r, byID[r.ID], byCode[r.Objective.Monsters[0]]); err != nil {
			return err
		}
	}
	return nil
}

/*
================
verifyRoadChapter
================
*/
func verifyRoadChapter(r quest.DailyQuestRow, row *catalogue.Quest, mob *catalogue.Monster) error {
	if row == nil || row.Status != catalogue.StatusImplemented || row.Repeatable || row.Codename != r.Codename ||
		row.Name != r.Text.Title || row.MinLevel != int(r.MinLevel) || row.Giver == nil || row.Giver.Codename != r.Npc ||
		row.Finisher == nil || row.Finisher.Codename != r.Npc {
		return fmt.Errorf("road: %s offer disagrees with manager table", r.Codename)
	}
	rewards := row.Rewards
	if rewards.Exp != r.Rewards.Exp || rewards.SkillExp != r.Rewards.SkillExp || rewards.PaidExp != 0 || rewards.PaidSkillExp != 0 {
		return fmt.Errorf("road: %s journal and catalogue rewards disagree", r.Codename)
	}
	region := uint16(caveB3)
	if r.MinLevel >= firstB4Chapter {
		region = caveB4
	}
	if mob == nil || !slices.Contains(mob.Regions, region) || len(row.Objectives) != 1 || row.Objectives[0].Count != r.Objective.Count ||
		len(row.Objectives[0].Targets) != 1 || row.Objectives[0].Targets[0].Codename != mob.Codename {
		return fmt.Errorf("road: %s missing target or nest in region %d", r.Codename, region)
	}
	return nil
}
