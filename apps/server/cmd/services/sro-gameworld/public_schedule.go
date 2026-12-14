/*
===========================================================================

public_schedule.go - the events the public schedule lists (port-only)

P8's calendar: every event the shard runs on a clock. Each scheduler that
starts something players can plan for has a kind (publicstats'
ScheduleKind constants), and publicSchedule asks each of them; a test
fails when a kind is never published, so a new timed event cannot ship
invisible to the site (#3520).

The sources:

  - maintenance, while the release tool's gate file exists (its start is the
    file's time and the end is open);
  - the fortress lane's registration and war windows;
  - Capture the Flag's daily sign-up and match (action.FlagWarSettings),
    on every day of the calendar's week;
  - the Halloween Day window, when its switch is on;
  - the Christmas event's window, when its switch and mode run it;
  - the Styria Clash's daily sign-up and match on every day of the
    week, or its open queue, when its switch is on;
  - the EventBot host's data-file rows, when its switch is on (#3533);
  - the Battle Arena's sign-up windows of the next day, when its switch
    is on (#3910).

Port-only, not native: the original has no public read API.

===========================================================================
*/
package main

import (
	"os"
	"strings"
	"time"

	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/eventbot"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/styria"
)

// scheduleWeekRepeats is how many later days a daily event is listed for
// after its next occurrence: the calendar shows seven server days, today
// first, and the next occurrence is at most a day away.
const scheduleWeekRepeats = 6

// publicWindowEvents names the fortress lane's windows on the calendar.
var publicWindowEvents = map[string]struct{ kind, title string }{
	"AllowSiegeRequest": {publicstats.ScheduleKindFortressRegistration, "Fortress war registration"},
	"SiegeProgressing":  {publicstats.ScheduleKindFortress, "Fortress war"},
}

/*
================
scheduleSources

The schedulers publicSchedule reads. A nil siege lane and zero settings
list nothing for that source (the flag war is the exception: its zero
settings are the native default schedule, as the runtime itself runs).
================
*/
type scheduleSources struct {
	caravan   *jobWar
	siege     *siege.Lane
	flagWar   action.FlagWarSettings
	halloween progression.HalloweenEvent
	christmas progression.ChristmasEvent
	// styria is the Styria Clash schedule; styriaOn its switch
	// (SRO_STYRIA_CLASH), off lists nothing.
	styria   action.StyriaSettings
	styriaOn bool
	// eventBot is the EventBot host; nil or a disabled host lists no
	// chat events (port-only #3533).
	eventBot *eventbot.Host
	// arena is the Battle Arena's daily windows; arenaOn its switch
	// (SRO_BATTLE_ARENA), off lists nothing.
	arena   []battlearena.Slot
	arenaOn bool
	// flagWarOff leaves Capture the Flag out (no action runtime wired).
	flagWarOff bool
	// flagWarCancelled answers whether the match starting at an instant
	// was cancelled at its start (action.Runtime.FlagWarCancelled); nil
	// treats every past start as a match.
	flagWarCancelled func(start time.Time) bool
}

/*
================
scheduleSourcesOf

The running GameWorld's schedulers.
================
*/
func scheduleSourcesOf(game *gameplayPlane) scheduleSources {
	if game == nil || game.items == nil {
		return scheduleSources{flagWarOff: true}
	}
	return scheduleSources{caravan: game.jobWar, siege: game.siege, flagWar: game.items.FlagWar, halloween: game.items.Halloween,
		christmas: game.items.Christmas, styria: game.items.Styria, styriaOn: styria.Enabled(),
		eventBot: game.eventBot, flagWarCancelled: game.items.FlagWarCancelled,
		arena: game.items.BattleArenaSlots, arenaOn: battlearena.Enabled()}
}

