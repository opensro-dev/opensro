/*
===========================================================================

daily_quests.go - the Daily Quest Managers' daily quests, from one table

Port-only, custom (#6167). The v1.696 Daily Quest Managers (#6137) stand in
town. They also host optional one-time Road to 100 chapters (road.go). Every daily is one row of
dailyquests/daily-quests.json, the single source the asset build also reads
(scripts/content/daily_quest_tables.py stages the client rows and texts),
so changing a daily is editing a row, never code.

A row projects into an ordinary QuestSpec: a kill objective, a jobwar
one (taking part in a Job War run that day, jobwar_objective.go) or a pvp
one (PvP Queue matches fought to their verdict, pvp_objective.go), the
real-day reset (DailyReset, once a day), given and taken back by talking
to its manager (kind byte 1, the talk turn-in every authored kill quest
uses), paying EXP, skill points, gold, job EXP and Activity Honor
(honor_reward.go).

The specs are admitted only where the build staged their rows
(catalogSpecs), and offered only while SRO_DAILY_QUESTS is on and the row
enabled: a closed daily works like AcceptanceUnavailable, so a daily
already accepted keeps its contract and still turns in. The client never
reads enabled, honorRanked or honorCapped.

The text symbols follow one convention (dailyQuestSymbols), which the
importer writes under the same names.

===========================================================================
*/
package quest

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

// EnvDailyQuests is the shard switch that opens the daily quests; it
// requires SRO_DAILY_QUEST_MANAGERS (the gameworld refuses boot without).
const EnvDailyQuests = "SRO_DAILY_QUESTS"

// The table's values the projection fixes.
const (
	// dailyObjectiveKill is a kill count of the row's monsters.
	dailyObjectiveKill = "kill"
	// dailyObjectiveJobWar is taking part in a Job War run on the day
	// (port-only, custom): a hunter base or a thief sale credited.
	dailyObjectiveJobWar = "jobwar"
	// DailyObjectivePvp is a count of PvP Queue matches fought to their
	// verdict (port-only, custom): whatever the PvP Queue completes.
	DailyObjectivePvp = "pvp"
	// dailyKindByte is the talk turn-in (KindByte 1): the journal's
	// reward window shows the rewards; the manager takes the quest back.
	dailyKindByte = 1
	// dailyCompletionsPerDay is the real-day limit (DailyReset).
	dailyCompletionsPerDay = 1
	// dailyClosedReason marks a disabled row's daily as never offered.
	dailyClosedReason = "disabled in daily-quests.json"
	// dailyJobRequiredTalk is the jobRequired text's talk suffix, after
	// the template's _01/_05/_06.
	dailyJobRequiredTalk = "_07"
	// dailyMaxJobExpPercent: a job EXP reward is at most one grade's whole
	// requirement.
	dailyMaxJobExpPercent = 100
)

//go:embed dailyquests/daily-quests.json
var dailyQuestTable []byte

// dailyQuestRows is the parsed table; a bad row is a build defect.
var dailyQuestRows = mustParseDailyQuestTable(dailyQuestTable)

/*
================
DailyQuestRow

One daily, as the table writes it. HonorRanked and HonorCapped default to
true when absent. MinLevel and MaxLevel (0: none) bound the levels the
daily is offered to; across that band its manager is always marked.
================
*/
type DailyQuestRow struct {
	Codename  string              `json:"codename"`
	ID        uint32              `json:"id"`
	Road      bool                `json:"road"`
	Enabled   bool                `json:"enabled"`
	Npc       string              `json:"npc"`
	MinLevel  uint8               `json:"minLevel"`
	MaxLevel  uint8               `json:"maxLevel"`
	Objective DailyQuestObjective `json:"objective"`
	Rewards   DailyQuestRewards   `json:"rewards"`
	Text      DailyQuestText      `json:"text"`
}

// DailyQuestObjective is a row's objective: kill count of the monsters,
// or jobwar, which names neither.
type DailyQuestObjective struct {
	Kind     string   `json:"kind"`
	Monsters []string `json:"monsters"`
	Count    uint32   `json:"count"`
}

