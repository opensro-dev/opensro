/*
===========================================================================

awakenrules.go - which gear an Awaken Stone upgrades, and the chances

Port-only, later-native (v1.696, #4574), on with SRO_AWAKEN_STONES. The later
client ships the rules as data, and the variant build stages its rows:

	refupgradeequipitem          each piece of gear, what it becomes and the
	                             lowest plus it needs
	refitemupgradenreinforceratio  the chance by the result's grade and the
	                             kind of stone

A stone's own row names the degree and the gear types it is for.

===========================================================================
*/
package alchemy

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// EnvAwakenStones names the setting, "on" or "off"; the variant build reads it
// too and stages the stones and both tables.
const EnvAwakenStones = "SRO_AWAKEN_STONES"

const (
	awakenGearTable   = "refupgradeequipitem.txt"
	awakenChanceTable = "refitemupgradenreinforceratio.txt"

	// refupgradeequipitem: service, gear, an unused 7, result, lowest plus.
	awakenGearColumns   = 5
	awakenGearSource    = 1
	awakenGearResult    = 3
	awakenGearPlus      = 4
	awakenGearMostPlus  = 255
	awakenServiceColumn = 0
	// The original upgrades no gear below this degree.
	awakenLowestDegree = 11

	// refitemupgradenreinforceratio has no service column: grade, its name,
	// stone kind, its name, percent.
	awakenChanceColumns = 5
	awakenChanceGrade   = 0
	awakenChanceKind    = 2
	awakenChancePercent = 4
	// The table's later groups are other upgrades' chances.
	awakenGrades = classesPerDegree

	classesPerDegree = 3
)

// awakenStoneKinds is the chance table's kind of each stone type, by its
// fourth type number inside the alchemy group 3/3/11: the ordinary stone, the
// special stone, and the ordinary ones of the 15th and 16th degree.
var awakenStoneKinds = map[uint16]int{
	wire.PackTypeFlags(3, 3, 11, 14): 1,
	wire.PackTypeFlags(3, 3, 11, 15): 2,
	wire.PackTypeFlags(3, 3, 11, 19): 12,
	wire.PackTypeFlags(3, 3, 11, 20): 13,
}

/*
================
AwakenGear

What a piece of gear becomes, by codename, and the lowest plus it needs.
================
*/
type AwakenGear struct {
	Result  string
	MinPlus uint8
}

/*
================
awakenOdds

The chance table's key: the result's grade (1 to 3) and the kind of stone.
================
*/
type awakenOdds struct{ grade, kind int }

/*
================
AwakenRules

Gear is keyed by item id.
================
*/
type AwakenRules struct {
	Gear    map[uint32]AwakenGear
	chances map[awakenOdds]int
}

/*
================
AwakenStonesFromEnv
================
*/
func AwakenStonesFromEnv() (bool, error) {
	value := os.Getenv(EnvAwakenStones)
	on, err := ParseAlchemyBox(value)
	if err != nil {
		return false, fmt.Errorf("%s: %q is not on or off", EnvAwakenStones, value)
	}
	return on, nil
}

/*
================
Catalog.LoadAwakenRules

Refuses tables without gear to upgrade, and any row that names an item or a
chance this build lacks: the setting is on, so the stones would do nothing.
================
*/
func (c *Catalog) LoadAwakenRules(dir string) (*AwakenRules, error) {
	rules := &AwakenRules{}
	var err error
	if rules.chances, err = loadAwakenChances(filepath.Join(dir, awakenChanceTable)); err != nil {
		return nil, err
	}
	if rules.Gear, err = c.loadAwakenGear(filepath.Join(dir, awakenGearTable)); err != nil {
		return nil, err
	}
	if len(rules.Gear) == 0 {
		return nil, fmt.Errorf("alchemy: %s is on but %s names no gear", EnvAwakenStones, awakenGearTable)
	}
	return rules, c.checkAwakenOdds(rules)
}

/*
================
Catalog.checkAwakenOdds

Every stone of this build that fits a piece of gear needs a chance for what
the piece becomes, or the attempt would start and could not end. Degrees and
gear types repeat, so each stone is held against the kinds of gear there are.
================
*/
func (c *Catalog) checkAwakenOdds(rules *AwakenRules) error {
	type gearKind struct {
		flags         uint16
		degree, grade int
	}
	kinds := map[gearKind]Reference{}
	for _, ref := range c.Items {
		if gear, upgrades := rules.Gear[ref.ID]; upgrades {
			kinds[gearKind{ref.Flags, ref.Degree(), c.Items[gear.Result].grade()}] = ref
		}
	}
	for _, stone := range c.Items {
		kind := awakenStoneKinds[stone.Flags&^cashFlag]
		if kind == 0 {
			continue
		}
		for key, gear := range kinds {
			_, known := rules.chances[awakenOdds{key.grade, kind}]
			if !known && awakenStoneFits(stone, gear) {
				return fmt.Errorf("alchemy: %s: no chance for %s on %s", awakenChanceTable, stone.Name, gear.Name)
			}
		}
	}
	return nil
}

