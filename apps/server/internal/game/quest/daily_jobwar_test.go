/*
===========================================================================

daily_jobwar_test.go - the Job War daily: a jobwar objective and its row

Port-only, custom. The daily is done when the character's record holds a
hunter base or a thief sale credited on the daily's day (PayJobWar writes
it), whether that credit came before the acceptance or after it.

===========================================================================
*/
package quest

import (
	"errors"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// The Job War row's values (daily-quests.json).
const (
	dailyJobWarCode = "QSP_PORT_DAILY_WC_JOBWAR_CARAVAN"
	dailyJobWarID   = 30002
	dailyJobWarNpc  = "NPC_WC_DAYMISSION"
)

/*
================
dailyJobWarRow

A valid jobwar table row; extra is spliced after its honor reward.
================
*/
func dailyJobWarRow(extra string) string {
	return `{"codename": "QSP_PORT_DAILY_J", "id": 30009, "enabled": true, "npc": "NPC_WC_DAYMISSION", "minLevel": 20,
		"objective": {"kind": "jobwar"},
		"rewards": {"gold": 10, "jobExp": 5, "jobExpPercent": 10, "honor": 1` + extra + `},
		"text": {"title": "t", "objective": "o (%d/1)", "offer": "o", "complete": "c", "inventoryFull": "f",
			"countLimit": "l", "rewardTitle": "rt", "rewardBody": "rb", "jobRequired": "j"}}`
}

/*
================
TestDailyQuestJobWarRowValidation
================
*/
func TestDailyQuestJobWarRowValidation(t *testing.T) {
	good := dailyJobWarRow("")
	if _, err := parseDailyQuestTable([]byte(`{"quests": [` + good + `]}`)); err != nil {
		t.Fatalf("the good jobwar row is refused: %v", err)
	}
	cases := map[string]string{
		"monsters":         strings.Replace(good, `{"kind": "jobwar"}`, `{"kind": "jobwar", "monsters": ["MOB_CH_MANGNYANG"]}`, 1),
		"count":            strings.Replace(good, `{"kind": "jobwar"}`, `{"kind": "jobwar", "count": 1}`, 1),
		"no job text":      strings.Replace(good, `, "jobRequired": "j"`, ``, 1),
		"blank job text":   strings.Replace(good, `"jobRequired": "j"`, `"jobRequired": " "`, 1),
		"negative gold":    strings.Replace(good, `"gold": 10`, `"gold": -1`, 1),
		"negative job exp": strings.Replace(good, `"jobExp": 5`, `"jobExp": -1`, 1),
		"no job percent":   strings.Replace(good, `, "jobExpPercent": 10`, ``, 1),
		"percent over 100": strings.Replace(good, `"jobExpPercent": 10`, `"jobExpPercent": 101`, 1),
		"percent, no cap":  strings.Replace(good, `"jobExp": 5`, `"jobExp": 0`, 1),
	}
	for name, rows := range cases {
		if _, err := parseDailyQuestTable([]byte(`{"quests": [` + rows + `]}`)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	escort := strings.Replace(good, `"kind": "jobwar"`, `"kind": "escort"`, 1)
	if _, err := parseDailyQuestTable([]byte(`{"quests": [` + escort + `]}`)); err == nil || !strings.Contains(err.Error(), "jobwar") {
		t.Fatalf("an unknown kind = %v, want an error naming jobwar", err)
	}
}

/*
================
TestDailyQuestMockStillLoads

Review focus 5: the kill row ships no jobRequired text and keeps its
eight symbols.
================
*/
func TestDailyQuestMockStillLoads(t *testing.T) {
	for _, row := range dailyQuestRows {
		if row.Codename != dailyMockCode {
			continue
		}
		if row.Text.JobRequired != "" || len(dailyQuestSymbols(row.Codename, row.Text)) != 8 {
			t.Fatalf("the kill row's texts changed: %+v", row.Text)
		}
		return
	}
	t.Fatal("the kill row is gone")
}

/*
================
jobWarCaravanner

A level-40 character for the Job War daily, holding the paid entries.
================
*/
func jobWarCaravanner(entries ...string) *enterworld.Character {
	c := questCharacter()
	level := int64(40)
	c.Level = &level
	c.SetPaidJobWarKeys(entries)
	return c
}

/*
================
jobWarDailyRecord
================
*/
func jobWarDailyRecord(t *testing.T, c *enterworld.Character) enterworld.ActiveQuestRecord {
	t.Helper()
	at := activeQuestIndex(c, dailyJobWarID)
	if at < 0 {
		t.Fatal("the Job War daily is not active")
	}
	return c.ActiveQuests[at]
}

/*
================
TestDailyQuestJobWarObjective
================
*/
func TestDailyQuestJobWarObjective(t *testing.T) {
	rt := dailyQuestRuntime(t)
	def, ok := rt.Defs.ByCodename(dailyJobWarCode)
	if !ok {
		t.Fatal("the Job War daily is not loaded")
	}
	if def.Objective != ObjectiveJobWar {
		t.Fatalf("objective = %d, want ObjectiveJobWar", def.Objective)
	}
	hunter := jobWarCaravanner()
	if _, err := rt.StartQuest(hunter, dailyJobWarCode); err != nil {
		t.Fatalf("start: %v", err)
	}
	if record := jobWarDailyRecord(t, hunter); recordProgress(record) != 0 || objectiveMet(hunter, def, record) {
		t.Fatal("the daily is met before any credit")
	}
	hunter.SetPaidJobWarKeys([]string{"r|1|hunter-base|1@20261203"})
	frames, changed := rt.JobWarUpdater()(hunter)
	if !changed || len(frames) == 0 {
		t.Fatal("a credited hunter base sent no progress")
	}
	if record := jobWarDailyRecord(t, hunter); recordProgress(record) != 1 || !objectiveMet(hunter, def, record) {
		t.Fatal("a credited hunter base did not complete the daily")
	}
	if frames, changed := rt.JobWarUpdater()(hunter); changed || len(frames) != 0 {
		t.Fatal("a second refresh sent progress again")
	}
	for name, entry := range map[string]string{
		"thief sale before acceptance": "r|1|thief-sale|1@20261203",
	} {
		thief := jobWarCaravanner(entry)
		if _, err := rt.StartQuest(thief, dailyJobWarCode); err != nil {
			t.Fatalf("%s: start: %v", name, err)
		}
		if record := jobWarDailyRecord(t, thief); !objectiveMet(thief, def, record) {
			t.Fatalf("%s: not met at acceptance", name)
		}
	}
	for name, entry := range map[string]string{
		"the day before": "r|1|hunter-base|1@20261202",
		"a kill":         "r|1|hunter-kill|1@20261203",
	} {
		other := jobWarCaravanner(entry)
		if _, err := rt.StartQuest(other, dailyJobWarCode); err != nil {
			t.Fatalf("%s: start: %v", name, err)
		}
		rt.JobWarUpdater()(other)
		if record := jobWarDailyRecord(t, other); objectiveMet(other, def, record) {
			t.Fatalf("%s: met", name)
		}
	}
}

/*
================
TestDailyQuestJobWarTurnIn

The manager pays 10,000,000 gold, 7,500,000 job EXP and 20 honor to a
hunter or a thief; review focus 3: outside those jobs the turn-in is
refused with the jobRequired text and the daily is kept; a refused job
EXP grant refuses the turn-in whole.
================
*/
func TestDailyQuestJobWarTurnIn(t *testing.T) {
	rt := dailyQuestRuntime(t)
	awarder := &fakeAwarder{}
	rt.HonorAwards = awarder
	var granted [][2]int64
	grantOK := true
	rt.ApplyJobExperience = func(_ *enterworld.Character, percent, ceiling int64) ([]wire.Frame, bool) {
		if !grantOK {
			return nil, false
		}
		granted = append(granted, [2]int64{percent, ceiling})
		return nil, true
	}
	ready := func(job uint8) *enterworld.Character {
		c := jobWarCaravanner("r|1|hunter-base|1@20261203")
		gold := int64(0)
		c.Gold = &gold
		c.Job.Type = job
		if _, err := rt.StartQuest(c, dailyJobWarCode); err != nil {
			t.Fatalf("start: %v", err)
		}
		return c
	}
	hunter := ready(domain.JobHunter)
	if _, err := rt.CompleteNpcQuest(hunter, dailyJobWarCode); err != nil {
		t.Fatalf("the hunter's turn-in: %v", err)
	}
	if *hunter.Gold != 10_000_000 || len(granted) != 1 || granted[0] != [2]int64{10, 7_500_000} {
		t.Fatalf("paid gold %d, job EXP %v", *hunter.Gold, granted)
	}
	if len(awarder.awards) != 1 || awarder.awards[0].Points != 20 {
		t.Fatalf("honor awards = %+v", awarder.awards)
	}
	for name, job := range map[string]uint8{"a trader": domain.JobTrader, "no job": domain.JobNone} {
		c := ready(job)
		granted = nil
		_, err := rt.CompleteNpcQuest(c, dailyJobWarCode)
		var refusal *dialogueRefusal
		if !errors.As(err, &refusal) || refusal.symbol != "SN_TALK_"+dailyJobWarCode+"_07" {
			t.Fatalf("%s: turn-in = %v, want the jobRequired refusal", name, err)
		}
		if activeQuestIndex(c, dailyJobWarID) < 0 || *c.Gold != 0 || len(granted) != 0 {
			t.Fatalf("%s: the refused turn-in paid or dropped the daily", name)
		}
	}
	grantOK = false
	refused := ready(domain.JobThief)
	if _, err := rt.CompleteNpcQuest(refused, dailyJobWarCode); err == nil {
		t.Fatal("a refused job EXP grant still completed the daily")
	}
	if activeQuestIndex(refused, dailyJobWarID) < 0 || *refused.Gold != 0 {
		t.Fatal("a refused job EXP grant paid gold or dropped the daily")
	}
}

/*
================
TestDailyQuestJobWarRowProjects

The shipped Job War daily: a jobwar objective at the Donwhang manager,
from level 20, paying 10,000,000 gold, 7,500,000 job EXP and 20 honor,
open (the shard switches decide whether it is offered).
================
*/
func TestDailyQuestJobWarRowProjects(t *testing.T) {
	s, ok := dailySpecNamed(dailyJobWarCode)
	if !ok {
		t.Fatal("the Job War daily is not projected")
	}
	if s.Objective != ObjectiveJobWar || len(s.KillMonsterCodenames) != 0 || s.MinLevel != 20 {
		t.Fatalf("objective %d monsters %v level %d", s.Objective, s.KillMonsterCodenames, s.MinLevel)
	}
	if s.RewardGold != 10_000_000 || s.RewardJobExp != 7_500_000 || s.RewardJobExpPercent != 10 || s.RewardHonor != 20 || s.RewardExp != 0 {
		t.Fatalf("rewards gold %d job EXP %d%% up to %d honor %d exp %d", s.RewardGold, s.RewardJobExpPercent, s.RewardJobExp, s.RewardHonor, s.RewardExp)
	}
	if s.StartNpcCodename != dailyJobWarNpc || s.EndNpcCodename != dailyJobWarNpc || s.AcceptanceUnavailable != "" {
		t.Fatalf("npc %s/%s closed %q", s.StartNpcCodename, s.EndNpcCodename, s.AcceptanceUnavailable)
	}
	if s.JobRequiredSymbol != "SN_TALK_"+dailyJobWarCode+"_07" {
		t.Fatalf("jobRequired symbol %q", s.JobRequiredSymbol)
	}
}