// DailyQuestRewards is a row's rewards and its honor's two opt-outs.
type DailyQuestRewards struct {
	SkillExp    int64 `json:"skillExp"`
	Exp         int64 `json:"exp"`
	SkillPoints int64 `json:"skillPoints"`
	Gold        int64 `json:"gold"`
	// JobExp is the ceiling of a job EXP reward, JobExpPercent its share
	// of the current grade's requirement (1-100); both or neither.
	JobExp        int64 `json:"jobExp"`
	JobExpPercent int64 `json:"jobExpPercent"`
	Honor         int64 `json:"honor"`
	HonorRanked   *bool `json:"honorRanked"`
	HonorCapped   *bool `json:"honorCapped"`
}

// DailyQuestText is a row's English texts; the importer stages them.
// JobRequired answers a job EXP turn-in by a character holding no hunter
// or thief job: a jobwar row needs it, a kill row has none.
type DailyQuestText struct {
	Title         string `json:"title"`
	Objective     string `json:"objective"`
	Offer         string `json:"offer"`
	Complete      string `json:"complete"`
	InventoryFull string `json:"inventoryFull"`
	CountLimit    string `json:"countLimit"`
	RewardTitle   string `json:"rewardTitle"`
	RewardBody    string `json:"rewardBody"`
	JobRequired   string `json:"jobRequired"`
}

/*
================
mustParseDailyQuestTable
================
*/
func mustParseDailyQuestTable(raw []byte) []DailyQuestRow {
	rows, err := parseDailyQuestTable(raw)
	if err != nil {
		panic(fmt.Sprintf("dailyquests/daily-quests.json: %v", err))
	}
	return rows
}

/*
================
parseDailyQuestTable

Decodes the table strictly (an unknown field is a typo, not data) and
refuses a row the projection could not honour.
================
*/
func parseDailyQuestTable(raw []byte) ([]DailyQuestRow, error) {
	var table struct {
		Quests []DailyQuestRow `json:"quests"`
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&table); err != nil {
		return nil, err
	}
	codes, ids := map[string]bool{}, map[uint32]bool{}
	for _, row := range table.Quests {
		if err := row.validate(); err != nil {
			return nil, err
		}
		if codes[row.Codename] || ids[row.ID] {
			return nil, fmt.Errorf("daily quest %s (id %d) is listed twice", row.Codename, row.ID)
		}
		codes[row.Codename], ids[row.ID] = true, true
	}
	return table.Quests, nil
}

/*
================
DailyQuestRow.validate
================
*/
func (row DailyQuestRow) validate() error {
	switch {
	case row.Codename == "" || row.ID == 0 || row.Npc == "":
		return fmt.Errorf("daily quest %q needs a codename, an id and an npc", row.Codename)
	case row.MinLevel == 0 || row.MaxLevel != 0 && row.MaxLevel < row.MinLevel:
		return fmt.Errorf("daily quest %s: level band %d-%d (minLevel 1 or more, maxLevel 0 or at least minLevel)", row.Codename, row.MinLevel, row.MaxLevel)
	case row.Rewards.Exp < 0 || row.Rewards.SkillPoints < 0 || row.Rewards.Gold < 0 || row.Rewards.JobExp < 0 || row.Rewards.Honor < 0:
		return fmt.Errorf("daily quest %s: negative reward", row.Codename)
	case (row.Rewards.JobExp > 0) != (row.Rewards.JobExpPercent > 0) || row.Rewards.JobExpPercent < 0 || row.Rewards.JobExpPercent > dailyMaxJobExpPercent:
		return fmt.Errorf("daily quest %s: jobExp (ceiling) and jobExpPercent (1-%d) go together", row.Codename, dailyMaxJobExpPercent)
	}
	if err := row.validateRoad(); err != nil {
		return err
	}
	if err := row.validateObjective(); err != nil {
		return err
	}
	for field, text := range row.Text.byField() {
		if strings.TrimSpace(text) == "" {
			return fmt.Errorf("daily quest %s: text %s is empty", row.Codename, field)
		}
	}
	return nil
}