/*
================
publicSchedule
================
*/
func publicSchedule(src scheduleSources, now time.Time) []publicstats.ScheduledEvent {
	var events []publicstats.ScheduledEvent
	if path := strings.TrimSpace(os.Getenv(agentapi.EnvMaintenanceGate)); path != "" {
		if info, err := os.Stat(path); err == nil {
			events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindMaintenance, Title: "Maintenance",
				Start: info.ModTime(), Running: true})
		}
	}
	for _, window := range src.siege.Windows(now.UnixMilli()) {
		names, ok := publicWindowEvents[window.Name]
		if !ok {
			continue
		}
		events = append(events, publicstats.ScheduledEvent{Kind: names.kind, Title: names.title, Start: window.Start,
			End: window.End, Running: window.Running})
	}
	if !src.flagWarOff {
		events = append(events, flagWarEvents(src.flagWar, src.flagWarCancelled, now)...)
	}
	if start, end, valid := src.halloween.Window(); src.halloween.Enabled() && valid && now.Before(end) {
		events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindHalloween, Title: "Halloween Day",
			Start: start, End: end, Running: src.halloween.ActiveAt(now)})
	}
	if start, end, valid := src.christmas.Window(); src.christmas.Enabled() && valid && now.Before(end) {
		events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindChristmas, Title: "Christmas event",
			Start: start, End: end, Running: src.christmas.ActiveAt(now)})
	}
	if src.styriaOn {
		events = append(events, styriaEvents(src.styria, now)...)
	}
	if src.caravan != nil {
		// Read the scheduler's validated routes on each request so a
		// reload takes effect. Only the departure has a fixed time.
		lib := src.caravan.library()
		if next, ok := jobwar.NextOccurrence(lib.cfg, now, src.caravan.setup.loc); ok && len(lib.routes[next.Slot.Route]) > 0 {
			events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindCaravan,
				Title: "Behemoth caravan departure", Start: next.Start})
		}
	}
	if src.arenaOn {
		events = append(events, arenaEvents(src.arena, now)...)
	}
	for _, occurrence := range src.eventBot.ScheduledEvents(now) {
		events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindEventBot,
			Title: "EventBot: " + occurrence.Event.DisplayTitle(),
			Start: occurrence.Start, End: occurrence.End, Running: occurrence.Running})
	}
	return events
}

/*
================
flagWarEvents

Each daily start's rows (flagWarStartEvents), in start order.
================
*/
func flagWarEvents(settings action.FlagWarSettings, cancelled func(time.Time) bool, now time.Time) []publicstats.ScheduledEvent {
	if settings.Hourly {
		return flagWarHourlyEvents(settings, cancelled, now)
	}
	var events []publicstats.ScheduledEvent
	for _, start := range settings.EachStart() {
		events = append(events, flagWarStartEvents(start, cancelled, now)...)
	}
	return events
}

/*
================
flagWarHourlyEvents

An hourly schedule (SRO_FLAGWAR_START_UTC=hourly) as one all-day row,
the way the Styria Clash's open queue lists, so the calendar is not 48
rows a day; the match running now and the next sign-up and match keep
their exact times for the countdowns.
================
*/
func flagWarHourlyEvents(settings action.FlagWarSettings, cancelled func(time.Time) bool, now time.Time) []publicstats.ScheduledEvent {
	day := now.UTC().Truncate(24 * time.Hour)
	events := []publicstats.ScheduledEvent{{Kind: publicstats.ScheduleKindFlagWar,
		Title: "Capture the Flag (every hour)", Hourly: true, Start: day, Running: true}}
	length := action.FlagWarMatchLength()
	signupAt, startsAt := settings.NextMatch(now)
	previous := startsAt.Add(-time.Hour)
	if now.Before(previous.Add(length)) && (cancelled == nil || !cancelled(previous)) {
		events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindFlagWar, Title: "Capture the Flag",
			Start: previous, End: previous.Add(length), Running: true})
	}
	return append(events,
		publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindFlagWarSignup, Title: "Capture the Flag sign-up",
			Start: signupAt, End: startsAt, Running: !now.Before(signupAt)},
		publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindFlagWar, Title: "Capture the Flag",
			Start: startsAt, End: startsAt.Add(length)})
}

