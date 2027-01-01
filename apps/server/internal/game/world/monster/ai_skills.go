/*
===========================================================================

ai_skills.go - the v1.188 AI skill table, published for the catalog

Tab_RefAISkill gives a tactics its extra skills and when to use them:
condition kind 0 at a share of health (129 rows), kind 1 on a timer
(69 rows). The publication (scripts/build/import_ai_skill_bindings.py)
carries every row, its skill codename resolved to the v1.150 skill ID,
which never changes, or 0 where the v1.150 table has no such skill. A 0
binding can never fire (the selector only matches skills the monster
itself carries). The Forgotten World bosses' skills in use say "name":
their numbers belong to the game data, which may give others with each
build, so they are bound when the monsters load (ai_named_skills.go).
The Undine's summons are left out on purpose (#7006).

This loader is the catalog's only reader: strict, fail-closed, and
pinned to the source table's SHA256, so a re-export changes the
artifact only with a code change beside it. Which bindings a nest
carries is the catalog adapter's join (by tactics ID); when a kind
fires is the selection lane's, kind by kind.
===========================================================================
*/

package monster

import (
	_ "embed"
	"fmt"
	"strings"
)

// The source table's SHA256 (the v1.188 Tab_RefAISkill export the
// publication read), pinned so the artifact and this loader move together.
const aiSkillSourceSHA256 = "1c89af1a4333344a43bc6682a056567c8421b1122a9e012a54a08790899024e7"

// The published table's shape: every row, by condition kind.
const (
	aiSkillRows       = 198
	aiSkillHealthRows = 129
	aiSkillTimerRows  = 69
)

// MaxConditionalTimers is the most kind-1 (timer) bindings one
// tactics carries in the table; a tactics past it is a table this
// build cannot carry (nestConditionalTimers refuses).
const MaxConditionalTimers = 4

//go:embed data/v1188_ai_skills.tsv
var aiSkillsTSV string

var aiSkillBindings = loadAISkillBindings(aiSkillsTSV)

/*
================
aiSkillBindingsFor

The bindings one tactics carries, in the table's authored order;
none for a tactics the table does not name.
================
*/
func aiSkillBindingsFor(tacticsID uint32) []ConditionalSkill {
	return aiSkillBindings[tacticsID]
}

/*
================
nestConditionalSkills

The bindings a nest with these tactics carries: the table's kind-0
(health-band) rows in authored order, in the nest's eight slots.
Kind-1 (timer) rows publish beside them (nestConditionalTimers,
below), never in these slots: their index owns a self-effect slot
(simulation/monsterstate_self_effect.go). A binding whose skill
never resolved against the v1.150 table (SkillID 0) rides along
and can never fire, exactly as the loader promises. More
health-band rows than slots is a table this build cannot carry:
panic, like every other shape refusal here.
================
*/
func nestConditionalSkills(tacticsID uint32) [8]ConditionalSkill {
	var skills [8]ConditionalSkill
	slot := 0
	for _, binding := range aiSkillBindingsFor(tacticsID) {
		if binding.ConditionType != 0 {
			continue
		}
		if slot >= len(skills) {
			panic(fmt.Sprintf("ai skill table: tactics %d has more than %d health-band rows", tacticsID, len(skills)))
		}
		skills[slot] = binding
		slot++
	}
	return skills
}

/*
================
nestConditionalTimers

The bindings a nest with these tactics carries on the timer lane:
the table's kind-1 rows in authored order, beside the health slots
(a timer row in a health slot would squat the self-effect slot that
index owns). Unresolved rows (SkillID 0) ride along and can never
fire, exactly as the health bindings promise. More timer rows than
MaxConditionalTimers is a table this build cannot carry: panic,
like the health slots above.
================
*/
func nestConditionalTimers(tacticsID uint32) [MaxConditionalTimers]ConditionalSkill {
	var skills [MaxConditionalTimers]ConditionalSkill
	slot := 0
	for _, binding := range aiSkillBindingsFor(tacticsID) {
		if binding.ConditionType != 1 {
			continue
		}
		if slot >= len(skills) {
			panic(fmt.Sprintf("ai skill table: tactics %d has more than %d timer rows", tacticsID, len(skills)))
		}
		skills[slot] = binding
		slot++
	}
	return skills
}

// The timer sets by tactics, built once beside the bindings:
// every nest of a tactics points at the one set, so row copies
// and champion promotions share it and never allocate another.
var aiSkillTimerSets = loadAISkillTimerSets()