/*
================
loadAwakenChances
================
*/
func loadAwakenChances(path string) (map[awakenOdds]int, error) {
	chances := map[awakenOdds]int{}
	for _, row := range enterworld.ReadTextdataFile(path) {
		cells, err := awakenCells(row, awakenChanceColumns, awakenChanceGrade, awakenChanceKind, awakenChancePercent)
		if err != nil {
			return nil, fmt.Errorf("alchemy: %s: %w", awakenChanceTable, err)
		}
		grade, kind, percent := cells[0], cells[1], cells[2]
		if grade > awakenGrades {
			continue
		}
		if percent > ReinforceMaxChance {
			return nil, fmt.Errorf("alchemy: %s: %d percent", awakenChanceTable, percent)
		}
		odds := awakenOdds{grade, kind}
		if _, repeated := chances[odds]; repeated {
			return nil, fmt.Errorf("alchemy: %s: grade %d, stone kind %d twice", awakenChanceTable, grade, kind)
		}
		chances[odds] = percent
	}
	return chances, nil
}

/*
================
Catalog.loadAwakenGear
================
*/
func (c *Catalog) loadAwakenGear(path string) (map[uint32]AwakenGear, error) {
	byID := make(map[int]Reference, len(c.Items))
	for _, ref := range c.Items {
		byID[int(ref.ID)] = ref
	}
	gear := map[uint32]AwakenGear{}
	for _, row := range enterworld.ReadTextdataFile(path) {
		if len(row) > awakenServiceColumn && row[awakenServiceColumn] != "1" {
			continue
		}
		cells, err := awakenCells(row, awakenGearColumns, awakenGearSource, awakenGearResult, awakenGearPlus)
		if err != nil {
			return nil, fmt.Errorf("alchemy: %s: %w", awakenGearTable, err)
		}
		from, to, plus := byID[cells[0]], byID[cells[1]], cells[2]
		if err := awakenPair(from, to); err != nil {
			return nil, fmt.Errorf("alchemy: %s: item %d to %d: %w", awakenGearTable, cells[0], cells[1], err)
		}
		if _, repeated := gear[from.ID]; repeated {
			return nil, fmt.Errorf("alchemy: %s: %s twice", awakenGearTable, from.Name)
		}
		if plus > awakenGearMostPlus {
			return nil, fmt.Errorf("alchemy: %s: %s asks for +%d", awakenGearTable, from.Name, plus)
		}
		gear[from.ID] = AwakenGear{Result: to.Name, MinPlus: uint8(plus)}
	}
	return gear, nil
}

/*
================
awakenPair

An upgrade starts at the 11th degree, goes one up and keeps the kind of gear.
================
*/
func awakenPair(from, to Reference) error {
	switch {
	case from.ID == 0 || to.ID == 0:
		return fmt.Errorf("no such item")
	case EquipmentCategory(from.Flags) == "" || from.Flags != to.Flags:
		return fmt.Errorf("%s and %s are different gear", from.Name, to.Name)
	case from.Degree() < awakenLowestDegree:
		return fmt.Errorf("%s is below the %dth degree", from.Name, awakenLowestDegree)
	case to.Degree() != from.Degree()+1:
		return fmt.Errorf("%s is not one degree above %s", to.Name, from.Name)
	}
	return nil
}

/*
================
awakenCells

The numbers in the named columns of a row, none below zero.
================
*/
func awakenCells(row []string, length int, columns ...int) ([]int, error) {
	if len(row) < length {
		return nil, fmt.Errorf("a row has %d cells", len(row))
	}
	out := make([]int, 0, len(columns))
	for _, column := range columns {
		value, err := strconv.Atoi(row[column])
		if err != nil || value < 0 {
			return nil, fmt.Errorf("cell %q", row[column])
		}
		out = append(out, value)
	}
	return out, nil
}

/*
================
Reference.grade

A piece of gear's place inside its degree, 1 to 3. The chance table calls
them magic, rare and legend.
================
*/
func (r Reference) grade() int { return (r.Class-1)%classesPerDegree + 1 }
