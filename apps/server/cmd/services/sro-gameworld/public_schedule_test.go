/*
===========================================================================

public_schedule_test.go - every timed event reaches the public schedule

#3520: the site's calendar listed only maintenance and the fortress
windows while Capture the Flag ran every day and Halloween Day ran for a
week. These tests pin each scheduler's rows and fail when a kind the
calendar knows is never published.

===========================================================================
*/
package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/eventbot"
)

// scheduleTestDay is a fixed UTC day for the flag war rows.
var scheduleTestDay = time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)

/*
================
eventsOfKind
================
*/
func eventsOfKind(events []publicstats.ScheduledEvent, kind string) []publicstats.ScheduledEvent {
	var out []publicstats.ScheduledEvent
	for _, event := range events {
		if event.Kind == kind {
			out = append(out, event)
		}
	}
	return out
}

/*
================
halloweenOn

A Halloween Day switch and window as the operator sets them.
================
*/
func halloweenOn(t *testing.T, start, end time.Time) progression.HalloweenEvent {
	t.Helper()
	t.Setenv(progression.EnvHalloweenEvent, "on")
	t.Setenv(progression.EnvHalloweenEventWindow, start.Format(time.RFC3339)+"/"+end.Format(time.RFC3339))
	return progression.HalloweenEventFromEnv()
}

/*
================
christmasOn

The Christmas event switched on in the winter mode over [start, end).
================
*/
func christmasOn(t *testing.T, start, end time.Time) progression.ChristmasEvent {
	t.Helper()
	t.Setenv(progression.EnvChristmasEvent, "on")
	t.Setenv(progression.EnvChristmasEventMode, "full")
	t.Setenv(progression.EnvChristmasEventWindow, start.Format(time.RFC3339)+"/"+end.Format(time.RFC3339))
	return progression.ChristmasEventFromEnv()
}

/*
================
TestPublicScheduleListsTheChristmasWindow

The Christmas event lists like Halloween: ahead of and inside its
window while on, nothing once it ends or while off (2026-12-06: the
live calendar showed no Christmas entry with the event running).
================
*/
func TestPublicScheduleListsTheChristmasWindow(t *testing.T) {
	start, end := scheduleTestDay, scheduleTestDay.AddDate(0, 0, 14)
	src := scheduleSources{flagWarOff: true, christmas: christmasOn(t, start, end)}
	inside := eventsOfKind(publicSchedule(src, start.Add(time.Hour)), publicstats.ScheduleKindChristmas)
	if len(inside) != 1 || !inside[0].Running || !inside[0].Start.Equal(start) || !inside[0].End.Equal(end) {
		t.Fatalf("inside the window: %+v", inside)
	}
	if past := publicSchedule(src, end); len(past) != 0 {
		t.Fatalf("after the window listed %+v", past)
	}
	t.Setenv(progression.EnvChristmasEvent, "off")
	off := scheduleSources{flagWarOff: true, christmas: progression.ChristmasEventFromEnv()}
	if listed := publicSchedule(off, start.Add(time.Hour)); len(listed) != 0 {
		t.Fatalf("switch off listed %+v", listed)
	}
}

/*
================
TestPublicScheduleListsTheStyriaClash

Daily mode: the sign-up and the match ahead, and a match still running
listed until it ends. Queue mode: one running open-ended row. Off: none.
================
*/
func TestPublicScheduleListsTheStyriaClash(t *testing.T) {
	daily := scheduleSources{flagWarOff: true, styriaOn: true, styria: action.StyriaSettings{StartMinuteOfDay: 20 * 60, MinPerSide: 1}}
	start := scheduleTestDay.Add(20 * time.Hour)
	before := publicSchedule(daily, start.Add(-time.Hour))
	signups, matches := eventsOfKind(before, publicstats.ScheduleKindStyriaClashSignup), eventsOfKind(before, publicstats.ScheduleKindStyriaClash)
	if len(signups) != 1 || len(matches) != 1 || !matches[0].Start.Equal(start) || !signups[0].End.Equal(start) || signups[0].Running {
		t.Fatalf("before the start: sign-ups %+v matches %+v", signups, matches)
	}
	during := eventsOfKind(publicSchedule(daily, start.Add(time.Minute)), publicstats.ScheduleKindStyriaClash)
	if len(during) != 2 || !during[0].Running || !during[0].Start.Equal(start) || !during[1].Start.Equal(start.AddDate(0, 0, 1)) {
		t.Fatalf("during the match: %+v", during)
	}
	queue := daily
	queue.styria.Queue = true
	open := publicSchedule(queue, start)
	if len(open) != 1 || open[0].Kind != publicstats.ScheduleKindStyriaClash || !open[0].Running || !open[0].End.IsZero() {
		t.Fatalf("queue mode: %+v", open)
	}
	off := daily
	off.styriaOn = false
	if listed := publicSchedule(off, start.Add(-time.Hour)); len(listed) != 0 {
		t.Fatalf("switch off listed %+v", listed)
	}
}

