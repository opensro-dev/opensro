/*
===========================================================================

styria_queue_test.go - Styria Clash: the open queue schedule

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

/*
================
TestStyriaQueueStartsWhenBothSidesField

Under the open queue an application is taken far from the daily
window (14:00 UTC, six hours before 20:00); a Hunter alone starts
nothing; the first Thief starts the gathering countdown, which the
status clock shows; a late Thief joins during it, and at its end the
match fields one a side while the late Thief stays queued.
================
*/
func TestStyriaQueueStartsWhenBothSidesField(t *testing.T) {
	hunter := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	thief := styriaTestCharacter(2, "Thief", domain.JobThief)
	late := styriaTestCharacter(3, "LateThief", domain.JobThief)
	rt, clock := newStyriaRuntime(t, hunter, thief, late)
	rt.Styria.Queue = true
	clock.now = time.Date(2026, 1, 5, 14, 0, 0, 0, time.UTC)

	rt.styriaApply(testDivision, hunter)
	if !rt.styriaRegistered(testDivision, hunter.Name) {
		t.Fatal("the open queue refused an application outside the daily window")
	}
	rt.advanceStyriaClash(clock.NowMs())
	if status := rt.styriaStatusFor(testDivision, hunter, clock.NowMs()); status.NextStartMs != 0 || status.WindowOpensMs != 0 {
		t.Fatalf("one side alone shows a start: %+v", status)
	}

	rt.styriaApply(testDivision, thief)
	rt.advanceStyriaClash(clock.NowMs())
	want := clock.NowMs() + styriaGatherMs
	if status := rt.styriaStatusFor(testDivision, hunter, clock.NowMs()); status.NextStartMs != want {
		t.Fatalf("countdown = %d, want %d", status.NextStartMs, want)
	}
	if rt.styria.matches[testDivision] != nil {
		t.Fatal("the match started before the countdown ended")
	}

	rt.styriaApply(testDivision, late)
	clock.now = clock.now.Add(time.Duration(styriaGatherMs) * time.Millisecond)
	rt.advanceStyriaClash(clock.NowMs())
	match := rt.styria.matches[testDivision]
	if match == nil || len(match.participants) != 2 {
		t.Fatalf("match after the countdown = %+v", match)
	}
	if !rt.styriaRegistered(testDivision, late.Name) || rt.styriaRegistered(testDivision, thief.Name) {
		t.Fatal("the surplus Thief was turned away, or a fielded one stayed queued")
	}
}

/*
================
TestStyriaQueueCountdownStopsWhenASideLeaves

A cancel during the countdown leaves one side short: the countdown
stops and no match starts when it would have ended.
================
*/
func TestStyriaQueueCountdownStopsWhenASideLeaves(t *testing.T) {
	hunter := styriaTestCharacter(1, "Hunter", domain.JobHunter)
	thief := styriaTestCharacter(2, "Thief", domain.JobThief)
	rt, clock := newStyriaRuntime(t, hunter, thief)
	rt.Styria.Queue = true
	clock.now = time.Date(2026, 1, 5, 9, 0, 0, 0, time.UTC)
	rt.styriaApply(testDivision, hunter)
	rt.styriaApply(testDivision, thief)
	rt.advanceStyriaClash(clock.NowMs())
	rt.styriaCancel(testDivision, thief)
	rt.advanceStyriaClash(clock.NowMs())
	if status := rt.styriaStatusFor(testDivision, hunter, clock.NowMs()); status.NextStartMs != 0 {
		t.Fatalf("countdown survived a side leaving: %+v", status)
	}
	clock.now = clock.now.Add(time.Duration(styriaGatherMs) * time.Millisecond)
	rt.advanceStyriaClash(clock.NowMs())
	if rt.styria.matches[testDivision] != nil {
		t.Fatal("a match started with one side")
	}
}

/*
================
TestStyriaScheduleSetting

The schedule switch: unset and "daily" keep the daily window,
"queue" opens the queue, anything else refuses startup.
================
*/
func TestStyriaScheduleSetting(t *testing.T) {
	t.Setenv(EnvStyriaStartUTC, "")
	t.Setenv(EnvStyriaMinPerSide, "")
	for value, queue := range map[string]bool{"": false, "daily": false, "queue": true} {
		t.Setenv(EnvStyriaSchedule, value)
		settings, err := StyriaSettingsFromEnv()
		if err != nil || settings.Queue != queue {
			t.Fatalf("%q: %+v, %v", value, settings, err)
		}
	}
	t.Setenv(EnvStyriaSchedule, "hourly")
	if _, err := StyriaSettingsFromEnv(); err == nil {
		t.Fatal("an unknown schedule parsed")
	}
}
