/*
===========================================================================

schedule.go - the Battle Arena participation windows and their notices

Port-only, not native. The v1.188 shard database schedules the arena in
daily rows (_Schedule, defines SCHEDULE_DEF_BATTLE_ARENA_*): a mode's
participation opens at :20 for 600 seconds, its match define starts at
:25, and a rule define (MATCH_POINT or MATCH_FLAG) covers the slot. The
v1.188 database and the ISRO-R one carry identical rows, but the hours
are an operator's data, not proven retail, so they are named constants
here and overridable (EnvSchedule). The port reads them in UTC, like the
flag war and the Styria Clash.

The notices around a window are the reference server's relays of the
shard manager's codes (0x34D2): open (2), the "let's participate"
reminder (0xF, repeated every ten minutes while open: the shard
manager's 600,000 ms interval check), the five- and one-minute
alarms before the game begins (0xD, 0xE: the match define starts five
minutes before the window closes, and the game begins as it closes),
and closed (3). The close hands the window's applications to the
matcher (field.go).

===========================================================================
*/
package battlearena

import (
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

// EnvSchedule replaces the daily slots: a comma list of
// "mode@HH:MM=rule[+rule]" (modes random, party, guild, job; rules
// score, flag), in UTC. Empty keeps DefaultSlots.
const EnvSchedule = "SRO_BATTLE_ARENA_SCHEDULE"

// The rule mask a window offers (the manager's word; the client's rule
// window, client 584C60, lists Score for 0x20 and Flag for 0x40).
const (
	MaskScore uint16 = 0x20
	MaskFlag  uint16 = 0x40
)

// ModeNone is the manager's current-mode word with no window open
// (the participation close writes 4).
const ModeNone = 4

// The window shape (the _Schedule rows: participation 600 s; the match
// define five minutes before the close; the shard manager's reminder
// interval of 600,000 ms).
const (
	ParticipationWindow = 10 * time.Minute
	FirstAlarmBefore    = 5 * time.Minute
	LastAlarmBefore     = 1 * time.Minute
	ReminderInterval    = 10 * time.Minute
)

const (
	minutesPerDay = 24 * 60
	minutesPerHr  = 60
)

/*
================
Slot

One daily participation window: the mode it opens for, its opening
minute of the UTC day, and the rules it offers.
================
*/
type Slot struct {
	Mode       int
	OpenMinute int
	RuleMask   uint16
}

// DefaultSlots are the shard database's live participation rows (both
// v1.188 backups agree; a one-day 18:20 random row from 2023-01-28 has
// expired), each with the rule define whose row covers its window. The
// database schedules no guild and no job participation (its 22:30 and
// 23:00 two-hour rows are the Egypt temples', defines 9 and 10);
// EnvSchedule adds them.
var DefaultSlots = []Slot{
	{Mode: ModeParty, OpenMinute: 0*minutesPerHr + 20, RuleMask: MaskFlag},
	{Mode: ModeRandom, OpenMinute: 2*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeRandom, OpenMinute: 3*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeParty, OpenMinute: 3*minutesPerHr + 50, RuleMask: MaskScore},
	{Mode: ModeRandom, OpenMinute: 4*minutesPerHr + 20, RuleMask: MaskFlag},
	{Mode: ModeRandom, OpenMinute: 6*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeRandom, OpenMinute: 8*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeRandom, OpenMinute: 9*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeRandom, OpenMinute: 10*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeRandom, OpenMinute: 11*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeRandom, OpenMinute: 12*minutesPerHr + 20, RuleMask: MaskFlag},
	{Mode: ModeRandom, OpenMinute: 13*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeRandom, OpenMinute: 14*minutesPerHr + 20, RuleMask: MaskScore},
	{Mode: ModeParty, OpenMinute: 20*minutesPerHr + 20, RuleMask: MaskScore},
}

var modeNames = map[string]int{"random": ModeRandom, "party": ModeParty, "guild": ModeGuild, "job": ModeJob}

var ruleMasks = map[string]uint16{"score": MaskScore, "flag": MaskFlag}

// modeTitles names each mode for people (the public schedule).
var modeTitles = map[int]string{ModeRandom: "Random", ModeParty: "Party", ModeGuild: "Guild", ModeJob: "Job"}

/*
================
ParseSchedule

Reads an EnvSchedule value. An empty value is DefaultSlots. Every slot
names a mode, a UTC HH:MM and at least one rule; two windows may not
overlap, because the manager holds one current window (its mode and
mask words).
================
*/
func ParseSchedule(value string) ([]Slot, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return append([]Slot(nil), DefaultSlots...), nil
	}
	var slots []Slot
	for _, part := range strings.Split(value, ",") {
		slot, err := parseSlot(strings.TrimSpace(part))
		if err != nil {
			return nil, fmt.Errorf("%s: %w", EnvSchedule, err)
		}
		slots = append(slots, slot)
	}
	sort.Slice(slots, func(i, j int) bool { return slots[i].OpenMinute < slots[j].OpenMinute })
	window := int(ParticipationWindow / time.Minute)
	for index := range slots {
		next := slots[(index+1)%len(slots)]
		gap := (next.OpenMinute - slots[index].OpenMinute + minutesPerDay) % minutesPerDay
		if len(slots) > 1 && gap < window {
			return nil, fmt.Errorf("%s: the windows at %s and %s overlap", EnvSchedule,
				clock(slots[index].OpenMinute), clock(next.OpenMinute))
		}
	}
	return slots, nil
}

