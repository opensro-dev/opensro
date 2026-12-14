/*
===========================================================================

daily_pvp_test.go - the PvP daily: a pvp objective and its row

Port-only, custom. The daily counts the PvP Queue matches the character
fought to their verdict after the acceptance (the duel runs
PvpMatchUpdater once per completed match), up to the row's count.

===========================================================================
*/
package quest

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

// The PvP row's values (daily-quests.json).
const (
	dailyPvpCode  = "QSP_PORT_DAILY_WC_PVP_QUEUE"
	dailyPvpID    = 30003
	dailyPvpNpc   = "NPC_WC_DAYMISSION"
	dailyPvpCount = 5
)

/*
================
dailyPvpRow

A valid pvp table row.
================
*/
func dailyPvpRow() string {
	return `{"codename": "QSP_PORT_DAILY_P", "id": 30008, "enabled": true, "npc": "NPC_WC_DAYMISSION", "minLevel": 20,
		"objective": {"kind": "pvp", "count": 5},
		"rewards": {"gold": 10, "honor": 1},
		"text": {"title": "t", "objective": "o (%d/5)", "offer": "o", "complete": "c", "inventoryFull": "f",
			"countLimit": "l", "rewardTitle": "rt", "rewardBody": "rb"}}`
}

/*
================
TestDailyQuestPvpRowValidation
================
*/
func TestDailyQuestPvpRowValidation(t *testing.T) {
	good := dailyPvpRow()
	if _, err := parseDailyQuestTable([]byte(`{"quests": [` + good + `]}`)); err != nil {
		t.Fatalf("the good pvp row is refused: %v", err)
	}
	cases := map[string]string{
		"monsters": strings.Replace(good, `"count": 5}`, `"count": 5, "monsters": ["MOB_CH_MANGNYANG"]}`, 1),
		"no count": strings.Replace(good, `, "count": 5`, ``, 1),
		"job text": strings.Replace(good, `"rewardBody": "rb"`, `"rewardBody": "rb", "jobRequired": "j"`, 1),
	}
	for name, rows := range cases {
		if _, err := parseDailyQuestTable([]byte(`{"quests": [` + rows + `]}`)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

/*
================
pvpDailyRecord
================
*/
func pvpDailyRecord(t *testing.T, c *enterworld.Character) enterworld.ActiveQuestRecord {
	t.Helper()
	at := activeQuestIndex(c, dailyPvpID)
	if at < 0 {
		t.Fatal("the PvP daily is not active")
	}
	return c.ActiveQuests[at]
}

/*
================
TestDailyQuestPvpObjective

Each completed match counts one, the fifth completes the daily, and a
sixth changes nothing. A character without the daily is not touched.
================
*/
func TestDailyQuestPvpObjective(t *testing.T) {
	rt := dailyQuestRuntime(t)
	def, ok := rt.Defs.ByCodename(dailyPvpCode)
	if !ok {
		t.Fatal("the PvP daily is not loaded")
	}
	if def.Objective != ObjectivePvpMatch {
		t.Fatalf("objective = %d, want ObjectivePvpMatch", def.Objective)
	}
	idle := questCharacter()
	if frames, changed := rt.PvpMatchUpdater()(idle); changed || len(frames) != 0 {
		t.Fatal("a character without the daily got progress")
	}
	fighter := questCharacter()
	level := int64(40)
	fighter.Level = &level
	if _, err := rt.StartQuest(fighter, dailyPvpCode); err == nil {
		t.Fatal("disabled PvP daily accepted")
	}
	// Opt in only on this private definition to test the full contract.
	def.AcceptanceUnavailable = ""
	if _, err := rt.StartQuest(fighter, dailyPvpCode); err != nil {
		t.Fatalf("start: %v", err)
	}
	if record := pvpDailyRecord(t, fighter); recordProgress(record) != 0 || objectiveMet(fighter, def, record) {
		t.Fatal("the daily is met before any match")
	}
	for match := 1; match <= dailyPvpCount; match++ {
		frames, changed := rt.PvpMatchUpdater()(fighter)
		if !changed || len(frames) == 0 {
			t.Fatalf("match %d sent no progress", match)
		}
		record := pvpDailyRecord(t, fighter)
		if recordProgress(record) != uint32(match) || objectiveMet(fighter, def, record) != (match == dailyPvpCount) {
			t.Fatalf("after match %d: progress %d met %v", match, recordProgress(record), objectiveMet(fighter, def, record))
		}
	}
	if frames, changed := rt.PvpMatchUpdater()(fighter); changed || len(frames) != 0 {
		t.Fatal("a sixth match sent progress again")
	}
	if recordProgress(pvpDailyRecord(t, fighter)) != dailyPvpCount {
		t.Fatal("a sixth match moved the count past the objective")
	}
}

/*
================
TestDailyQuestPvpRowProjects

The shipped PvP daily: five matches at the Donwhang manager, from level
20 (the PvP floor), paying 10,000,000 gold and 5 honor, closed by default.
================
*/
func TestDailyQuestPvpRowProjects(t *testing.T) {
	s, ok := dailySpecNamed(dailyPvpCode)
	if !ok {
		t.Fatal("the PvP daily is not projected")
	}
	if s.Objective != ObjectivePvpMatch || len(s.KillMonsterCodenames) != 0 || s.KillCount != dailyPvpCount || s.MinLevel != 20 {
		t.Fatalf("objective %d monsters %v count %d level %d", s.Objective, s.KillMonsterCodenames, s.KillCount, s.MinLevel)
	}
	if s.RewardGold != 10_000_000 || s.RewardHonor != 5 || s.RewardJobExp != 0 || s.RewardExp != 0 {
		t.Fatalf("rewards gold %d honor %d job EXP %d exp %d", s.RewardGold, s.RewardHonor, s.RewardJobExp, s.RewardExp)
	}
	if s.StartNpcCodename != dailyPvpNpc || s.EndNpcCodename != dailyPvpNpc || s.AcceptanceUnavailable != dailyClosedReason || s.JobRequiredSymbol != "" {
		t.Fatalf("npc %s/%s closed %q job symbol %q", s.StartNpcCodename, s.EndNpcCodename, s.AcceptanceUnavailable, s.JobRequiredSymbol)
	}
}
