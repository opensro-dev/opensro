/*
===========================================================================

objective_view.go - read-only catalogue view of quest missions and awards

Use the same stage, mission, drop and roll rules as the live quest.
===========================================================================
*/
package quest

import "opensro.online/server/internal/game/tunables"

/*
================
ObjectiveMission
================
*/
type ObjectiveMission struct {
	Definition *Definition
	Stage      int
	Optional   bool
}

/*
================
ObjectiveMissions
================
*/
func (def *Definition) ObjectiveMissions() []ObjectiveMission {
	var rows []ObjectiveMission
	for stage := 0; stage < max(1, len(def.Stages)); stage++ {
		current, ok := definitionAtStage(def, uint16(stage))
		if !ok {
			continue
		}
		for i := 0; i < missionCount(current); i++ {
			optional := current.Objective == ObjectiveParallel && current.Objectives[i].Optional
			rows = append(rows, ObjectiveMission{missionDefinition(current, i), stage + 1, optional})
		}
	}
	return rows
}

/*
================
ObjectiveDrop

Odds for the item while this mission is eligible to roll. A blank
monster matches any species. Award names the delivery to the bag.
================
*/
type ObjectiveDrop struct {
	Item, Monster string
	Grade         *uint8
	Chance        float64
	MaxHeld       uint32
	Count         uint16
	MinLevel      uint8
	Award         bool
	LimitedStack  bool
}

/*
================
ObjectiveDrops
================
*/
func (def *Definition) ObjectiveDrops(hwan HwanKnobs) []ObjectiveDrop {
	if def.Codename == ivy3QuestCodename && def.Objective == ObjectiveKill {
		return def.ivyObjectiveDrops()
	}
	rule := def.MonsterDrop
	if def.Objective != ObjectiveCollect || rule == nil {
		return nil
	}
	item := rule.ItemCodename
	if item == "" {
		item = def.CollectItemCodename
	}
	held := rule.MaxHeld
	if held == 0 {
		held = def.CollectCount
	}
	row := ObjectiveDrop{Item: item, MaxHeld: held, Count: max(1, rule.DropCount), MinLevel: rule.MinPlayerLevel,
		LimitedStack: rule.FastDrop}
	if rule.FastDrop {
		row.Count = uint16(min(uint32(hwan.OstraconDropCount()), held))
	}
	if rule.AnyMonster {
		row.Chance = QuestDropProbability(rule.ChancePercent)
		return []ObjectiveDrop{row}
	}
	return speciesObjectiveDrops(rule, row)
}

/*
================
speciesObjectiveDrops
================
*/
func speciesObjectiveDrops(rule *MonsterDropRule, row ObjectiveDrop) []ObjectiveDrop {
	rows := make([]ObjectiveDrop, 0, len(rule.MonsterCodenames))
	for i, code := range rule.MonsterCodenames {
		row.Monster = code
		chance := rule.ChancePercent
		if len(rule.SpeciesChancePercent) > 0 {
			chance = rule.SpeciesChancePercent[i]
		}
		if len(rule.MonsterGrades) > 0 {
			grade := rule.MonsterGrades[i]
			row.Grade = &grade
		}
		row.Chance = QuestDropProbability(chance)
		rows = append(rows, row)
	}
	return rows
}

/*
================
ivyObjectiveDrops

These items are credited by Ivy's script after the relevant kill.
================
*/
func (def *Definition) ivyObjectiveDrops() []ObjectiveDrop {
	if len(def.KillMonsterCodenames) != 1 {
		return nil
	}
	row := ObjectiveDrop{Monster: def.KillMonsterCodenames[0], Count: 1, MaxHeld: 1, Chance: 1, Award: true}
	switch row.Monster {
	case ivy3BloodSource:
		row.Item, row.Chance = ivy3BloodCodename, QuestDropProbability(ivy3BloodPercent)
	case ivy3BossCodename:
		row.Item = ivy3HairCodename
	default:
		for _, area := range ivy3HornAreas {
			if area.monster == row.Monster {
				row.Item = area.sign
				break
			}
		}
	}
	if row.Item == "" {
		return nil
	}
	return []ObjectiveDrop{row}
}

/*
================
ObjectiveRoll

An attempt with a tool or trap, and its eligible success outcomes.
Blank item is the Niya trap's explicit nothing outcome.
================
*/
type ObjectiveRoll struct {
	Kind, Tool, Target string
	MaxHeld            uint32
	Outcomes           []ObjectiveRollOutcome
}

/*
================
ObjectiveRollOutcome
================
*/
type ObjectiveRollOutcome struct {
	Item   string
	Chance float64
}

/*
================
ObjectiveRolls
================
*/
func (def *Definition) ObjectiveRolls(hwan HwanKnobs, settings *tunables.Settings) []ObjectiveRoll {
	if def.Codename == stableQuest && settings != nil {
		return []ObjectiveRoll{{Kind: "purify", Tool: holyWater, MaxHeld: stableFilthTarget,
			Outcomes: []ObjectiveRollOutcome{{stableFilth, objectiveRollChance(func(value uint32) bool {
				return gatherAtMostWins(value, stablePurifyChance(settings))
			})}}}}
	}
	for _, race := range hwanRaces {
		switch def.Codename {
		case hwanQuest(race, 1, "4_1"):
			return []ObjectiveRoll{niyaObjectiveRoll(hwan)}
		case hwanQuest(race, 2, "4"):
			return []ObjectiveRoll{{Kind: "dig", Tool: hwanRadiantCrystal, MaxHeld: 1,
				Outcomes: []ObjectiveRollOutcome{{hwanSunRelic, objectiveRollChance(hwan.SunRelicFound)}}}}
		}
	}
	return nil
}

/*
================
objectiveRollChance
================
*/
func objectiveRollChance(wins func(uint32) bool) float64 {
	var count int
	for draw := uint32(0); draw <= captureMaximumRoll; draw++ {
		if wins(draw) {
			count++
		}
	}
	return float64(count) / (captureMaximumRoll + 1)
}

/*
================
niyaObjectiveRoll
================
*/
func niyaObjectiveRoll(hwan HwanKnobs) ObjectiveRoll {
	var counts [3]int
	for draw := uint32(0); draw <= captureMaximumRoll; draw++ {
		counts[hwan.NiyaCapture(draw)]++
	}
	const samples = captureMaximumRoll + 1
	return ObjectiveRoll{Kind: "capture", Tool: hwanSpiritTrap, Target: hwanNiyaGeneral,
		Outcomes: []ObjectiveRollOutcome{
			{hwanNormalSpirit, float64(counts[NiyaNormalSpirit]) / samples},
			{hwanFlutterSpirit, float64(counts[NiyaFlutterSpirit]) / samples},
			{"", float64(counts[NiyaNothing]) / samples},
		}}
}
