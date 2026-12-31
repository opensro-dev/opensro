/*
===========================================================================

road_test.go - exercise the cross-file gate without requiring variant assets

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/catalogue"
	"opensro.online/server/internal/game/quest"
	"testing"
)

/*
================
TestRoadCatalogue
================
*/
func TestRoadCatalogue(t *testing.T) {
	t.Setenv(quest.EnvRoad, "off")
	if err := verifyRoadCatalogue(nil, nil); err != nil {
		t.Fatal(err)
	}
	t.Setenv(quest.EnvRoad, "on")
	if err := verifyRoadCatalogue(nil, nil); err == nil {
		t.Fatal("empty catalogue accepted")
	}
	var rows []catalogue.Quest
	var monsters []catalogue.Monster
	for _, r := range quest.RoadContracts() {
		npc := &catalogue.QuestNPC{Codename: r.Npc}
		code := r.Objective.Monsters[0]
		m := catalogue.Monster{Codename: code, Regions: []uint16{caveB3, caveB4}}
		monsters = append(monsters, m)
		row := catalogue.Quest{ID: r.ID, Codename: r.Codename, Name: r.Text.Title, MinLevel: int(r.MinLevel), Giver: npc, Finisher: npc,
			Rewards:    catalogue.QuestRewards{Exp: r.Rewards.Exp, SkillExp: r.Rewards.SkillExp},
			Objectives: []catalogue.QuestObjective{{Count: r.Objective.Count, Targets: []catalogue.QuestTarget{{Codename: code}}}}}
		row.Status = catalogue.StatusImplemented
		rows = append(rows, row)
	}
	if err := verifyRoadCatalogue(rows, monsters); err != nil {
		t.Fatal(err)
	}
	rows[0].Rewards.PaidExp = 1
	if err := verifyRoadCatalogue(rows, monsters); err == nil {
		t.Fatal("double scaling accepted")
	}
	rows[0].Rewards.PaidExp = 0
	monsters[0].Regions = nil
	if err := verifyRoadCatalogue(rows, monsters); err == nil {
		t.Fatal("missing nest accepted")
	}
}