/*
================
TestPublicScheduleListsTheDailyFlagWar

Before the start: today's sign-up and match. During sign-up the sign-up
row runs. During the match it is listed as running beside tomorrow's.
================
*/
func TestPublicScheduleListsTheDailyFlagWar(t *testing.T) {
	settings := action.FlagWarSettings{StartMinuteOfDay: 20 * 60, MinPlayers: 2}
	start := scheduleTestDay.Add(20 * time.Hour)
	src := scheduleSources{flagWar: settings}

	events := publicSchedule(src, start.Add(-time.Hour))
	signups, matches := eventsOfKind(events, publicstats.ScheduleKindFlagWarSignup), eventsOfKind(events, publicstats.ScheduleKindFlagWar)
	if len(signups) != 1 || len(matches) != 1 {
		t.Fatalf("an hour before: %+v, want one sign-up and one match", events)
	}
	if !signups[0].Start.Equal(start.Add(-10*time.Minute)) || !signups[0].End.Equal(start) || signups[0].Running {
		t.Fatalf("sign-up row %+v, want 19:50-20:00 not running", signups[0])
	}
	if !matches[0].Start.Equal(start) || !matches[0].End.Equal(start.Add(action.FlagWarMatchLength())) || matches[0].Running {
		t.Fatalf("match row %+v, want 20:00 for one match length, not running", matches[0])
	}

	signups = eventsOfKind(publicSchedule(src, start.Add(-5*time.Minute)), publicstats.ScheduleKindFlagWarSignup)
	if len(signups) != 1 || !signups[0].Running {
		t.Fatalf("five minutes before: sign-up %+v, want running", signups)
	}

	matches = eventsOfKind(publicSchedule(src, start.Add(5*time.Minute)), publicstats.ScheduleKindFlagWar)
	if len(matches) != 2 || !matches[0].Running || !matches[0].Start.Equal(start) || !matches[1].Start.Equal(start.AddDate(0, 0, 1)) {
		t.Fatalf("five minutes in: matches %+v, want today's running and tomorrow's", matches)
	}

	// A start the scheduler cancelled is not a running match (#3706):
	// five minutes in, only tomorrow's match is listed.
	cancelled := scheduleSources{flagWar: settings, flagWarCancelled: func(at time.Time) bool { return at.Equal(start) }}
	matches = eventsOfKind(publicSchedule(cancelled, start.Add(5*time.Minute)), publicstats.ScheduleKindFlagWar)
	if len(matches) != 1 || matches[0].Running || !matches[0].Start.Equal(start.AddDate(0, 0, 1)) {
		t.Fatalf("cancelled start, five minutes in: matches %+v, want only tomorrow's", matches)
	}

	if events := publicSchedule(scheduleSources{flagWarOff: true}, start); len(events) != 0 {
		t.Fatalf("no runtime listed %+v", events)
	}
}

