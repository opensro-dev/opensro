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
	"strings"
	"testing"
	"time"

	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/eventbot"
	"opensro.online/server/internal/game/world/battlearena"
)

// weekRows is how often a daily event is listed: its next occurrence and
// the calendar week's six later days.
const weekRows = scheduleWeekRepeats + 1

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
	if len(signups) != weekRows || len(matches) != weekRows || !matches[0].Start.Equal(start) || !signups[0].End.Equal(start) || signups[0].Running {
		t.Fatalf("before the start: sign-ups %+v matches %+v", signups, matches)
	}
	if last := matches[weekRows-1]; !last.Start.Equal(start.AddDate(0, 0, weekRows-1)) || last.Running {
		t.Fatalf("the week's last match %+v, want six days after the next, not running", last)
	}
	during := eventsOfKind(publicSchedule(daily, start.Add(time.Minute)), publicstats.ScheduleKindStyriaClash)
	if len(during) != weekRows+1 || !during[0].Running || !during[0].Start.Equal(start) || !during[1].Start.Equal(start.AddDate(0, 0, 1)) {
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
	settings := action.FlagWarSettings{StartMinutes: []int{20 * 60}, MinPlayers: 2}
	start := scheduleTestDay.Add(20 * time.Hour)
	src := scheduleSources{flagWar: settings}

	events := publicSchedule(src, start.Add(-time.Hour))
	signups, matches := eventsOfKind(events, publicstats.ScheduleKindFlagWarSignup), eventsOfKind(events, publicstats.ScheduleKindFlagWar)
	if len(signups) != weekRows || len(matches) != weekRows {
		t.Fatalf("an hour before: %+v, want a sign-up and a match on each day of the week", events)
	}
	for day, match := range matches {
		if !match.Start.Equal(start.AddDate(0, 0, day)) || !signups[day].End.Equal(match.Start) || (day > 0 && match.Running) {
			t.Fatalf("day %d: sign-up %+v match %+v", day, signups[day], match)
		}
	}
	if !signups[0].Start.Equal(start.Add(-10*time.Minute)) || !signups[0].End.Equal(start) || signups[0].Running {
		t.Fatalf("sign-up row %+v, want 19:50-20:00 not running", signups[0])
	}
	if !matches[0].Start.Equal(start) || !matches[0].End.Equal(start.Add(action.FlagWarMatchLength())) || matches[0].Running {
		t.Fatalf("match row %+v, want 20:00 for one match length, not running", matches[0])
	}

	signups = eventsOfKind(publicSchedule(src, start.Add(-5*time.Minute)), publicstats.ScheduleKindFlagWarSignup)
	if len(signups) != weekRows || !signups[0].Running || signups[1].Running {
		t.Fatalf("five minutes before: sign-up %+v, want running", signups)
	}

	matches = eventsOfKind(publicSchedule(src, start.Add(5*time.Minute)), publicstats.ScheduleKindFlagWar)
	if len(matches) != weekRows+1 || !matches[0].Running || !matches[0].Start.Equal(start) || !matches[1].Start.Equal(start.AddDate(0, 0, 1)) {
		t.Fatalf("five minutes in: matches %+v, want today's running and tomorrow's", matches)
	}

	// A start the scheduler cancelled is not a running match (#3706):
	// five minutes in, only tomorrow's match is listed.
	cancelled := scheduleSources{flagWar: settings, flagWarCancelled: func(at time.Time) bool { return at.Equal(start) }}
	matches = eventsOfKind(publicSchedule(cancelled, start.Add(5*time.Minute)), publicstats.ScheduleKindFlagWar)
	if len(matches) != weekRows || matches[0].Running || !matches[0].Start.Equal(start.AddDate(0, 0, 1)) {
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
		styriaOn:  true, eventBot: eventBotFixture(t), arena: battlearena.DefaultSlots, arenaOn: true}
	src.caravan = &jobWar{setup: jobWarSetup{loc: time.FixedZone("test", 2*60*60)}}
	src.caravan.lib.cfg.Schedule = []jobwar.Slot{{At: 4 * time.Hour, Route: "road"}}
	if rows := eventsOfKind(publicSchedule(src, now), publicstats.ScheduleKindCaravan); len(rows) != 0 {
		t.Fatalf("published an unavailable route: %v", rows)
	}
	src.caravan.lib.routes = map[string][]jobwar.Waypoint{"road": {{}, {}}}
	rows := eventsOfKind(publicSchedule(src, now), publicstats.ScheduleKindCaravan)
	if len(rows) != 1 || !rows[0].Start.Equal(now.Add(time.Hour)) || !rows[0].End.IsZero() {
		t.Fatalf("next departure in scheduler time: %v", rows)
	}
	seen := map[string]bool{}
	for _, event := range publicSchedule(src, now) {
		seen[event.Kind] = true
	}
	for _, kind := range []string{publicstats.ScheduleKindMaintenance, publicstats.ScheduleKindFlagWarSignup, publicstats.ScheduleKindFlagWar, publicstats.ScheduleKindHalloween, publicstats.ScheduleKindEventBot,
		publicstats.ScheduleKindChristmas, publicstats.ScheduleKindStyriaClashSignup, publicstats.ScheduleKindStyriaClash,
		publicstats.ScheduleKindBattleArenaSignup, publicstats.ScheduleKindCaravan} {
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

/*
================
TestPublicScheduleListsEachDailyFlagWarWindow

Two daily starts list a sign-up and a match for each, every day of the
week; the morning match runs beside the evening's sign-up row.
================
*/
func TestPublicScheduleListsEachDailyFlagWarWindow(t *testing.T) {
	src := scheduleSources{flagWar: action.FlagWarSettings{StartMinutes: []int{8 * 60, 20 * 60}, MinPlayers: 2}}
	morning := scheduleTestDay.Add(8 * time.Hour)

	events := publicSchedule(src, morning.Add(5*time.Minute))
	matches := eventsOfKind(events, publicstats.ScheduleKindFlagWar)
	if signups := eventsOfKind(events, publicstats.ScheduleKindFlagWarSignup); len(signups) != 2*weekRows {
		t.Fatalf("%d sign-up rows, want two a day for the week: %+v", len(signups), signups)
	}
	var running, evenings int
	for _, match := range matches {
		if match.Running && match.Start.Equal(morning) {
			running++
		}
		if match.Start.Hour() == 20 {
			evenings++
		}
	}
	if running != 1 || evenings != weekRows {
		t.Fatalf("matches %+v: want the morning one running and an evening one every day", matches)
	}
}

/*
================
TestFlagWarHourlyListsOneRowAndTheNextMatch

An hourly Capture the Flag lists one all-day row, the match still
running from the hour, and the next sign-up and match: never 48 rows.
================
*/
func TestFlagWarHourlyListsOneRowAndTheNextMatch(t *testing.T) {
	t.Setenv(action.EnvFlagWarStartUTC, "hourly")
	settings, err := action.FlagWarSettingsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 11, 13, 5, 0, 0, time.UTC)
	events := flagWarEvents(settings, nil, now)
	if len(events) != 4 {
		t.Fatalf("events = %d, want the all-day row, the running match, the sign-up and the next match: %+v", len(events), events)
	}
	running, signup, next := events[1], events[2], events[3]
	if !events[0].Running || !events[0].End.IsZero() {
		t.Fatalf("all-day row = %+v", events[0])
	}
	if !running.Running || !running.Start.Equal(time.Date(2026, 12, 11, 13, 0, 0, 0, time.UTC)) {
		t.Fatalf("running match = %+v", running)
	}
	if signup.Kind != publicstats.ScheduleKindFlagWarSignup || !signup.Start.Equal(time.Date(2026, 12, 11, 13, 50, 0, 0, time.UTC)) {
		t.Fatalf("sign-up = %+v", signup)
	}
	if !next.Start.Equal(time.Date(2026, 12, 11, 14, 0, 0, 0, time.UTC)) {
		t.Fatalf("next match = %+v", next)
	}
}

/*
================
TestPublicScheduleListsTheArenaWindowsOfTheNextDay

Every Battle Arena window opens once in the next day: the one open now
runs, each names its mode and rules, and a switched-off arena lists none.
================
*/
func TestPublicScheduleListsTheArenaWindowsOfTheNextDay(t *testing.T) {
	now := scheduleTestDay.Add(20*time.Minute + 5*time.Minute)
	src := scheduleSources{flagWarOff: true, arena: battlearena.DefaultSlots, arenaOn: true}
	windows := eventsOfKind(publicSchedule(src, now), publicstats.ScheduleKindBattleArenaSignup)
	if len(windows) != len(battlearena.DefaultSlots) {
		t.Fatalf("%d windows, want %d", len(windows), len(battlearena.DefaultSlots))
	}
	first := windows[0]
	if !first.Running || first.Title != "Battle Arena sign-up (Party, Flag)" || first.End.Sub(first.Start) != battlearena.ParticipationWindow {
		t.Fatalf("first window = %+v, want the running 00:20 party flag sign-up", first)
	}
	if windows[1].Running {
		t.Fatalf("second window %+v runs before it opens", windows[1])
	}
	src.arenaOn = false
	if off := eventsOfKind(publicSchedule(src, now), publicstats.ScheduleKindBattleArenaSignup); len(off) != 0 {
		t.Fatalf("switched off: %d windows", len(off))
	}
}

func TestFlagWarPublicRulesFollowFieldRegistration(t *testing.T) {
	settings := action.DefaultFlagWarSettings()
	for _, calls := range []bool{false, true} {
		schedule := flagWarScheduleNow(settings, calls)
		readiness := flagWarReadinessNow(settings.MinPlayers, calls)
		if strings.Contains(schedule, "All or Event chat") != calls || strings.Contains(readiness, "in the field") != calls {
			t.Fatalf("calls=%v: %s %s", calls, schedule, readiness)
		}
		if !strings.Contains(schedule, "Event So-Ok") || !strings.Contains(readiness, "Dismount") {
			t.Fatalf("missing signup or readiness conditions: %s %s", schedule, readiness)
		}
	}
}