/*
================
loadAISkillTimerSets

One timer set per tactics that has timer rows, from the loaded
bindings; a tactics without any is absent (its nests carry nil).
================
*/
func loadAISkillTimerSets() map[uint32]*[MaxConditionalTimers]ConditionalSkill {
	sets := make(map[uint32]*[MaxConditionalTimers]ConditionalSkill, len(aiSkillBindings))
	for tacticsID := range aiSkillBindings {
		skills := nestConditionalTimers(tacticsID)
		if skills == ([MaxConditionalTimers]ConditionalSkill{}) {
			continue
		}
		sets[tacticsID] = &skills
	}
	return sets
}

/*
================
nestConditionalTimerSet

A tactics' timer bindings: its one shared set, or nil where the
tactics has none.
================
*/
func nestConditionalTimerSet(tacticsID uint32) *[MaxConditionalTimers]ConditionalSkill {
	return aiSkillTimerSets[tacticsID]
}

/*
================
NestRow.TimerBindings

The timer bindings this nest's tactics carries, for the selection
lane: the same join the catalog made for the health bindings,
read off the nest's controls. Only a retail population nest
joins them - a promoted row follows its champion controls, a
tactics-less row has none, and a summon's nest keeps its own
resolution's health-only carriage (ResolveSummonTactics). The
row itself carries nothing: it rides every instance copy, so
the bindings stay in their shared set (the side-map shape
Template.PillarControls documents).
================
*/
func (nest NestRow) TimerBindings() *[MaxConditionalTimers]ConditionalSkill {
	if !nest.RetailEvidence {
		return nil
	}
	if nest.HasControls {
		return nestConditionalTimerSet(nest.Controls.ID)
	}
	// A control-less champion promotion keeps the health bindings
	// (PromoteToChampionTactics); their rows name the joined tactics.
	for _, binding := range nest.ConditionalSkills {
		if binding.TacticsID != 0 {
			return nestConditionalTimerSet(binding.TacticsID)
		}
	}
	return nil
}

/*
================
TacticsSkillClass

The skill-handler class a tactics fights with. The reference
server's tactics init keys the choice on the tactics ID alone:
every tactics gets the basic handler unless its ID names one of
the three unique classes below. The classes share the conditional
vector and the plain lists; they differ in how a summon skill
registers (a health band slot, an ordered list, or a target-class
vector) and in which selection runs first (simulation's attack
selection).
================
*/
type TacticsSkillClass uint8

const (
	// TacticsSkillClassBasic is the factory default: first eligible
	// conditional entry, then the weighted plain pick.
	TacticsSkillClassBasic TacticsSkillClass = iota
	// TacticsSkillClassBandSummon (the A class): summon skills hold
	// one health-band slot each, first registration wins.
	TacticsSkillClassBandSummon
	// TacticsSkillClassOrderedSummon (the B class): summon skills
	// keep registration order in a seven-slot list.
	TacticsSkillClassOrderedSummon
	// TacticsSkillClassTargetClass (the C class): conditional and
	// plain skills split by the monster's own transform class into
	// main/X/Y sets. No v1.150 nest carries these tactics; the lane
	// lands with their population.
	TacticsSkillClassTargetClass
)

/*
================
TacticsSkillClassFor

The factory's dispatch table: the tactics IDs each unique class is
constructed for, basic for everything else. The A set's tomb
guardians (32900..33500) and both C tactics have no shipped
v1.150 nest; they are named so the class is the tactics' own fact,
not the population's.
================
*/
func TacticsSkillClassFor(tacticsID uint32) TacticsSkillClass {
	switch tacticsID {
	case 38670, 38690: // Seth and Haroeris
		return TacticsSkillClassTargetClass
	case 33, 63, 229, 26600, // Tiger Girl, Uruchi, Cerberus, Captain Ivy
		32900, 33000, 33100, 33200, 33268, 33500: // tomb guardians and snakes
		return TacticsSkillClassBandSummon
	case 113, 154, 185: // Isyutaru, Bonelord, Tahomet
		return TacticsSkillClassOrderedSummon
	}
	return TacticsSkillClassBasic
}

/*
================
NestRow.SkillClass

The skill-handler class this nest's tactics fights with, read off
the nest exactly as TimerBindings reads the timer set: only a
retail population nest joins a class - a promoted row follows its
champion controls, and a control-less promotion keeps the class its
health bindings name. A tactics-less or port-only row fights with
the basic handler, the factory default.
================
*/
func (nest NestRow) SkillClass() TacticsSkillClass {
	if !nest.RetailEvidence {
		return TacticsSkillClassBasic
	}
	if nest.HasControls {
		return TacticsSkillClassFor(nest.Controls.ID)
	}
	for _, binding := range nest.ConditionalSkills {
		if binding.TacticsID != 0 {
			return TacticsSkillClassFor(binding.TacticsID)
		}
	}
	return TacticsSkillClassBasic
}

