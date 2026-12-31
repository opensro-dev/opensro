/*
===========================================================================

board_test.go - the bonus board, its statistics and the params

The owner's overlap example on the board alone, the statistics a window
counts (once per attempt whatever the overlap) and reports, and the
params an operator file may hold.

===========================================================================
*/
package blacksmithblessing

import (
	"encoding/json"
	"strings"
	"testing"

	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/servermission"
)

/*
================
TestBoardHighestActiveBonusWins

Owner 2026-12-14: A +3 from 14:00 to 15:00, B +5 from 14:15 to 14:45:
+3, then +5, then +3, then nothing. The bonus is read at the instant
asked, so an entry past its end grants nothing before its removal.
================
*/
func TestBoardHighestActiveBonusWins(t *testing.T) {
	board := NewBoard()
	board.report = nil
	at := func(hour, minute int) int64 { return t0 + int64(hour-14)*minutes(60) + minutes(minute) }
	board.Add(divisionA, Entry{Instance: 1, StartedAtMs: at(14, 0), EndsAtMs: at(15, 0), Bonus: 3})
	board.Add(divisionA, Entry{Instance: 2, StartedAtMs: at(14, 15), EndsAtMs: at(14, 45), Bonus: 5})
	for _, c := range []struct {
		at   int64
		want int
	}{{at(14, 0), 3}, {at(14, 14), 3}, {at(14, 15), 5}, {at(14, 44), 5}, {at(14, 45), 3}, {at(14, 59), 3}, {at(15, 0), 0}} {
		if got := board.ReinforceBonus(divisionA, c.at); got != c.want {
			t.Fatalf("bonus at %d min = %d, want %d", (c.at-t0)/msPerMinute, got, c.want)
		}
	}
	if board.ReinforceBonus(divisionB, at(14, 20)) != 0 {
		t.Fatal("division B has division A's bonus")
	}
}

/*
================
TestBoardStatisticsCountEachAttemptOnce

One window spans overlapping instances: an attempt counts once by its
plus, a destruction, an Immortal or Magic Proof Stone save is counted
beside its failure, and the window reports once, when the last instance
leaves. An attempt with no window open is not counted.
================
*/
func TestBoardStatisticsCountEachAttemptOnce(t *testing.T) {
	board := NewBoard()
	var reports []Summary
	board.report = func(s Summary) { reports = append(reports, s) }
	board.ReinforceDone(divisionA, alchemy.Outcome{From: 3, Success: true, EventBonus: 3})
	board.Add(divisionA, Entry{Instance: 1, StartedAtMs: t0, EndsAtMs: t0 + minutes(60), Bonus: 3})
	board.Add(divisionA, Entry{Instance: 2, StartedAtMs: t0 + minutes(15), EndsAtMs: t0 + minutes(45), Bonus: 5})
	for _, outcome := range []alchemy.Outcome{
		{From: 3, Success: true}, {From: 3}, {From: 5, Destroyed: true}, {From: 5, ImmortalSaved: true}, {From: 7, ProofSaved: true},
	} {
		outcome.EventBonus = 5
		board.ReinforceDone(divisionA, outcome)
	}
	board.Remove(divisionA, 2, t0+minutes(45))
	if len(reports) != 0 {
		t.Fatal("the window closed while an instance remained")
	}
	board.Remove(divisionA, 1, t0+minutes(60))
	if len(reports) != 1 {
		t.Fatalf("reports = %+v", reports)
	}
	got := reports[0]
	want := map[uint8]LevelStats{
		3: {Attempts: 2, Successes: 1, Failures: 1},
		5: {Attempts: 2, Failures: 2, Destroyed: 1, ImmortalSaves: 1},
		7: {Attempts: 1, Failures: 1, ProofSaves: 1},
	}
	if got.MaxBonus != 5 || got.StartedAtMs != t0 || got.EndedAtMs != t0+minutes(60) || len(got.ByPlus) != len(want) {
		t.Fatalf("window = %+v", got)
	}
	for plus, level := range want {
		if got.ByPlus[plus] != level {
			t.Fatalf("+%d = %+v, want %+v", plus, got.ByPlus[plus], level)
		}
	}
	if total := got.Total(); total.Attempts != 5 || total.Successes != 1 || total.Failures != 4 {
		t.Fatalf("total = %+v", total)
	}
	if text := byPlusText(got.ByPlus); text != "+3 2/1/1/0/0/0 +5 2/0/2/1/1/0 +7 1/0/1/0/0/1" {
		t.Fatalf("byPlus = %q", text)
	}
	board.ReinforceDone(divisionA, alchemy.Outcome{From: 3, EventBonus: 3})
	board.Remove(divisionA, 1, t0+minutes(61))
	if len(reports) != 1 {
		t.Fatal("an attempt after the window opened another")
	}
}

