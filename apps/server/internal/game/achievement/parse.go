/*
===========================================================================

parse.go - reading achievements.txt into the tables

The generated table (scripts/content/achievement_import.py, format
opensro-achievements-v2) is one typed row per line, tab separated:

	A id codename unlockLevel category startUnix endUnix name
	C achieveId conditionId kind required detail label
	R achieveId titleId

A v1 file's three-field A rows still load, with unlock level 1, the
general category, an always-open window and the codename as the
name, and its six-field C rows carry no label, so a server ahead of
its data keeps the kill slice it had.

===========================================================================
*/
package achievement

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Row widths, the kind tag counted.
const (
	achievementFieldsV1 = 3
	achievementFieldsV2 = 8
	conditionFieldsV1   = 6
	conditionFieldsV2   = 7
	rewardFields        = 3
)

// The A row's v2 columns.
const (
	colUnlock   = 3
	colCategory = 4
	colStart    = 5
	colEnd      = 6
	colName     = 7
)

// maxCategory is the highest title category (0 general .. 4 event).
const maxCategory = 4

/*
================
ParseAchievements

Parses the generated table. Every reference must resolve and every
kind that reads a detail must carry one; a bad file refuses whole.
================
*/
func ParseAchievements(data []byte) (tables, error) {
	parsed := tables{
		achievements: map[uint32]Achievement{},
		byKind:       map[uint32][]Condition{},
		byMonster:    map[uint32][]Condition{},
		conditionsOf: map[uint32][]Condition{},
		rewardsOf:    map[uint32][]uint32{},
	}
	seenConditions := map[uint32]bool{}
	for lineNo, line := range strings.Split(string(data), "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if err := parseRow(&parsed, seenConditions, strings.Split(line, "\t")); err != nil {
			return tables{}, fmt.Errorf("line %d: %w", lineNo+1, err)
		}
	}
	if err := validateReferences(&parsed); err != nil {
		return tables{}, err
	}
	parsed.index()
	return parsed, nil
}

/*
================
parseRow

Reads one typed row into the tables under construction.
================
*/
func parseRow(parsed *tables, seenConditions map[uint32]bool, fields []string) error {
	switch fields[0] {
	case "A":
		return parseAchievementRow(parsed, fields)
	case "C":
		return parseConditionRow(parsed, seenConditions, fields)
	case "R":
		return parseRewardRow(parsed, fields)
	}
	return fmt.Errorf("unknown row kind %q", fields[0])
}

/*
================
parseAchievementRow

Reads an A row, v1 or v2.
================
*/
func parseAchievementRow(parsed *tables, fields []string) error {
	if len(fields) != achievementFieldsV1 && len(fields) != achievementFieldsV2 {
		return fmt.Errorf("%d fields, want %d or %d", len(fields), achievementFieldsV1, achievementFieldsV2)
	}
	id, err := parseID(fields[1], "achievement id")
	if err != nil {
		return err
	}
	if fields[2] == "" {
		return fmt.Errorf("empty codename")
	}
	if _, dup := parsed.achievements[id]; dup {
		return fmt.Errorf("duplicate achievement id %d", id)
	}
	row := Achievement{ID: id, Codename: fields[2], Name: fields[2], UnlockLevel: 1, EndUnix: math.MaxInt64}
	if len(fields) == achievementFieldsV2 {
		if err := parseAchievementDetail(&row, fields); err != nil {
			return err
		}
	}
	parsed.achievements[id] = row
	return nil
}

/*
================
parseAchievementDetail

The v2 columns: unlock level, category, window and name.
================
*/
func parseAchievementDetail(row *Achievement, fields []string) error {
	unlock, err := parseID(fields[colUnlock], "unlock level")
	if err != nil {
		return err
	}
	category, err := strconv.ParseUint(fields[colCategory], 10, 8)
	if err != nil || category > maxCategory {
		return fmt.Errorf("bad category %q", fields[colCategory])
	}
	start, err := strconv.ParseInt(fields[colStart], 10, 64)
	if err != nil {
		return fmt.Errorf("bad start %q", fields[colStart])
	}
	end, err := strconv.ParseInt(fields[colEnd], 10, 64)
	if err != nil || end < start {
		return fmt.Errorf("bad end %q", fields[colEnd])
	}
	row.UnlockLevel = unlock
	row.Category = uint8(category)
	row.StartUnix = start
	row.EndUnix = end
	if fields[colName] != "" {
		row.Name = fields[colName]
	}
	return nil
}