/*
================
ScheduleFromEnv

The schedule the process environment names (EnvSchedule), read once by
composition.
================
*/
func ScheduleFromEnv() ([]Slot, error) {
	return ParseSchedule(os.Getenv(EnvSchedule))
}

/*
================
parseSlot

One "mode@HH:MM=rule[+rule]" entry.
================
*/
func parseSlot(text string) (Slot, error) {
	modePart, rest, found := strings.Cut(text, "@")
	if !found {
		return Slot{}, fmt.Errorf("%q: want mode@HH:MM=rule", text)
	}
	timePart, rulePart, found := strings.Cut(rest, "=")
	if !found {
		return Slot{}, fmt.Errorf("%q: want mode@HH:MM=rule", text)
	}
	mode, known := modeNames[strings.ToLower(strings.TrimSpace(modePart))]
	if !known {
		return Slot{}, fmt.Errorf("%q: unknown mode %q", text, modePart)
	}
	hourText, minuteText, found := strings.Cut(strings.TrimSpace(timePart), ":")
	hour, hourErr := strconv.Atoi(hourText)
	minute, minuteErr := strconv.Atoi(minuteText)
	if !found || hourErr != nil || minuteErr != nil || hour < 0 || hour > 23 || minute < 0 || minute > 59 {
		return Slot{}, fmt.Errorf("%q: the time must be HH:MM in UTC", text)
	}
	var mask uint16
	for _, rule := range strings.Split(rulePart, "+") {
		bit, known := ruleMasks[strings.ToLower(strings.TrimSpace(rule))]
		if !known {
			return Slot{}, fmt.Errorf("%q: unknown rule %q (score or flag)", text, rule)
		}
		mask |= bit
	}
	return Slot{Mode: mode, OpenMinute: hour*minutesPerHr + minute, RuleMask: mask}, nil
}

/*
================
clock
================
*/
func clock(minuteOfDay int) string {
	return fmt.Sprintf("%02d:%02d", minuteOfDay/minutesPerHr, minuteOfDay%minutesPerHr)
}

// The notice a schedule edge sends (the 0x34D2 relay codes).
const (
	NoticeOpen     = 0x02
	NoticeClosed   = 0x03
	NoticeAlarm5   = 0x0D
	NoticeAlarm1   = 0x0E
	NoticeReminder = 0x0F
)

/*
================
Edge

One scheduled notice: its instant, its 0x34D2 code and the window it
belongs to. A NoticeClosed edge is also the window's close.
================
*/
type Edge struct {
	At     time.Time
	Notice uint8
	Slot   Slot
}

/*
================
opensNear

The opening instants of a slot on the UTC days around now: a window
that opens before midnight closes after it, so yesterday's and
tomorrow's openings are in reach too.
================
*/
func opensNear(slot Slot, now time.Time) []time.Time {
	now = now.UTC()
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	opens := make([]time.Time, 0, 3)
	for offset := -1; offset <= 1; offset++ {
		opens = append(opens, day.AddDate(0, 0, offset).Add(time.Duration(slot.OpenMinute)*time.Minute))
	}
	return opens
}

