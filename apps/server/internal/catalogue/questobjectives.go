/*
===========================================================================

questobjectives.go - quest targets and eligible roll probabilities

===========================================================================
*/
package catalogue

import "opensro.online/server/internal/game/quest"

/*
================
QuestTarget
================
*/
type QuestTarget struct {
	MonsterID uint32 `json:"monsterId,omitempty"`
	Codename  string `json:"codename"`
	Name      string `json:"name"`
	Grade     *uint8 `json:"grade,omitempty" doc:"Required base monster grade, including grade zero; absent means any grade."`
}

/*
================
QuestObjective
================
*/
type QuestObjective struct {
	Kind         string        `json:"kind"`
	Stage        int           `json:"stage" doc:"Quest stage, starting at 1. Missions at the same stage run together."`
	Optional     bool          `json:"optional,omitempty"`
	Count        uint32        `json:"count"`
	ItemID       uint32        `json:"itemId,omitempty"`
	ItemCodename string        `json:"itemCodename,omitempty"`
	Targets      []QuestTarget `json:"targets,omitempty"`
	Drops        []QuestDrop   `json:"drops,omitempty"`
}

/*
================
QuestDrop
================
*/
type QuestDrop struct {
	ItemID              uint32       `json:"itemId,omitempty"`
	ItemCodename        string       `json:"itemCodename"`
	Target              *QuestTarget `json:"target,omitempty" doc:"Absent when any monster qualifies."`
	Chance              float64      `json:"chance" doc:"Probability per eligible kill while this mission can roll; an earlier mission's successful drop can use the kill first."`
	MaxHeld             uint32       `json:"maxHeld"`
	Count               uint16       `json:"count" doc:"Items per successful roll; the stack can shrink to the remaining held allowance."`
	MinLevel            uint8        `json:"minLevel,omitempty"`
	LimitedStack        bool         `json:"limitedStack,omitempty"`
	Party               bool         `json:"party,omitempty"`
	Personal            bool         `json:"personal"`
	RequiresActiveQuest bool         `json:"requiresActiveQuest"`
	Award               bool         `json:"award,omitempty" doc:"The script credits the bag after the kill. Otherwise the item appears as personal ground loot."`
}

/*
================
QuestActionRoll
================
*/
type QuestActionRoll struct {
	Kind         string             `json:"kind"`
	ToolID       uint32             `json:"toolId,omitempty"`
	ToolCodename string             `json:"toolCodename"`
	Target       *QuestTarget       `json:"target,omitempty"`
	MaxHeld      uint32             `json:"maxHeld,omitempty"`
	Outcomes     []QuestRollOutcome `json:"outcomes"`
}

/*
================
QuestRollOutcome
================
*/
type QuestRollOutcome struct {
	ItemID       uint32  `json:"itemId,omitempty"`
	ItemCodename string  `json:"itemCodename,omitempty" doc:"Absent when the outcome gives nothing."`
	Chance       float64 `json:"chance" doc:"Probability per eligible attempt."`
}

/*
================
questTarget
================
*/
func (source QuestSource) questTarget(code string, grade *uint8) QuestTarget {
	target := QuestTarget{Codename: code, Grade: grade}
	if source.Monsters != nil {
		if ref, ok := source.Monsters.CharacterRefByCodename(code); ok {
			target.MonsterID, target.Name = ref.RefObjID, source.Text(ref.NameStrID)
		}
	}
	if target.Name == "" {
		target.Name = source.Text("SN_" + code)
	}
	if target.Name == "" {
		target.Name = code
	}
	return target
}

/*
================
questObjectives
================
*/
func (source QuestSource) questObjectives(def *quest.Definition) []QuestObjective {
	var rows []QuestObjective
	for _, mission := range def.ObjectiveMissions() {
		d := mission.Definition
		row := QuestObjective{Stage: mission.Stage, Optional: mission.Optional}
		switch d.Objective {
		case quest.ObjectiveKill:
			row.Kind, row.Count = "kill", d.KillCount
			for i, code := range d.KillMonsterCodenames {
				var grade *uint8
				if len(d.KillRanks) > i {
					grade = &d.KillRanks[i]
				}
				row.Targets = append(row.Targets, source.questTarget(code, grade))
			}
		case quest.ObjectiveCollect:
			row.Kind, row.Count = "collect", d.CollectCount
			row.ItemID, row.ItemCodename = d.CollectItemRefID, d.CollectItemCodename
		default:
			continue
		}
		row.Drops = source.questDrops(d)
		rows = append(rows, row)
	}
	return rows
}

/*
================
questDrops
================
*/
func (source QuestSource) questDrops(def *quest.Definition) []QuestDrop {
	var drops []QuestDrop
	for _, drop := range def.ObjectiveDrops(source.Hwan) {
		row := QuestDrop{ItemID: source.ItemID(drop.Item), ItemCodename: drop.Item, Chance: drop.Chance,
			MaxHeld: drop.MaxHeld, Count: drop.Count, MinLevel: drop.MinLevel, LimitedStack: drop.LimitedStack,
			Party: def.StartParty(), Personal: true, RequiresActiveQuest: true, Award: drop.Award}
		if drop.Monster != "" {
			target := source.questTarget(drop.Monster, drop.Grade)
			row.Target = &target
		}
		drops = append(drops, row)
	}
	return drops
}

/*
================
questActionRolls
================
*/
func (source QuestSource) questActionRolls(def *quest.Definition) []QuestActionRoll {
	var rows []QuestActionRoll
	for _, roll := range def.ObjectiveRolls(source.Hwan, source.Tunables) {
		row := QuestActionRoll{Kind: roll.Kind, ToolID: source.ItemID(roll.Tool), ToolCodename: roll.Tool, MaxHeld: roll.MaxHeld}
		if roll.Target != "" {
			target := source.questTarget(roll.Target, nil)
			row.Target = &target
		}
		for _, outcome := range roll.Outcomes {
			items := QuestRollOutcome{ItemCodename: outcome.Item, Chance: outcome.Chance}
			if outcome.Item != "" {
				items.ItemID = source.ItemID(outcome.Item)
			}
			row.Outcomes = append(row.Outcomes, items)
		}
		rows = append(rows, row)
	}
	return rows
}
