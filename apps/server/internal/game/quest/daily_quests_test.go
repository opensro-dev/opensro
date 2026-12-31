/*
===========================================================================

daily_quests_test.go - the daily-quest table and its specs (#6167)

The embedded table projects each row into a daily kill quest given and
taken back by its Daily Quest Manager; a malformed table is refused; the
switch reads on or off; a closed daily offers nothing while an accepted
one still turns in.

===========================================================================
*/
package quest

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/clientdata"
)

// The mock row's values (daily-quests.json).
const (
	dailyMockCode  = "QSP_PORT_DAILY_CH_MANGNYANG"
	dailyMockID    = 30001
	dailyMockNpc   = "NPC_CH_DAYMISSION"
	dailyMockMob   = "MOB_CH_MANGNYANG"
	dailyMockKills = 5
)

/*
================
TestDailyQuestTableProjectsMock
================
*/
func TestDailyQuestTableProjectsMock(t *testing.T) {
	s, ok := dailySpecNamed(dailyMockCode)
	if !ok {
		t.Fatal("the mock row is not projected")
	}
	if s.Codename != dailyMockCode || s.Objective != ObjectiveKill || len(s.KillMonsterCodenames) != 1 ||
		s.KillMonsterCodenames[0] != dailyMockMob || s.KillCount != dailyMockKills {
		t.Fatalf("objective = %s %d %v x%d", s.Codename, s.Objective, s.KillMonsterCodenames, s.KillCount)
	}
	if s.RewardExp != 20000 || s.RewardSkillPoints != 100 || s.RewardHonor != 20 || s.RewardHonorUnranked || s.RewardHonorUncapped {
		t.Fatalf("rewards = exp %d sp %d honor %d unranked %v uncapped %v", s.RewardExp, s.RewardSkillPoints, s.RewardHonor, s.RewardHonorUnranked, s.RewardHonorUncapped)
	}
	if !s.DailyReset || s.MaxCompletions != 1 || s.KindByte != 1 || s.StartNpcCodename != dailyMockNpc || s.EndNpcCodename != dailyMockNpc {
		t.Fatalf("lifecycle = daily %v max %d kind %d npc %s/%s", s.DailyReset, s.MaxCompletions, s.KindByte, s.StartNpcCodename, s.EndNpcCodename)
	}
	talk := "SN_TALK_" + dailyMockCode
	if s.OfferPromptSymbol != talk+"_01" || s.InventoryFullSymbol != talk+"_05" || s.CompletePromptSymbol != talk+"_06" || s.CountLimitSymbol != talk+"_CL" {
		t.Fatalf("talk symbols = %s %s %s %s", s.OfferPromptSymbol, s.InventoryFullSymbol, s.CompletePromptSymbol, s.CountLimitSymbol)
	}
	// The shipped mock is the table's worked example, disabled (owner,
	// #6167): it is staged and loaded but never offered.
	if s.AcceptanceUnavailable != dailyClosedReason {
		t.Fatalf("shipped mock is open: %q", s.AcceptanceUnavailable)
	}
}

/*
================
dailySpecNamed

The table's projected spec of codename.
================
*/
func dailySpecNamed(codename string) (QuestSpec, bool) {
	for _, spec := range dailyQuestSpecs() {
		if spec.Codename == codename {
			return spec, true
		}
	}
	return QuestSpec{}, false
}

/*
================
dailyTableRow

One table row as JSON, with the fields a test overrides.
================
*/
func dailyTableRow(code string, id int, extra string) string {
	return fmt.Sprintf(`{"codename": %q, "id": %d, "enabled": true, "npc": "NPC_CH_DAYMISSION", "minLevel": 1,
		"objective": {"kind": "kill", "monsters": ["MOB_CH_MANGNYANG"], "count": 5},
		"rewards": {"exp": 1, "skillPoints": 1, "honor": 1%s},
		"text": {"title": "t", "objective": "o (%%d/5)", "offer": "o", "complete": "c", "inventoryFull": "f",
			"countLimit": "l", "rewardTitle": "rt", "rewardBody": "rb"}}`, code, id, extra)
}

/*
================
TestDailyQuestDisabledRowIsClosed
================
*/
func TestDailyQuestDisabledRowIsClosed(t *testing.T) {
	raw := strings.Replace(dailyTableRow("QSP_PORT_DAILY_T", 30002, ""), `"enabled": true`, `"enabled": false`, 1)
	rows, err := parseDailyQuestTable([]byte(`{"quests": [` + raw + `]}`))
	if err != nil {
		t.Fatal(err)
	}
	if rows[0].spec().AcceptanceUnavailable == "" {
		t.Fatal("a disabled row's daily is still offered")
	}
}