/*
================
TestPublicScheduleListsHalloweenOnlyWhileItIsOnAndAhead

An off switch or a past window lists nothing; an upcoming window is
listed, and runs inside it.
================
*/
func TestPublicScheduleListsHalloweenOnlyWhileItIsOnAndAhead(t *testing.T) {
	start, end := scheduleTestDay, scheduleTestDay.AddDate(0, 0, 7)
	event := halloweenOn(t, start, end)

	ahead := eventsOfKind(publicSchedule(scheduleSources{flagWarOff: true, halloween: event}, start.Add(-time.Hour)), publicstats.ScheduleKindHalloween)
	if len(ahead) != 1 || ahead[0].Running || !ahead[0].Start.Equal(start) || !ahead[0].End.Equal(end) {
		t.Fatalf("ahead of the window: %+v", ahead)
	}
	inside := eventsOfKind(publicSchedule(scheduleSources{flagWarOff: true, halloween: event}, start.Add(time.Hour)), publicstats.ScheduleKindHalloween)
	if len(inside) != 1 || !inside[0].Running {
		t.Fatalf("inside the window: %+v", inside)
	}
	if past := publicSchedule(scheduleSources{flagWarOff: true, halloween: event}, end); len(past) != 0 {
		t.Fatalf("after the window listed %+v", past)
	}
	t.Setenv(progression.EnvHalloweenEvent, "off")
	off := progression.HalloweenEventFromEnv()
	if listed := publicSchedule(scheduleSources{flagWarOff: true, halloween: off}, start.Add(time.Hour)); len(listed) != 0 {
		t.Fatalf("switch off listed %+v", listed)
	}
}

/*
================
TestPublicScheduleKindsAllPublish

Every kind the calendar knows comes out of publicSchedule from a source
the running GameWorld wires (the fortress kinds are pinned by the siege
lane's own tests and need a loaded lane). Adding a kind constant without
a source fails here.
================
*/
func TestPublicScheduleKindsAllPublish(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "maintenance-gate.json")
	t.Setenv(agentapi.EnvMaintenanceGate, gate)
	if err := os.WriteFile(gate, []byte(`{"accounts":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	now := scheduleTestDay.Add(time.Hour)
	src := scheduleSources{halloween: halloweenOn(t, scheduleTestDay, scheduleTestDay.AddDate(0, 0, 7)),
		christmas: christmasOn(t, scheduleTestDay, scheduleTestDay.AddDate(0, 0, 7)),
		styriaOn:  true, eventBot: eventBotFixture(t)}
	seen := map[string]bool{}
	for _, event := range publicSchedule(src, now) {
		seen[event.Kind] = true
	}
	for _, kind := range []string{publicstats.ScheduleKindMaintenance, publicstats.ScheduleKindFlagWarSignup, publicstats.ScheduleKindFlagWar, publicstats.ScheduleKindHalloween, publicstats.ScheduleKindEventBot,
		publicstats.ScheduleKindChristmas, publicstats.ScheduleKindStyriaClashSignup, publicstats.ScheduleKindStyriaClash} {
		if !seen[kind] {
			t.Errorf("kind %q is never published", kind)
		}
	}
	for _, names := range publicWindowEvents {
		if names.kind != publicstats.ScheduleKindFortress && names.kind != publicstats.ScheduleKindFortressRegistration {
			t.Errorf("fortress window kind %q has no calendar constant", names.kind)
		}
	}
}

/*
================
eventBotFixture

An enabled host over one daily raffle row.
================
*/
func eventBotFixture(t *testing.T) *eventbot.Host {
	t.Helper()
	schedule, err := eventbot.ParseSchedule("19:30 raffle rounds=2 round=1m reward=ITEM_Xx10 title=Evening Raffle", nil)
	if err != nil {
		t.Fatal(err)
	}
	return eventbot.New(true, schedule, eventbot.Dependencies{})
}

/*
================
TestPublicScheduleEventBotRows

The host's rows reach the feed while it runs (live-or-next per row,
titled from the file); a disabled host lists nothing.
================
*/
func TestPublicScheduleEventBotRows(t *testing.T) {
	now := scheduleTestDay.Add(12 * time.Hour)
	rows := eventsOfKind(publicSchedule(scheduleSources{flagWarOff: true, eventBot: eventBotFixture(t)}, now),
		publicstats.ScheduleKindEventBot)
	if len(rows) != 1 || rows[0].Title != "EventBot: Evening Raffle" || rows[0].Running {
		t.Fatalf("rows = %+v", rows)
	}
	disabled := eventsOfKind(publicSchedule(scheduleSources{flagWarOff: true,
		eventBot: eventbot.New(false, eventbot.Schedule{}, eventbot.Dependencies{})}, now),
		publicstats.ScheduleKindEventBot)
	if len(disabled) != 0 {
		t.Fatalf("disabled host listed %+v", disabled)
	}
}