/*
================
DailyQuestRow.validateObjective

A kill row names its monsters and count and has no jobRequired text; a
jobwar row names neither and needs the text, which answers its job EXP
turn-in outside a job.
================
*/
func (row DailyQuestRow) validateObjective() error {
	objective := row.Objective
	switch objective.Kind {
	case dailyObjectiveKill:
		if len(objective.Monsters) == 0 || objective.Count == 0 {
			return fmt.Errorf("daily quest %s: a kill objective needs monsters and a count", row.Codename)
		}
		if row.Text.JobRequired != "" {
			return fmt.Errorf("daily quest %s: jobRequired is a jobwar row's text", row.Codename)
		}
	case dailyObjectiveJobWar:
		if len(objective.Monsters) != 0 || objective.Count != 0 {
			return fmt.Errorf("daily quest %s: a jobwar objective names no monsters and no count", row.Codename)
		}
		if strings.TrimSpace(row.Text.JobRequired) == "" {
			return fmt.Errorf("daily quest %s: a jobwar row needs its jobRequired text", row.Codename)
		}
	case DailyObjectivePvp:
		if len(objective.Monsters) != 0 || objective.Count == 0 {
			return fmt.Errorf("daily quest %s: a pvp objective needs a count and names no monsters", row.Codename)
		}
		if row.Text.JobRequired != "" {
			return fmt.Errorf("daily quest %s: jobRequired is a jobwar row's text", row.Codename)
		}
	default:
		return fmt.Errorf("daily quest %s: objective kind %q (%q, %q or %q)", row.Codename, objective.Kind, dailyObjectiveKill, dailyObjectiveJobWar, DailyObjectivePvp)
	}
	return nil
}

/*
================
DailyQuestText.byField

The texts by their JSON field names, the keys dailyQuestSymbols uses;
jobRequired only when the row has it (a kill row has none).
================
*/
func (text DailyQuestText) byField() map[string]string {
	fields := map[string]string{
		"title": text.Title, "objective": text.Objective, "offer": text.Offer, "complete": text.Complete,
		"inventoryFull": text.InventoryFull, "countLimit": text.CountLimit,
		"rewardTitle": text.RewardTitle, "rewardBody": text.RewardBody,
	}
	if text.JobRequired != "" {
		fields["jobRequired"] = text.JobRequired
	}
	return fields
}

/*
================
dailyQuestSymbols

The text symbol of each text field, keyed like DailyQuestText.byField:
the native quest symbol families (SN_, SN_PAY_, SN_PAYCON_, SN_CON_,
SN_TALK_) under the quest's codename, jobRequired (SN_TALK_<code>_07)
only for a row that has the text. The importer writes these names.
================
*/
func dailyQuestSymbols(codename string, text DailyQuestText) map[string]string {
	talk := "SN_TALK_" + codename
	symbols := map[string]string{
		"title":         "SN_" + codename,
		"objective":     "SN_CON_" + codename + "_1",
		"offer":         talk + "_01",
		"inventoryFull": talk + "_05",
		"complete":      talk + "_06",
		"countLimit":    talk + "_CL",
		"rewardTitle":   "SN_PAY_" + codename,
		"rewardBody":    "SN_PAYCON_" + codename,
	}
	if text.JobRequired != "" {
		symbols["jobRequired"] = talk + dailyJobRequiredTalk
	}
	return symbols
}