/*
================
TestBoardAddDropsEntriesPastTheirEnd

An entry whose removal was never kept (its end step refused, then the
instance gone) leaves when the next instance enters past its end; the
old window is reported and a new one opens.
================
*/
func TestBoardAddDropsEntriesPastTheirEnd(t *testing.T) {
	board := NewBoard()
	var reports []Summary
	board.report = func(s Summary) { reports = append(reports, s) }
	board.Add(divisionA, Entry{Instance: 1, StartedAtMs: t0, EndsAtMs: t0 + minutes(60), Bonus: 3})
	board.Add(divisionA, Entry{Instance: 2, StartedAtMs: t0 + minutes(90), EndsAtMs: t0 + minutes(150), Bonus: 4})
	if len(reports) != 1 || reports[0].EndedAtMs != t0+minutes(90) || reports[0].MaxBonus != 3 {
		t.Fatalf("reports = %+v", reports)
	}
	if got := board.InForce(divisionA, t0+minutes(100), 0); len(got) != 1 || got[0].Instance != 2 {
		t.Fatalf("in force = %+v", got)
	}
}

/*
================
TestSettingsOf

The defaults, the owner's file and the refusals: a bonus outside 1..100
or not whole, a duration outside a day, a reminder outside the run or
listed twice, an unknown field.
================
*/
func TestSettingsOf(t *testing.T) {
	def := func(params string) servermission.EventDef {
		return servermission.EventDef{ID: "blessing", Kind: Kind, Name: "Blacksmith's Blessing", Params: json.RawMessage(params)}
	}
	got, err := settingsOf(def(""))
	if err != nil || got.durationMs != minutes(60) || got.bonus != 3 || got.expBonus != 0 || len(got.reminders) != 2 || got.reminders[0] != 10 || got.reminders[1] != 1 {
		t.Fatalf("defaults = %+v, %v", got, err)
	}
	got, err = settingsOf(def(`{"durationMinutes": 3, "bonusPercentagePoints": 100, "expirationReminderMinutes": [1, 2]}`))
	if err != nil || got.durationMs != minutes(3) || got.bonus != 100 || got.reminders[0] != 2 || got.reminders[1] != 1 {
		t.Fatalf("local test = %+v, %v", got, err)
	}
	if got, err = settingsOf(def(`{"durationMinutes": 120, "bonusPercentagePoints": 5, "expBonusPercent": 200}`)); err != nil || got.durationMs != minutes(120) || got.bonus != 5 || got.expBonus != 200 {
		t.Fatalf("nominal = %+v, %v", got, err)
	}
	if got, err = settingsOf(def(`{"expirationReminderMinutes": []}`)); err != nil || len(got.reminders) != 0 {
		t.Fatalf("no reminders = %+v, %v", got, err)
	}
	for _, bad := range []string{
		`{"bonusPercentagePoints": 0}`, `{"bonusPercentagePoints": 101}`, `{"bonusPercentagePoints": 3.5}`, `{"bonusPercentagePoints": -3}`,
		`{"durationMinutes": 0}`, `{"durationMinutes": 1441}`,
		`{"expirationReminderMinutes": [60]}`, `{"expirationReminderMinutes": [0]}`, `{"expirationReminderMinutes": [5, 5]}`,
		`{"bonus": 3}`, `{"expBonusPercent": -1}`, `{"expBonusPercent": 1001}`, `{"expBonusPercent": 2.5}`,
	} {
		if _, err := settingsOf(def(bad)); err == nil {
			t.Fatalf("%s accepted", bad)
		} else if !strings.Contains(err.Error(), "blessing") {
			t.Fatalf("%s: the error does not name the definition: %v", bad, err)
		}
	}
}

/*
================
TestTextsReadTrue

The spans and points read as the players see them.
================
*/
func TestTextsReadTrue(t *testing.T) {
	if minutesText(minutes(60)) != "60 minutes" || minutesText(30_000) != "1 minute" || minutesText(minutes(30)+1000) != "30 minutes" {
		t.Fatal("minutesText")
	}
	if pointsText(1) != "1 percentage point" || pointsText(3) != "3 percentage points" {
		t.Fatal("pointsText")
	}
}

/*
================
TestBoardHighestKillExpBonusWins

The kill EXP bonus follows the reinforcement bonus's rule: the highest
in force, never a sum, nothing past an entry's end, per division.
================
*/
func TestBoardHighestKillExpBonusWins(t *testing.T) {
	board := NewBoard()
	board.report = nil
	board.Add(divisionA, Entry{Instance: 1, StartedAtMs: t0, EndsAtMs: t0 + minutes(120), Bonus: 5, ExpBonus: 200})
	board.Add(divisionA, Entry{Instance: 2, StartedAtMs: t0 + minutes(10), EndsAtMs: t0 + minutes(20), Bonus: 3, ExpBonus: 300})
	for _, c := range []struct {
		at   int64
		want int
	}{{t0 - 1, 0}, {t0, 200}, {t0 + minutes(10), 300}, {t0 + minutes(20), 200}, {t0 + minutes(119), 200}, {t0 + minutes(120), 0}} {
		if got := board.KillExpBonus(divisionA, c.at); got != c.want {
			t.Fatalf("EXP bonus at %d min = %d, want %d", (c.at-t0)/msPerMinute, got, c.want)
		}
	}
	if board.KillExpBonus(divisionB, t0) != 0 {
		t.Fatal("division B has division A's EXP bonus")
	}
}