/*
================
parseConditionRow

Reads 'C' <TAB> achieveId <TAB> conditionId <TAB> kind <TAB> required
<TAB> detail, and in v2 <TAB> label.
================
*/
func parseConditionRow(parsed *tables, seenConditions map[uint32]bool, fields []string) error {
	if len(fields) != conditionFieldsV1 && len(fields) != conditionFieldsV2 {
		return fmt.Errorf("%d fields, want %d or %d", len(fields), conditionFieldsV1, conditionFieldsV2)
	}
	achieveID, err := parseID(fields[1], "achievement id")
	if err != nil {
		return err
	}
	conditionID, err := parseID(fields[2], "condition id")
	if err != nil {
		return err
	}
	kind, err := strconv.ParseUint(fields[3], 10, 32)
	if err != nil {
		return fmt.Errorf("bad kind %q", fields[3])
	}
	required, err := parseID(fields[4], "required value")
	if err != nil {
		return err
	}
	detail, err := strconv.ParseUint(fields[5], 10, 32)
	if err != nil {
		return fmt.Errorf("bad detail %q", fields[5])
	}
	if seenConditions[conditionID] {
		return fmt.Errorf("duplicate condition id %d", conditionID)
	}
	if needsDetail(uint32(kind)) && detail == 0 {
		return fmt.Errorf("condition %d (kind %d) names no detail", conditionID, kind)
	}
	seenConditions[conditionID] = true
	condition := Condition{ID: conditionID, AchieveID: achieveID, Kind: uint32(kind), Required: required, Detail: uint32(detail)}
	if len(fields) == conditionFieldsV2 {
		condition.Label = fields[conditionFieldsV1]
	}
	parsed.conditionsOf[achieveID] = append(parsed.conditionsOf[achieveID], condition)
	return nil
}

/*
================
needsDetail

Whether a tracked kind reads its detail column.
================
*/
func needsDetail(kind uint32) bool {
	switch kind {
	case KindItemUseType, KindCharLevel, KindMonsterKill:
		return true
	}
	return false
}

/*
================
parseRewardRow

Reads 'R' <TAB> achieveId <TAB> titleId.
================
*/
func parseRewardRow(parsed *tables, fields []string) error {
	if len(fields) != rewardFields {
		return fmt.Errorf("%d fields, want %d", len(fields), rewardFields)
	}
	achieveID, err := parseID(fields[1], "achievement id")
	if err != nil {
		return err
	}
	titleID, err := parseID(fields[2], "title id")
	if err != nil {
		return err
	}
	parsed.rewardsOf[achieveID] = append(parsed.rewardsOf[achieveID], titleID)
	return nil
}

/*
================
parseID

A nonzero uint32 field, shared by the row parsers.
================
*/
func parseID(field, what string) (uint32, error) {
	id, err := strconv.ParseUint(field, 10, 32)
	if err != nil || id == 0 {
		return 0, fmt.Errorf("bad %s %q", what, field)
	}
	return uint32(id), nil
}

/*
================
validateReferences

Every condition and reward names an achievement the file carries:
a dangling reference would let a character advance toward a reward
the table cannot describe, so it refuses the whole file.
================
*/
func validateReferences(parsed *tables) error {
	for achieveID := range parsed.conditionsOf {
		if _, ok := parsed.achievements[achieveID]; !ok {
			return fmt.Errorf("conditions name unknown achievement %d", achieveID)
		}
	}
	for achieveID := range parsed.rewardsOf {
		if _, ok := parsed.achievements[achieveID]; !ok {
			return fmt.Errorf("rewards name unknown achievement %d", achieveID)
		}
	}
	return nil
}