/*
================
loadAISkillBindings

Parses the published table by tactics ID. Anything but the exact
generated shape panics: the header and its source pin, seven columns,
a known condition kind with data that kind can mean (a health share
of 1..100, a positive timer), the authored option 0, ascending source
offsets, no row twice, and the pinned row counts.
================
*/
func loadAISkillBindings(text string) map[uint32][]ConditionalSkill {
	bindings := map[uint32][]ConditionalSkill{}
	seen := map[ConditionalSkill]bool{}
	kinds := [2]int{}
	lastOffset := uint64(0)
	for lineNumber, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "#") {
			checkAISkillHeader(line)
			continue
		}
		binding := parseAISkillRow(line, lineNumber)
		if binding.SourceOffset <= lastOffset {
			panic(fmt.Sprintf("ai skill line %d: source offsets must ascend", lineNumber+1))
		}
		lastOffset = binding.SourceOffset
		key := ConditionalSkill{TacticsID: binding.TacticsID, Codename: binding.Codename,
			ConditionType: binding.ConditionType, Data: binding.Data}
		if seen[key] {
			panic(fmt.Sprintf("ai skill line %d: duplicate row for tactics %d", lineNumber+1, binding.TacticsID))
		}
		seen[key] = true
		kinds[binding.ConditionType]++
		bindings[binding.TacticsID] = append(bindings[binding.TacticsID], binding)
	}
	if kinds[0] != aiSkillHealthRows || kinds[1] != aiSkillTimerRows || kinds[0]+kinds[1] != aiSkillRows {
		panic(fmt.Sprintf("ai skill table: got %d/%d rows, want %d (%d health, %d timer)",
			kinds[0], kinds[1], aiSkillRows, aiSkillHealthRows, aiSkillTimerRows))
	}
	return bindings
}

/*
================
checkAISkillHeader

The generated header: only its own lines, and the source pin must be
the one this loader was built against.
================
*/
func checkAISkillHeader(line string) {
	if line == "# Generated by scripts/build/import_ai_skill_bindings.py; DO NOT EDIT." ||
		line == "# tactics\tskill\tcodename\ttype\tdata\toption\tsource-offset" ||
		strings.HasPrefix(line, "# Rows: ") {
		return
	}
	if line == "# SourceSHA256: "+aiSkillSourceSHA256 {
		return
	}
	panic("ai skill table: unexpected header line: " + line)
}

/*
================
parseAISkillRow

One published row. A skill ID of 0 is the unresolved join, never an error,
and so is a skill bound by name; every other field must be the authored
shape.
================
*/
func parseAISkillRow(line string, lineNumber int) ConditionalSkill {
	columns := strings.Split(line, "\t")
	if len(columns) != 7 {
		panic(fmt.Sprintf("ai skill line %d: got %d columns, want 7", lineNumber+1, len(columns)))
	}
	binding := ConditionalSkill{
		TacticsID:     uint32(mustEvidenceUint(columns[0], 32, lineNumber)),
		SkillID:       aiSkillNumber(columns[1], lineNumber),
		Codename:      columns[2],
		ConditionType: uint8(mustEvidenceUint(columns[3], 8, lineNumber)),
		Data:          uint32(mustEvidenceUint(columns[4], 32, lineNumber)),
		Option:        uint32(mustEvidenceUint(columns[5], 32, lineNumber)),
		SourceOffset:  mustEvidenceUint(columns[6], 64, lineNumber),
	}
	if binding.TacticsID == 0 || binding.Codename == "" || binding.SourceOffset == 0 {
		panic(fmt.Sprintf("ai skill line %d: incomplete row", lineNumber+1))
	}
	if binding.ConditionType > 1 || binding.Option != 0 {
		panic(fmt.Sprintf("ai skill line %d: unsupported condition or option", lineNumber+1))
	}
	if binding.ConditionType == 0 && (binding.Data < 1 || binding.Data > 100) {
		panic(fmt.Sprintf("ai skill line %d: health share out of range", lineNumber+1))
	}
	if binding.ConditionType == 1 && binding.Data < 1 {
		panic(fmt.Sprintf("ai skill line %d: timer out of range", lineNumber+1))
	}
	return binding
}

/*
================
aiSkillNumber
================
*/
func aiSkillNumber(column string, lineNumber int) uint32 {
	if column == aiSkillByName {
		return 0
	}
	return uint32(mustEvidenceUint(column, 32, lineNumber))
}
