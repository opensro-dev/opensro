/*
===========================================================================

flagwar_windows_test.go - a list of daily Capture the Flag starts

Wave 1 slice 11: SRO_FLAGWAR_START_UTC=08:00,20:00 runs two matches a
day; one time still runs one; a malformed or crowded list refuses the
boot.

===========================================================================
*/
package action

import (
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestFlagWarStartListParses

A list is read in time order whatever order it was written in; one
time still parses to one start; a malformed time, a repeat, or two
starts closer than a sign-up and a match (across midnight too) refuse.
================
*/
func TestFlagWarStartListParses(t *testing.T) {
	t.Setenv(EnvFlagWarMinPlayers, "")
	for value, want := range map[string][]int{
		"08:00,20:00":    {8 * 60, 20 * 60},
		"20:00, 08:00":   {8 * 60, 20 * 60},
		"20:00":          {20 * 60},
		"23:50,00:20":    {20, 23*60 + 50},
		"00:00,12:00,18": nil,
	} {
		t.Setenv(EnvFlagWarStartUTC, value)
		settings, err := FlagWarSettingsFromEnv()
		if want == nil {
			if err == nil {
				t.Fatalf("%q was accepted", value)
			}
			continue
		}
		if err != nil || !slices.Equal(settings.StartMinutes, want) {
			t.Fatalf("%q: %v, %v; want %v", value, settings.StartMinutes, err, want)
		}
	}
	for _, crowded := range []string{"20:00,20:00", "20:00,20:29", "23:50,00:19", "08:00,", "8,20"} {
		t.Setenv(EnvFlagWarStartUTC, crowded)
		if _, err := FlagWarSettingsFromEnv(); err == nil {
			t.Fatalf("%q was accepted", crowded)
		}
	}
}

/*
================
TestFlagWarRunsBothDailyWindows

With 08:00 and 20:00 the scheduler resolves a start at each, once, and
the calendar's next match moves from the morning start to the evening
one and on to tomorrow's morning.
================
*/
func TestFlagWarRunsBothDailyWindows(t *testing.T) {
	character := rebirthTestCharacter(20, 100)
	rt, _ := newTestRuntime(character, testItems())
	rt.FlagWar = FlagWarSettings{StartMinutes: []int{8 * 60, 20 * 60}, MinPlayers: 4}
	day := time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC)
	morning, evening := day.Add(8*time.Hour), day.Add(20*time.Hour)

	rt.advanceFlagWar(day.UnixMilli())
	for _, start := range []time.Time{morning, evening} {
		rt.advanceFlagWar(start.Add(-2 * time.Minute).UnixMilli())
		rt.flagWarToggle(testDivision, character)
		rt.advanceFlagWar(start.UnixMilli())
		if !rt.FlagWarCancelled(start) {
			t.Fatalf("the %v start was not resolved (one registrant cancels it)", start)
		}
	}
	if out := rt.advanceFlagWar(evening.Add(time.Hour).UnixMilli()); flagWarCancels(out) != 0 {
		t.Fatalf("a start fired again after the evening match: %+v", out)
	}

	for _, step := range []struct{ now, want time.Time }{
		{day, morning}, {morning, evening}, {evening, morning.AddDate(0, 0, 1)},
	} {
		if _, startsAt := rt.FlagWar.NextMatch(step.now); !startsAt.Equal(step.want) {
			t.Fatalf("next match at %v = %v, want %v", step.now, startsAt, step.want)
		}
	}
}

/*
================
flagWarCancels

The game-cancel notices in a tick's output.
================
*/
func flagWarCancels(out []simulation.DivisionFrames) int {
	cancel := string(wire.EncodeFlagWarEventSubtype(wire.FlagWarGameCancel))
	var count int
	for _, batch := range out {
		for _, frame := range batch.Frames {
			if string(frame.Payload) == cancel {
				count++
			}
		}
	}
	return count
}
