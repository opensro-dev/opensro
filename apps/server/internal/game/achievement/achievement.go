/*
===========================================================================

achievement.go - the later client's achievement tables (#3502 slice C):
what each achievement asks for and which title completing it grants

Later-native, not port-only: the achievement system is the later
client's own (build 1696), so it ships as the default with no switch
(the owner's later-native rule). achievements.txt
(scripts/content/achievement_import.py, cut from that client's
Media.pk2) carries the client's four reference tables as typed rows:
achievements (id, codename), conditions (achievement, condition id,
kind, required value, detail object id) and the reward titles that
completing an achievement grants - the system's only rewards; no
other reward table exists in that client's data.

A character completes an achievement when every one of its conditions
reaches its required value. This slice tracks one condition kind,
monster kills (kind 10, whose detail is the slain monster's object
id): the other kinds import with their rows intact and simply never
advance, so teaching the tracker a kind later needs no re-import.
Only the killer advances - a kill's credit is the same settlement
credit the quest shares follow (action/achievements.go).

InitAchievements is the one load, at wiring time beside the title
table; a missing file leaves every achievement unknown and nothing
advances, as a native lookup miss does.

===========================================================================
*/
package achievement

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// achievementsFile is the generated table's name in the server textdata root.
const achievementsFile = "achievements.txt"

// ConditionKindMonsterKill is the condition kind this slice tracks:
// the detail names the slain monster's object id and each credited
// kill advances the count by one (later-client RefAchievement
// condition kind 10; the rule is inferred from its monster detail
// table joining exactly these rows).
const ConditionKindMonsterKill = 10

// Achievement is one row of the later client's RefAchievement.
type Achievement struct {
	ID       uint32
	Codename string
}

// Condition is one row of the later client's RefAchievementCondition
// with its kind's detail object id resolved (the monster's object id
// for the kill kind; zero while the kind reads no detail here).
type Condition struct {
	ID              uint32
	AchieveID       uint32
	Kind            uint32
	Required        uint32
	MonsterRefObjID uint32
}

// tables is the loaded achievement set, replaced whole by
// InitAchievements before gameplay starts and read-only after (the
// title table's shape).
type tables struct {
	achievements map[uint32]Achievement
	byMonster    map[uint32][]Condition
	conditionsOf map[uint32][]Condition
	rewardsOf    map[uint32][]uint32
}

// loaded is the table set InitAchievements last installed.
var loaded tables

/*
================
InitAchievements

Loads achievements.txt from the server textdata root. A missing file
is not an error: the generated table is cut on the maintainer's
machine, and without it no achievement is known and nothing advances.
A present file must parse whole.
================
*/
func InitAchievements(textdataDir string) error {
	data, err := os.ReadFile(filepath.Join(textdataDir, achievementsFile))
	if os.IsNotExist(err) {
		log.Printf("achievements: no %s; no achievement advances", achievementsFile)
		loaded = tables{}
		return nil
	}
	if err != nil {
		return fmt.Errorf("achievements: %w", err)
	}
	parsed, err := ParseAchievements(data)
	if err != nil {
		return fmt.Errorf("achievements: %w", err)
	}
	loaded = parsed
	return nil
}

/*
================
ParseAchievements

Parses the generated achievements.txt: typed rows, one per line,
'A' <TAB> id <TAB> codename for an achievement, 'C' <TAB> achieveId
<TAB> conditionId <TAB> kind <TAB> required <TAB> detailRefObjId for
a condition and 'R' <TAB> achieveId <TAB> titleId for a reward title,
'#' comments and blank lines aside. Strict, because a half-read table
would grant titles for half-met requirements: a malformed row, a
duplicate achievement or condition id, a reference to an unknown
achievement, a condition requiring nothing, or a kill condition with
no monster refuses the whole file.
================
*/
func ParseAchievements(data []byte) (tables, error) {
	parsed := tables{
		achievements: map[uint32]Achievement{},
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
		fields := strings.Split(line, "\t")
		if err := parseRow(&parsed, seenConditions, fields); err != nil {
			return tables{}, fmt.Errorf("line %d: %w", lineNo+1, err)
		}
	}
	if err := validateReferences(&parsed); err != nil {
		return tables{}, err
	}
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

Reads 'A' <TAB> id <TAB> codename.
================
*/
func parseAchievementRow(parsed *tables, fields []string) error {
	if len(fields) != 3 {
		return fmt.Errorf("%d fields, want 3", len(fields))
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
	parsed.achievements[id] = Achievement{ID: id, Codename: fields[2]}
	return nil
}

/*
================
parseConditionRow

Reads 'C' <TAB> achieveId <TAB> conditionId <TAB> kind <TAB> required
<TAB> detailRefObjId, and indexes the row under its monster when it
is a kill condition.
================
*/
func parseConditionRow(parsed *tables, seenConditions map[uint32]bool, fields []string) error {
	if len(fields) != 6 {
		return fmt.Errorf("%d fields, want 6", len(fields))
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
	required, err := strconv.ParseUint(fields[4], 10, 32)
	if err != nil || required == 0 {
		return fmt.Errorf("bad required value %q", fields[4])
	}
	detail, err := strconv.ParseUint(fields[5], 10, 32)
	if err != nil {
		return fmt.Errorf("bad detail object id %q", fields[5])
	}
	if seenConditions[conditionID] {
		return fmt.Errorf("duplicate condition id %d", conditionID)
	}
	if kind == ConditionKindMonsterKill && detail == 0 {
		return fmt.Errorf("kill condition %d names no monster", conditionID)
	}
	seenConditions[conditionID] = true
	condition := Condition{
		ID:              conditionID,
		AchieveID:       achieveID,
		Kind:            uint32(kind),
		Required:        uint32(required),
		MonsterRefObjID: uint32(detail),
	}
	parsed.conditionsOf[achieveID] = append(parsed.conditionsOf[achieveID], condition)
	if kind == ConditionKindMonsterKill {
		parsed.byMonster[condition.MonsterRefObjID] = append(parsed.byMonster[condition.MonsterRefObjID], condition)
	}
	return nil
}

/*
================
parseRewardRow

Reads 'R' <TAB> achieveId <TAB> titleId.
================
*/
func parseRewardRow(parsed *tables, fields []string) error {
	if len(fields) != 3 {
		return fmt.Errorf("%d fields, want 3", len(fields))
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

A nonzero uint32 id field, shared by the row parsers.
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

/*
================
Known

Whether the table carries an achievement id at all.
================
*/
func Known(achieveID uint32) bool {
	_, ok := loaded.achievements[achieveID]
	return ok
}

/*
================
ConditionsForMonster

The tracked kill conditions one monster's death advances, in table
order; nil while the table carries none for it.
================
*/
func ConditionsForMonster(refObjID uint32) []Condition {
	return loaded.byMonster[refObjID]
}

/*
================
ConditionsOf

Every condition of an achievement, in table order; all of them must
reach their required value to complete it.
================
*/
func ConditionsOf(achieveID uint32) []Condition {
	return loaded.conditionsOf[achieveID]
}

/*
================
RewardsOf

The title ids completing an achievement grants, in table order;
nil while it grants none.
================
*/
func RewardsOf(achieveID uint32) []uint32 {
	return loaded.rewardsOf[achieveID]
}