/*
================
TestDailyQuestRowFlagsMapToSpec
================
*/
func TestDailyQuestRowFlagsMapToSpec(t *testing.T) {
	raw := dailyTableRow("QSP_PORT_DAILY_T", 30002, `, "honorRanked": false, "honorCapped": false`)
	rows, err := parseDailyQuestTable([]byte(`{"quests": [` + raw + `]}`))
	if err != nil {
		t.Fatal(err)
	}
	if s := rows[0].spec(); !s.RewardHonorUnranked || !s.RewardHonorUncapped {
		t.Fatalf("honorRanked/honorCapped false = unranked %v uncapped %v", s.RewardHonorUnranked, s.RewardHonorUncapped)
	}
}

/*
================
TestDailyQuestRowValidation
================
*/
func TestDailyQuestRowValidation(t *testing.T) {
	good := dailyTableRow("QSP_PORT_DAILY_A", 30002, "")
	cases := map[string]string{
		"duplicate codename": good + "," + dailyTableRow("QSP_PORT_DAILY_A", 30003, ""),
		"duplicate id":       good + "," + dailyTableRow("QSP_PORT_DAILY_B", 30002, ""),
		"no monster":         strings.Replace(good, `["MOB_CH_MANGNYANG"]`, `[]`, 1),
		"zero count":         strings.Replace(good, `"count": 5`, `"count": 0`, 1),
		"negative reward":    strings.Replace(good, `"exp": 1`, `"exp": -1`, 1),
		"unknown objective":  strings.Replace(good, `"kind": "kill"`, `"kind": "talk"`, 1),
		"unknown field":      strings.Replace(good, `"minLevel": 1`, `"minLevel": 1, "gold": 5`, 1),
		"old level field":    strings.Replace(good, `"minLevel": 1`, `"level": 1`, 1),
		"min level zero":     strings.Replace(good, `"minLevel": 1`, `"minLevel": 0`, 1),
		"max below min":      strings.Replace(good, `"minLevel": 1`, `"minLevel": 5, "maxLevel": 3`, 1),
		"no npc":             strings.Replace(good, `"npc": "NPC_CH_DAYMISSION"`, `"npc": ""`, 1),
		"no objective text":  strings.Replace(good, `"objective": "o (%d/5)"`, `"objective": ""`, 1),
	}
	if _, err := parseDailyQuestTable([]byte(`{"quests": [` + good + `]}`)); err != nil {
		t.Fatalf("the good row is refused: %v", err)
	}
	for name, rows := range cases {
		if _, err := parseDailyQuestTable([]byte(`{"quests": [` + rows + `]}`)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

/*
================
TestDailyQuestsFromEnv
================
*/
func TestDailyQuestsFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, " ON ": true, "on": true} {
		got, err := DailyQuestsFromEnv(func(string) string { return value })
		if err != nil || got != want {
			t.Errorf("%q = %v, %v; want %v", value, got, err, want)
		}
	}
	if _, err := DailyQuestsFromEnv(func(string) string { return "yes" }); err == nil || !strings.Contains(err.Error(), EnvDailyQuests) {
		t.Fatalf("a malformed value = %v, want an error naming %s", err, EnvDailyQuests)
	}
}

/*
================
writeDailyCatalog

The small fixture catalog plus every table row's questdata and contents
rows, as the build stages them (daily_quest_tables.py).
================
*/
func writeDailyCatalog(t *testing.T) *Catalog {
	t.Helper()
	catalog := writeTestCatalog(t, true)
	rows := map[string]string{}
	for _, daily := range dailyQuestRows {
		code := daily.Codename
		rows["questdata.txt"] += fmt.Sprintf("\n1\t%d\t%s\t%d\t%s\tSN_%s\tSN_PAY_%s\txxx\tSN_PAYCON_%s\tSN_NN_%s\tSN_NC_%s", daily.ID, code, daily.MinLevel, code, code, code, code, code, code)
		rows["questcontentsdata.txt"] += "\n" + code + "\t" + code + "\t3\txxx\t1\tSN_CON_" + code + "_1\txxx\txxx\txxx\txxx\txxx\txxx\txxx"
	}
	for name, row := range rows {
		path := filepath.Join(catalog.dir, name)
		prior, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, append(prior, []byte(row)...), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return catalog
}

/*
================
dailyQuestRuntime

A runtime over the daily catalog whose granters always apply, with the
shipped mock opened as an enabled row would be: the table ships it
disabled, as its worked example.
================
*/
func dailyQuestRuntime(t *testing.T) *Runtime {
	t.Helper()
	// The tutorial rows in the shared catalog resolve their rewards from
	// the shipped item table, absent on a runner without game data.
	clientdata.RequireGameData(t)
	defs, err := LoadDefinitions(writeDailyCatalog(t), fakeItems{})
	if err != nil {
		t.Fatalf("LoadDefinitions: %v", err)
	}
	mock, ok := defs.ByCodename(dailyMockCode)
	if !ok {
		t.Fatal("the daily mock is not loaded")
	}
	mock.AcceptanceUnavailable = ""
	rt, err := NewRuntime(&enterworld.Deps{}, defs,
		func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool) { return nil, true },
		func(*enterworld.Character, int64) ([]wire.Frame, bool) { return nil, true })
	if err != nil {
		t.Fatalf("NewRuntime: %v", err)
	}
	day := uint32(dailyTestDayOne)
	rt.DailyNow = func() uint32 { return day }
	return rt
}

/*
================
huntMangyangs

Credits n Mangyang kills to the character's active quests.
================
*/
func huntMangyangs(rt *Runtime, c *enterworld.Character, n int) {
	for i := 0; i < n; i++ {
		rt.CreditKillQuests(c, dailyMockMob, 0, nil)
	}
}

/*
================
TestDailyQuestAdmittedOnlyWithItsRows
================
*/
func TestDailyQuestAdmittedOnlyWithItsRows(t *testing.T) {
	rt := dailyQuestRuntime(t)
	if _, ok := rt.Defs.ByCodename(dailyMockCode); !ok {
		t.Fatal("the mock did not load with its rows staged")
	}
	bare, err := LoadDefinitions(writeTestCatalog(t, true), fakeItems{})
	if err != nil {
		t.Fatalf("a catalog without the daily rows refused: %v", err)
	}
	if _, ok := bare.ByCodename(dailyMockCode); ok {
		t.Fatal("the mock loaded without its questdata row")
	}
}

/*
================
TestDailyQuestsClosedKeepActiveContract

Review focus 3: closing the dailies (the switch off, or the row
disabled) stops new acceptance; a daily already under way still turns
in at its manager.
================
*/
func TestDailyQuestsClosedKeepActiveContract(t *testing.T) {
	rt := dailyQuestRuntime(t)
	hunter := questCharacter()
	if _, err := rt.StartQuest(hunter, dailyMockCode); err != nil {
		t.Fatalf("start: %v", err)
	}
	rt.Defs.CloseDailyQuests("SRO_DAILY_QUESTS is off")
	late := questCharacter()
	late.ID, late.Name = 4, "late"
	if _, err := rt.StartQuest(late, dailyMockCode); err == nil {
		t.Fatal("a closed daily was accepted")
	}
	huntMangyangs(rt, hunter, dailyMockKills)
	if _, err := rt.CompleteNpcQuest(hunter, dailyMockCode); err != nil {
		t.Fatalf("the active daily did not turn in once closed: %v", err)
	}
	if hunter.DailyCompletionDays[dailyMockID] != dailyTestDayOne {
		t.Fatalf("completion stamp = %d, want %d", hunter.DailyCompletionDays[dailyMockID], dailyTestDayOne)
	}
}

/*
================
TestDailyQuestLevelBand

Port-only, custom (#6167): a daily is offered, and its manager marked,
on every level of its band, past the native trivial-quest rule that
hides a quest six levels below the character; above maxLevel it is
neither offered, marked nor accepted.
================
*/
func TestDailyQuestLevelBand(t *testing.T) {
	rt := dailyQuestRuntime(t)
	veteran := questCharacter()
	level := int64(90)
	veteran.Level = &level
	if !dailyOffered(rt, veteran) {
		t.Fatal("a level-90 character is not offered the minLevel-1 daily")
	}
	if marker, ok := rt.MarkerStates(veteran)[dailyMockID]; !ok || marker.Codename != dailyMockNpc || marker.State != markerStateOffer {
		t.Fatalf("marker = %+v %v, want the offer mark on %s", marker, ok, dailyMockNpc)
	}
	def, _ := rt.Defs.ByCodename(dailyMockCode)
	def.MaxLevel = 89
	if dailyOffered(rt, veteran) {
		t.Fatal("a character above maxLevel is offered the daily")
	}
	if _, ok := rt.MarkerStates(veteran)[dailyMockID]; ok {
		t.Fatal("a character above maxLevel sees the daily's marker")
	}
	if _, err := rt.StartQuest(veteran, dailyMockCode); err == nil {
		t.Fatal("a character above maxLevel took the daily")
	}
}

/*
================
dailyOffered
================
*/
func dailyOffered(rt *Runtime, c *enterworld.Character) bool {
	for _, option := range rt.OptionsForNpc(c, dailyMockNpc) {
		if option.Codename == dailyMockCode && !option.Informational {
			return true
		}
	}
	return false
}