/*
================
windowEdges

Every notice of one window opening at open, in time order.
================
*/
func windowEdges(slot Slot, open time.Time) []Edge {
	closes := open.Add(ParticipationWindow)
	edges := []Edge{{At: open, Notice: NoticeOpen, Slot: slot}}
	for at := open.Add(ReminderInterval); at.Before(closes); at = at.Add(ReminderInterval) {
		edges = append(edges, Edge{At: at, Notice: NoticeReminder, Slot: slot})
	}
	edges = append(edges,
		Edge{At: closes.Add(-FirstAlarmBefore), Notice: NoticeAlarm5, Slot: slot},
		Edge{At: closes.Add(-LastAlarmBefore), Notice: NoticeAlarm1, Slot: slot},
		Edge{At: closes, Notice: NoticeClosed, Slot: slot})
	return edges
}

/*
================
EdgesBetween

The notices whose instants fall in (after, upTo], in time order. The
tick passes its previous and current instants, so an edge fires on the
first tick at or after it and a stalled tick announces late rather
than never.
================
*/
func EdgesBetween(slots []Slot, after, upTo time.Time) []Edge {
	var out []Edge
	for _, slot := range slots {
		for _, open := range opensNear(slot, upTo) {
			for _, edge := range windowEdges(slot, open) {
				if edge.At.After(after) && !edge.At.After(upTo) {
					out = append(out, edge)
				}
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At.Before(out[j].At) })
	return out
}

/*
================
OpenSlot

The window open at now, if any: open from its opening instant up to,
not including, its close.
================
*/
func OpenSlot(slots []Slot, now time.Time) (Slot, bool) {
	for _, slot := range slots {
		for _, open := range opensNear(slot, now) {
			if !now.Before(open) && now.Before(open.Add(ParticipationWindow)) {
				return slot, true
			}
		}
	}
	return Slot{}, false
}

/*
================
ArenaClosesBetween

The windows whose arena close falls in (after, upTo]: the end of the
window's match define, PlayMs after the participation's close (the arm;
worlds.go). It comes whether or not the window fielded anyone.
================
*/
func ArenaClosesBetween(slots []Slot, after, upTo time.Time) []Slot {
	var closing []Slot
	for _, slot := range slots {
		for _, open := range opensNear(slot, upTo) {
			at := open.Add(ParticipationWindow + time.Duration(PlayMs)*time.Millisecond)
			if at.After(after) && !at.After(upTo) {
				closing = append(closing, slot)
				break
			}
		}
	}
	return closing
}

/*
================
Window

One participation window: its slot and its opening and closing instants.
================
*/
type Window struct {
	Slot  Slot
	Open  time.Time
	Close time.Time
}

/*
================
UpcomingWindows

Each slot's next window (the one open at now, else its next opening),
in time order: a day of windows, each once, as the public schedule
lists them (port-only, the original has no public read API).
================
*/
func UpcomingWindows(slots []Slot, now time.Time) []Window {
	out := make([]Window, 0, len(slots))
	for _, slot := range slots {
		out = append(out, nextWindow(slot, now))
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Open.Before(out[j].Open) })
	return out
}

/*
================
nextWindow

A slot's window open at now, else its next one: opensNear runs from
yesterday to tomorrow, so the first that has not closed is it.
================
*/
func nextWindow(slot Slot, now time.Time) Window {
	opens := opensNear(slot, now)
	open := opens[len(opens)-1]
	for _, candidate := range opens {
		if candidate.Add(ParticipationWindow).After(now) {
			open = candidate
			break
		}
	}
	return Window{Slot: slot, Open: open, Close: open.Add(ParticipationWindow)}
}

/*
================
Describe

"Random, Score": the slot's mode and its rules, as the public schedule
names a window.
================
*/
func (slot Slot) Describe() string {
	var rules []string
	if slot.RuleMask&MaskScore != 0 {
		rules = append(rules, "Score")
	}
	if slot.RuleMask&MaskFlag != 0 {
		rules = append(rules, "Flag")
	}
	return modeTitles[slot.Mode] + ", " + strings.Join(rules, " or ")
}