/*
================
DailyQuestRow.spec
================
*/
func (row DailyQuestRow) spec() QuestSpec {
	symbols := dailyQuestSymbols(row.Codename, row.Text)
	spec := QuestSpec{
		Codename:             row.Codename,
		KindByte:             dailyKindByte,
		Objective:            ObjectiveKill,
		KillMonsterCodenames: append([]string(nil), row.Objective.Monsters...),
		KillCount:            row.Objective.Count,
		RewardExp:            row.Rewards.Exp,
		RewardSkillPoints:    row.Rewards.SkillPoints,
		RewardGold:           row.Rewards.Gold,
		RewardJobExp:         row.Rewards.JobExp,
		RewardJobExpPercent:  row.Rewards.JobExpPercent,
		JobRequiredSymbol:    symbols["jobRequired"],
		RewardHonor:          row.Rewards.Honor,
		RewardHonorUnranked:  row.Rewards.HonorRanked != nil && !*row.Rewards.HonorRanked,
		RewardHonorUncapped:  row.Rewards.HonorCapped != nil && !*row.Rewards.HonorCapped,
		DailyReset:           !row.Road,
		Road:                 row.Road,
		RewardSkillExp:       row.Rewards.SkillExp,
		MaxCompletions:       dailyCompletionsPerDay,
		MinLevel:             row.MinLevel,
		MaxLevel:             row.MaxLevel,
		BandMarker:           true,
		StartNpcCodename:     row.Npc,
		EndNpcCodename:       row.Npc,
		OfferPromptSymbol:    symbols["offer"],
		CompletePromptSymbol: symbols["complete"],
		InventoryFullSymbol:  symbols["inventoryFull"],
		CountLimitSymbol:     symbols["countLimit"],
	}
	if row.Objective.Kind == dailyObjectiveJobWar {
		spec.Objective = ObjectiveJobWar
		spec.KillMonsterCodenames = nil
	}
	if row.Objective.Kind == DailyObjectivePvp {
		spec.Objective = ObjectivePvpMatch
		spec.KillMonsterCodenames = nil
	}
	if row.Road {
		spec.DivideType = roadShareType
		if !RoadEnabled() {
			spec.AcceptanceUnavailable = EnvRoad + " is off"
		}
	}
	if !row.Enabled {
		spec.AcceptanceUnavailable = dailyClosedReason
	}
	return spec
}

/*
================
dailyQuestSpecs
================
*/
func dailyQuestSpecs() []QuestSpec {
	specs := make([]QuestSpec, 0, len(dailyQuestRows))
	for _, row := range dailyQuestRows {
		specs = append(specs, row.spec())
	}
	return specs
}

/*
================
DailyHonorQuests

Return the enabled, paying rows for the public guide. The caller
checks the shard switches for the managers and the objectives.
================
*/
func DailyHonorQuests() []DailyQuestRow {
	var rows []DailyQuestRow
	for _, row := range dailyQuestRows {
		if row.Enabled && row.Rewards.Honor > 0 {
			rows = append(rows, row)
		}
	}
	return rows
}

/*
================
DailyQuestCodenames

The table's codenames, only the enabled rows' when enabledOnly.
================
*/
func DailyQuestCodenames(enabledOnly bool) []string {
	var codes []string
	for _, row := range dailyQuestRows {
		if (row.Enabled && (!row.Road || RoadEnabled())) || !enabledOnly {
			codes = append(codes, row.Codename)
		}
	}
	return codes
}

/*
================
DailyQuestsFromEnv

Reads SRO_DAILY_QUESTS through getenv (os.Getenv in production): empty or
off is native, on opens the dailies, anything else is refused.
================
*/
func DailyQuestsFromEnv(getenv func(string) string) (bool, error) {
	switch value := strings.ToLower(strings.TrimSpace(getenv(EnvDailyQuests))); value {
	case "", "off":
		return false, nil
	case "on":
		return true, nil
	default:
		return false, fmt.Errorf("%s=%q: want on or off", EnvDailyQuests, value)
	}
}

/*
================
DailyQuestCodenamesOfKind

The table's codenames whose objective is kind ("kill", "jobwar", "pvp").
================
*/
func DailyQuestCodenamesOfKind(kind string) []string {
	var codes []string
	for _, row := range dailyQuestRows {
		if row.Objective.Kind == kind {
			codes = append(codes, row.Codename)
		}
	}
	return codes
}

/*
================
Definitions.CloseDailyQuests

Marks every daily of the table unavailable for acceptance (the switch is
off). Called once at boot, before any character can talk to a manager.
================
*/
func (d *Definitions) CloseDailyQuests(reason string) {
	d.CloseDailyQuestCodenames(DailyQuestCodenames(false), reason)
}

/*
================
Definitions.CloseDailyQuestCodenames

Marks the named dailies unavailable for acceptance (a jobwar daily on a
shard without the Job War); an accepted one still turns in. Called once
at boot.
================
*/
func (d *Definitions) CloseDailyQuestCodenames(codes []string, reason string) {
	for _, code := range codes {
		if def, ok := d.byCodename[code]; ok {
			def.AcceptanceUnavailable = reason
		}
	}
}