/*
================
flagWarStartEvents

One daily start's sign-up window and match. A match still running is
listed until it ends; the next sign-up is listed beside it. A start that
the scheduler cancelled (too few registrants) is not a running match, so
it drops off at its start instant rather than showing as running for a
whole match length (#3706).
================
*/
func flagWarStartEvents(settings action.FlagWarSettings, cancelled func(time.Time) bool, now time.Time) []publicstats.ScheduledEvent {
	var events []publicstats.ScheduledEvent
	length := action.FlagWarMatchLength()
	signupAt, startsAt := settings.NextMatch(now)
	previous := startsAt.AddDate(0, 0, -1)
	if now.Before(previous.Add(length)) && (cancelled == nil || !cancelled(previous)) {
		events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindFlagWar, Title: "Capture the Flag",
			Start: previous, End: previous.Add(length), Running: true})
	}
	signup := publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindFlagWarSignup, Title: "Capture the Flag sign-up",
		Start: signupAt, End: startsAt, Running: !now.Before(signupAt)}
	match := publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindFlagWar, Title: "Capture the Flag",
		Start: startsAt, End: startsAt.Add(length)}
	return append(append(events, signup, match), dailyRepeats(signup, match)...)
}

/*
================
styriaEvents

The Styria Clash's sign-up and match in daily mode, the match still
running from today's start listed until it ends. In queue mode there
is no clock: one open-ended running row says applications are taken
now (its start is the UTC day's start, its end open).
================
*/
func styriaEvents(settings action.StyriaSettings, now time.Time) []publicstats.ScheduledEvent {
	if settings.QueueOpen() {
		day := now.UTC().Truncate(24 * time.Hour)
		return []publicstats.ScheduledEvent{{Kind: publicstats.ScheduleKindStyriaClash,
			Title: "Styria Clash (open queue)", Start: day, Running: true}}
	}
	var events []publicstats.ScheduledEvent
	length := action.StyriaMatchLength()
	signupAt, startsAt, _ := settings.NextStart(now)
	previous := startsAt.AddDate(0, 0, -1)
	if now.Before(previous.Add(length)) {
		events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindStyriaClash, Title: "Styria Clash",
			Start: previous, End: previous.Add(length), Running: true})
	}
	signup := publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindStyriaClashSignup, Title: "Styria Clash sign-up",
		Start: signupAt, End: startsAt, Running: !now.Before(signupAt)}
	match := publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindStyriaClash, Title: "Styria Clash",
		Start: startsAt, End: startsAt.Add(length)}
	return append(append(events, signup, match), dailyRepeats(signup, match)...)
}

/*
================
dailyRepeats

A daily event's next sign-up and match again on each following day of
the calendar's week, none running yet. Listed once, a daily event showed
only on the day of its next start, as if it never came back.
================
*/
func dailyRepeats(signup, match publicstats.ScheduledEvent) []publicstats.ScheduledEvent {
	var events []publicstats.ScheduledEvent
	for day := 1; day <= scheduleWeekRepeats; day++ {
		events = append(events, laterDay(signup, day), laterDay(match, day))
	}
	return events
}

/*
================
laterDay

The same event the given number of days later, not running.
================
*/
func laterDay(event publicstats.ScheduledEvent, days int) publicstats.ScheduledEvent {
	event.Start, event.End, event.Running = event.Start.AddDate(0, 0, days), event.End.AddDate(0, 0, days), false
	return event
}

/*
================
arenaEvents

The Battle Arena's sign-up windows of the next day, each titled with its
mode and rules; one open now is running.
================
*/
func arenaEvents(slots []battlearena.Slot, now time.Time) []publicstats.ScheduledEvent {
	var events []publicstats.ScheduledEvent
	for _, window := range battlearena.UpcomingWindows(slots, now) {
		events = append(events, publicstats.ScheduledEvent{Kind: publicstats.ScheduleKindBattleArenaSignup,
			Title: "Battle Arena sign-up (" + window.Slot.Describe() + ")", Start: window.Open, End: window.Close,
			Running: !now.Before(window.Open)})
	}
	return events
}
