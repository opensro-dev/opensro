/*
===========================================================================

flagwar.go - Capture the Flag: registration and the daily schedule

Native ownership is split: the ShardManager keeps the registration
queue and the clock, each GameServer keeps a mirror list and answers
its own players. This port runs one GameWorld for the shard, so the
action runtime owns the queue, the clock and the answers in one place.

The registration host is the town event NPC NPC_CH_EVENT_KISAENG1
(the "Event So-Ok" of the standby texts): the 0xB45A select answer
carries the event byte only for it and only while the event is active
(the reference server's event writer) - 1 offers the join
row, 2 the cancel row for a character already in the queue. The talk
row's click sends the empty 0x7753, which toggles registration; the
answer is the [0xFF, 0x00] join-result notice (the client picks the
success/cancel text from its own row state), [0xFF, 0x05] below level
20 and [0xFF, 0x15] when the event cannot be entered.

The schedule is one match a day at a fixed UTC time (owner,
2026-10-24): sign-up opens ten minutes before the start and the
standby notices fire at -10/-5/-1 minutes to every online player.
SRO_FLAGWAR_START_UTC moves the start (default 20:00); a comma list
of times runs a match at each (port-only, custom: wave 1 "Earn, Don't
Buy" asks for 08:00,20:00, so both halves of the world get one; the
owner moved it to every hour on 2026-12-11, SRO_FLAGWAR_START_UTC=hourly), and
SRO_FLAGWAR_MIN_PLAYERS the human minimum (default 4); a start with
fewer registrants cancels with the native game-cancel notice, whose
text is exactly that the required number was not met. With enough
registrants the match owner takes the queue in sign-up order through
FlagWarMatchStart (flagwar_match.go), which builds the arena and runs
the match.

===========================================================================
*/

package action

import (
	"fmt"
	"os"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// EnvFlagWarStartUTC moves the daily Capture the Flag start ("HH:MM", UTC);
// a comma list ("08:00,20:00") runs a match at each time, and "hourly" one
// on every hour (port-only, owner 2026-12-10).
const EnvFlagWarStartUTC = "SRO_FLAGWAR_START_UTC"

// flagWarHourly is the SRO_FLAGWAR_START_UTC value that starts a match on
// every UTC hour, its sign-up at ten to.
const flagWarHourly = "hourly"
const flagWarEdgeMs = int64(time.Minute / time.Millisecond)

// EnvFlagWarMinPlayers sets the smallest house that starts a match.
const EnvFlagWarMinPlayers = "SRO_FLAGWAR_MIN_PLAYERS"

// Optional CTF rules are independent and disabled by default.
const EnvFlagWarAI = "SRO_FLAGWAR_AI"
const EnvFlagWarKillTrophies = "SRO_FLAGWAR_KILL_TROPHIES"
const EnvFlagWarTrophyExchange = "SRO_FLAGWAR_TROPHY_EXCHANGE"
const EnvFlagWarResultCards = "SRO_FLAGWAR_RESULT_CARDS"

// Port-only, custom. Exact pairs can practice below the normal minimum.
const EnvFlagWarPractice = "SRO_BETA_CTF_PRACTICE"

const (
	// flagWarDefaultStartMinute is 20:00 UTC in minutes of day.
	flagWarDefaultStartMinute = 20 * 60
	// flagWarDefaultMinPlayers is the default number of human signups.
	flagWarDefaultMinPlayers = 4
	// flagWarMinPlayersFloor: a single human can start with AI teammates.
	flagWarMinPlayersFloor = 1
	// flagWarMinPlayersCeiling is world 29's catalog PlayerLimit (16):
	// a larger minimum could never start a match.
	flagWarMinPlayersCeiling = 16
	// flagWarSignupMinutes is the native sign-up window before a start.
	flagWarSignupMinutes = 10
	// flagWarSecondCallMinutes is the middle standby notice (native
	// FlagWarStandby5), five minutes before the start.
	flagWarSecondCallMinutes = 5
	// flagWarStartGapMinutes is the least time between two daily starts:
	// one start's sign-up opens only after the match before it ended, so
	// one queue and one running match are all the event ever holds.
	flagWarStartGapMinutes = flagWarSignupMinutes + int(flagWarMatchDurationMs/60_000)
	// flagWarStartSeparator splits the times of SRO_FLAGWAR_START_UTC.
	flagWarStartSeparator = ","
	minutesPerHour        = 60
	minutesPerDay         = 24 * minutesPerHour
	// flagWarLevelMinimum is the native registration gate (the reference server's register check).
	flagWarLevelMinimum = 20
	// flagWarRegistrationNPC is the codename the select byte is gated
	// on (a substring test natively).
	flagWarRegistrationNPC = "NPC_CH_EVENT_KISAENG1"
)

/*
================
FlagWarSettings

The Capture the Flag schedule: the daily starts as UTC minutes of day,
in order, and the smallest registered house that starts a match. The
zero value is the native default (20:00 UTC, four humans).
================
*/
type FlagWarSettings struct {
	AI, KillTrophies, TrophyExchange, ResultCards bool
	Practice                                      bool
	StartMinutes                                  []int
	MinPlayers                                    int
	// Hourly is set when the starts are every hour ("hourly"), so the
	// calendar lists one all-day row instead of 24 matches a day.
	Hourly bool
}

/*
================
DefaultFlagWarSettings

DefaultFlagWarSettings is the schedule with no environment override.
================
*/
func DefaultFlagWarSettings() FlagWarSettings {
	return FlagWarSettings{StartMinutes: []int{flagWarDefaultStartMinute}, MinPlayers: flagWarDefaultMinPlayers}
}

/*
================
FlagWarSettingsFromEnv

Composition reads this once. An invalid value refuses startup instead
of silently moving a daily event.
================
*/
func FlagWarSettingsFromEnv() (FlagWarSettings, error) {
	settings := DefaultFlagWarSettings()
	settings.AI = transportSwitch(EnvFlagWarAI)
	settings.KillTrophies = transportSwitch(EnvFlagWarKillTrophies)
	settings.TrophyExchange = transportSwitch(EnvFlagWarTrophyExchange)
	settings.ResultCards = transportSwitch(EnvFlagWarResultCards)
	settings.Practice = transportSwitch(EnvFlagWarPractice)
	value := strings.TrimSpace(os.Getenv(EnvFlagWarStartUTC))
	if strings.EqualFold(value, flagWarHourly) {
		settings.StartMinutes, settings.Hourly = flagWarHourlyStarts(), true
		value = ""
	}
	if value != "" {
		starts, err := flagWarStartMinutes(value)
		if err != nil {
			return FlagWarSettings{}, err
		}
		settings.StartMinutes = starts
	}
	if value := strings.TrimSpace(os.Getenv(EnvFlagWarMinPlayers)); value != "" {
		minimum, err := strconv.Atoi(value)
		if err != nil || minimum < flagWarMinPlayersFloor || minimum > flagWarMinPlayersCeiling {
			return FlagWarSettings{}, fmt.Errorf("%s must be a player count between %d and %d, got %q",
				EnvFlagWarMinPlayers, flagWarMinPlayersFloor, flagWarMinPlayersCeiling, value)
		}
		if minimum == 1 && !settings.AI {
			return FlagWarSettings{}, fmt.Errorf("%s=1 requires %s", EnvFlagWarMinPlayers, EnvFlagWarAI)
		}
		settings.MinPlayers = minimum
	}
	return settings, nil
}

/*
================
flagWarHourlyStarts

Every hour of the UTC day, on the hour. An hour holds a sign-up and a
match (flagWarStartGapMinutes), so the starts never overlap.
================
*/
func flagWarHourlyStarts() []int {
	starts := make([]int, 0, minutesPerDay/minutesPerHour)
	for minute := 0; minute < minutesPerDay; minute += minutesPerHour {
		starts = append(starts, minute)
	}
	return starts
}

/*
================
flagWarStartMinutes

The times of SRO_FLAGWAR_START_UTC as UTC minutes of day, in order.
Each is HH:MM; two starts closer than flagWarStartGapMinutes, across
midnight too, are refused, as is a repeated time.
================
*/
func flagWarStartMinutes(value string) ([]int, error) {
	var starts []int
	for _, field := range strings.Split(value, flagWarStartSeparator) {
		minute, err := flagWarMinuteOfDay(strings.TrimSpace(field))
		if err != nil {
			return nil, fmt.Errorf("%s must be HH:MM in UTC, or a comma list of them, got %q", EnvFlagWarStartUTC, value)
		}
		starts = append(starts, minute)
	}
	slices.Sort(starts)
	for i, start := range starts {
		next := starts[(i+1)%len(starts)]
		if gap := (next - start + minutesPerDay) % minutesPerDay; len(starts) > 1 && gap < flagWarStartGapMinutes {
			return nil, fmt.Errorf("%s=%q: starts must be at least %d minutes apart, a sign-up and a match",
				EnvFlagWarStartUTC, value, flagWarStartGapMinutes)
		}
	}
	return starts, nil
}

/*
================
flagWarMinuteOfDay

One HH:MM as a minute of the UTC day.
================
*/
func flagWarMinuteOfDay(text string) (int, error) {
	parts := strings.Split(text, ":")
	if len(parts) != 2 {
		return 0, fmt.Errorf("not HH:MM: %q", text)
	}
	hour, hourErr := strconv.Atoi(parts[0])
	minute, minuteErr := strconv.Atoi(parts[1])
	if hourErr != nil || minuteErr != nil || hour < 0 || hour >= minutesPerDay/minutesPerHour || minute < 0 || minute >= minutesPerHour {
		return 0, fmt.Errorf("not HH:MM: %q", text)
	}
	return hour*minutesPerHour + minute, nil
}

/*
================
normalized

A zero settings field (an unwired runtime) still schedules the native
default rather than a midnight four-o-clock accident.
================
*/
func (s FlagWarSettings) normalized() FlagWarSettings {
	if s.MinPlayers == 0 {
		s.MinPlayers = flagWarDefaultMinPlayers
	}
	if len(s.StartMinutes) == 0 {
		s.StartMinutes = []int{flagWarDefaultStartMinute}
	}
	return s
}

/*
================
EachStart

One single-start schedule per daily start, in order, for the public
calendar, which lists each start's sign-up and match on its own.
================
*/
func (s FlagWarSettings) EachStart() []FlagWarSettings {
	s = s.normalized()
	out := make([]FlagWarSettings, 0, len(s.StartMinutes))
	for _, minute := range s.StartMinutes {
		one := s
		one.StartMinutes = []int{minute}
		one.Hourly = false
		out = append(out, one)
	}
	return out
}

/*
================
startsOn

The start instants of the UTC day that contains now, in order.
================
*/
func (s FlagWarSettings) startsOn(now time.Time) []time.Time {
	now = now.UTC()
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	out := make([]time.Time, 0, len(s.StartMinutes))
	for _, minute := range s.StartMinutes {
		out = append(out, day.Add(time.Duration(minute)*time.Minute))
	}
	return out
}

/*
================
NextMatch

The next match the scheduler runs, as the public schedule shows it:
sign-up opens flagWarSignupMinutes before the start. The first of
today's starts still ahead, else tomorrow's first.
================
*/
func (s FlagWarSettings) NextMatch(now time.Time) (signupAt, startsAt time.Time) {
	s = s.normalized()
	today := s.startsOn(now)
	startsAt = today[0].AddDate(0, 0, 1)
	for _, start := range today {
		if now.Before(start) {
			startsAt = start
			break
		}
	}
	return startsAt.Add(-flagWarSignupMinutes * time.Minute), startsAt
}

/*
================
StartTimes

The daily starts as "HH:MM" for the rules page and the boot log.
================
*/
func (s FlagWarSettings) StartTimes() []string {
	s = s.normalized()
	out := make([]string, 0, len(s.StartMinutes))
	for _, minute := range s.StartMinutes {
		out = append(out, fmt.Sprintf("%02d:%02d", minute/minutesPerHour, minute%minutesPerHour))
	}
	return out
}

/*
================
FlagWarMatchLength

How long one match runs (flagWarMatchDurationMs), for the public calendar.
================
*/
func FlagWarMatchLength() time.Duration {
	return time.Duration(flagWarMatchDurationMs) * time.Millisecond
}

/*
================
nearStarts

Each daily start yesterday, today and tomorrow, in time order. A start
in the first minutes after midnight UTC has its sign-up and standby
notices on the day before, so every check looks at tomorrow's too; a
tick that stalls across midnight right after a late start (23:59)
resumes on the next UTC day, and only yesterday's start names the edge
it still owes (#3706). Starts are at least flagWarStartGapMinutes
apart, so their edges never interleave.
================
*/
func (s FlagWarSettings) nearStarts(now time.Time) []time.Time {
	today := s.startsOn(now)
	out := make([]time.Time, 0, 3*len(today))
	for _, dayOffset := range []int{-1, 0, 1} {
		for _, start := range today {
			out = append(out, start.AddDate(0, 0, dayOffset))
		}
	}
	return out
}

/*
================
signupOpen

Sign-up is open in the ten minutes before a start, even when those
minutes fall on the day before it (a start before 00:10 UTC).
================
*/
func (s FlagWarSettings) signupOpen(now time.Time) bool {
	for _, start := range s.nearStarts(now) {
		if !now.Before(start.Add(-flagWarSignupMinutes*time.Minute)) && now.Before(start) {
			return true
		}
	}
	return false
}

/*
================
FlagWarRegistrant

One queued registration, in sign-up order. The match owner consumes
these at the start instant: Division and CharacterID route its
teleports and notices, Gid names the player entity.
================
*/
type FlagWarRegistrant struct {
	account     string
	Division    string
	CharacterID int64
	Name        string
	Gid         uint32
	Seq         int64
}

/*
================
flagWarEvent

The registration queue and the scheduler's last tick. Process-local,
like the native GameServer mirror list: a restart forgets the queue,
which a daily event tolerates (sign-up reopens every day).
================
*/
type flagWarEvent struct {
	mu          sync.Mutex
	registrants map[string]FlagWarRegistrant
	seq         int64
	lastTickMs  int64
	ticked      bool
	// cancelledStartMs is the latest start instant that resolved without
	// a match (too few registrants, or no match owner): the public
	// schedule must not list it as running (#3706).
	cancelledStartMs int64
}

/*
================
flagWarKey
================
*/
func flagWarKey(divisionID, characterName string) string {
	return divisionID + "\x00" + strings.ToLower(characterName)
}

/*
================
flagWarSettings

The runtime's schedule, defaulted when unwired.
================
*/
func (rt *Runtime) flagWarSettings() FlagWarSettings {
	return rt.FlagWar.normalized()
}

/*
================
flagWarCanEnter

The common entry checks used by both arenas. Flag War additionally
checks town, trade, job suit and operation mask in flagWarReady.
================
*/
func (rt *Runtime) flagWarCanEnter(character *enterworld.Character) bool {
	return flagWarFieldReady(character) && !rt.inFreeBattle(character)
}

/*
================
flagWarFieldReady

The entry admission without its free-battle test: alive, in the open
world, not riding. A ranked duel's spectator may wear a free-battle
cape (pvpduel_queue.go pvpDuelOccupied); every other caller goes through
flagWarCanEnter.
================
*/
func flagWarFieldReady(character *enterworld.Character) bool {
	if character == nil || !enterworld.CharacterAlive(character) {
		return false
	}
	if domain.CharacterWorldInstance(character) != domain.DefaultWorldInstance {
		return false
	}
	return character.MountedCOS() == nil
}

/*
================
HandleFlagWarRegister

HandleFlagWarRegister answers the empty C->S 0x7753: it toggles the
bound character's registration while sign-up is open. A queued
character cancels first, ungated, exactly as the native register
body orders it; on the join path below the native level gate the
answer is [0xFF, 0x05]; outside the window, or for a character the
entry admission refuses (dead, mounted, in a free battle, inside an
instanced world), [0xFF, 0x15]; a toggle answers [0xFF, 0x00].
================
*/
func (rt *Runtime) HandleFlagWarRegister(divisionID string, character *enterworld.Character, payload []byte) OpResult {
	if character == nil {
		return OpResult{DiagnosticRefusal: "characterNotFound"}
	}
	if len(payload) != 0 {
		return OpResult{DiagnosticRefusal: "flag war register body must be empty"}
	}
	return rt.flagWarRegister(divisionID, character, false)
}

/*
================
flagWarJoin

An event call's link (eventcall.go): the register's join path only. A
character already queued hears so and stays queued, where the toggle
would cancel them.
================
*/
func (rt *Runtime) flagWarJoin(divisionID string, character *enterworld.Character) OpResult {
	return rt.flagWarRegister(divisionID, character, true)
}

/*
================
flagWarRegister

The register's body (HandleFlagWarRegister). joinOnly keeps a queued
character queued. A new registration posts its event call line.
================
*/
func (rt *Runtime) flagWarRegister(divisionID string, character *enterworld.Character, joinOnly bool) OpResult {
	answer := func(subtype uint8) OpResult {
		return OpResult{Frames: []wire.Frame{{
			Opcode:  wire.OpFlagWarEvent,
			Payload: wire.EncodeFlagWarEventSubtype(subtype),
		}}}
	}

	unlock := rt.lockDivision(divisionID)
	defer unlock()

	level := int64(1)
	deletePending, admitted := false, false
	// The admission reads life, mount, equipment and world: record
	// fields the store's writers change under the door, so they are read
	// under it with the level, as the instance test was.
	rt.deps.Read(divisionID, func() {
		deletePending = character.DeletePending
		if character.Level != nil {
			level = *character.Level
		}
		admitted = rt.flagWarReady(divisionID, character)
	})
	if deletePending {
		return OpResult{DiagnosticRefusal: "deletePending"}
	}
	// The scheduler drains under this same lock. A late cancellation must
	// never toggle a drained registration back into the next window.
	event := &rt.flagWar
	event.mu.Lock()
	defer event.mu.Unlock()
	key := flagWarKey(divisionID, character.Name)
	if queued, ok := event.registrants[key]; ok && queued.CharacterID == character.ID {
		if joinOnly {
			return OpResult{Frames: []wire.Frame{wire.NotificationFrame(flagWarCallName + ": you are already registered.")}}
		}
		rt.flagWarToggleLocked(divisionID, character)
		return answer(wire.FlagWarJoinResult)
	}
	if !rt.flagWarSettings().signupOpen(rt.Now()) {
		return answer(wire.FlagWarEnteredError)
	}
	if level < flagWarLevelMinimum {
		return answer(wire.FlagWarLevelError)
	}
	if !admitted {
		return answer(wire.FlagWarEnteredError)
	}
	if rt.flagWarToggleLocked(divisionID, character) {
		rt.callRegistration(divisionID, character.AccountID, character.Name, wire.EventCallFlagWar, 0, flagWarCallName)
	}
	return answer(wire.FlagWarJoinResult)
}

/*
================
flagWarToggleLocked
================
*/
func (rt *Runtime) flagWarToggleLocked(divisionID string, character *enterworld.Character) bool {
	event := &rt.flagWar
	if event.registrants == nil {
		event.registrants = make(map[string]FlagWarRegistrant)
	}
	key := flagWarKey(divisionID, character.Name)
	if current, queued := event.registrants[key]; queued && current.CharacterID == character.ID {
		delete(event.registrants, key)
		return false
	}
	event.seq++
	event.registrants[key] = FlagWarRegistrant{
		Division:    divisionID,
		account:     character.AccountID,
		CharacterID: character.ID,
		Name:        character.Name,
		Gid:         enterworld.ObjectIDForCharacter(character),
		Seq:         event.seq,
	}
	return true
}

/*
================
flagWarRegistered
================
*/
func (rt *Runtime) flagWarRegistered(divisionID string, character *enterworld.Character) bool {
	event := &rt.flagWar
	event.mu.Lock()
	defer event.mu.Unlock()
	row, queued := event.registrants[flagWarKey(divisionID, character.Name)]
	return queued && row.CharacterID == character.ID
}

/*
================
flagWarSelectByte

The 0xB45A event byte for one NPC select answer (the reference server's event writer): zero for
every NPC but the registration host, and for it zero while sign-up is
closed; 1 invites an unregistered character, 2 offers the cancel.
================
*/
func (rt *Runtime) flagWarSelectByte(divisionID string, character *enterworld.Character, npc simulation.NpcDef) uint8 {
	if character == nil || !strings.Contains(npc.Codename, flagWarRegistrationNPC) {
		return 0
	}
	if !rt.flagWarSettings().signupOpen(rt.Now()) {
		return 0
	}
	if rt.flagWarRegistered(divisionID, character) {
		return 2
	}
	return 1
}

/*
================
advanceFlagWar

The scheduler's tick step: the standby notices broadcast to every
online player as their instants pass, and the start instant resolves
the queue. Edges fire on the first tick at or after them, in order,
so a stalled tick announces late rather than never.
================
*/
func (rt *Runtime) advanceFlagWar(nowMs int64) []simulation.DivisionFrames {
	event := &rt.flagWar
	event.mu.Lock()
	if !event.ticked {
		event.ticked = true
		event.lastTickMs = nowMs
	}
	previous := event.lastTickMs
	event.lastTickMs = nowMs
	event.mu.Unlock()

	// All edges land on UTC minute boundaries. A stalled tick still
	// replays every crossed edge, including the previous day's start.
	if previous/flagWarEdgeMs == nowMs/flagWarEdgeMs {
		return nil
	}
	settings := rt.flagWarSettings()
	// Both near starts: a start just after midnight UTC has its notices
	// on the day before (nearStarts).
	var out []simulation.DivisionFrames
	for _, start := range settings.nearStarts(time.UnixMilli(nowMs)) {
		edges := []struct {
			at   time.Time
			fire func() []simulation.DivisionFrames
		}{
			{start.Add(-flagWarSignupMinutes * time.Minute),
				func() []simulation.DivisionFrames {
					return rt.flagWarStandby(wire.FlagWarStandby10, flagWarSignupMinutes)
				}},
			{start.Add(-flagWarSecondCallMinutes * time.Minute),
				func() []simulation.DivisionFrames {
					return rt.flagWarStandby(wire.FlagWarStandby5, flagWarSecondCallMinutes)
				}},
			{start.Add(-time.Minute),
				func() []simulation.DivisionFrames { return rt.flagWarStandby(wire.FlagWarStandby1, 1) }},
			{start, func() []simulation.DivisionFrames { return rt.flagWarStart(settings, start) }},
		}
		for _, edge := range edges {
			if previous < edge.at.UnixMilli() && edge.at.UnixMilli() <= nowMs {
				out = append(out, edge.fire()...)
			}
		}
	}
	return out
}

/*
================
flagWarStandby

A standby notice minutes before the start, and its event call.
================
*/
func (rt *Runtime) flagWarStandby(eventType uint8, minutes int) []simulation.DivisionFrames {
	rt.callFlagWar(minutes)
	return rt.flagWarBroadcast(eventType)
}

/*
================
flagWarBroadcast

One event notice to every division with admitted players.
================
*/
func (rt *Runtime) flagWarBroadcast(eventType uint8) []simulation.DivisionFrames {
	names := rt.admittedDivisionIDs()
	out := make([]simulation.DivisionFrames, 0, len(names))
	for _, division := range names {
		out = append(out, simulation.DivisionFrames{
			DivisionID: division,
			Frames: []simulation.Frame{{
				Opcode:  wire.OpFlagWarEvent,
				Payload: wire.EncodeFlagWarEventType(eventType),
			}},
		})
	}
	return out
}

/*
================
flagWarStart

The start instant: the queue drains in sign-up order. The match
owner, when installed, takes a full house from there; anything else
cancels every registrant with the native game-cancel notice, records
the start as cancelled for the public schedule (FlagWarCancelled), and
the queue clears for the next start.
================
*/
func (rt *Runtime) flagWarStart(settings FlagWarSettings, start time.Time) []simulation.DivisionFrames {
	event := &rt.flagWar
	event.mu.Lock()
	registrants := make([]FlagWarRegistrant, 0, len(event.registrants))
	for _, registrant := range event.registrants {
		registrants = append(registrants, registrant)
	}
	event.registrants = make(map[string]FlagWarRegistrant)
	matched := rt.FlagWarMatchStart != nil && (len(registrants) >= settings.MinPlayers || settings.hasPracticePair(registrants))
	if !matched {
		event.cancelledStartMs = start.UnixMilli()
	}
	event.mu.Unlock()
	sort.Slice(registrants, func(i, j int) bool { return registrants[i].Seq < registrants[j].Seq })

	if !matched {
		if len(registrants) >= settings.MinPlayers {
			return flagWarUnavailable(registrants, settings.MinPlayers)
		}
		logFlagWarStart("insufficient_signups", len(registrants), 0, settings.MinPlayers)
		return flagWarCancelFrames(registrants)
	}
	out := rt.FlagWarMatchStart(registrants)
	// Every unseated registrant receives one result. If no one entered in
	// any division, the public schedule must not show a live match.
	if len(out) == len(registrants) {
		event.mu.Lock()
		event.cancelledStartMs = start.UnixMilli()
		event.mu.Unlock()
	}
	return out
}

/*
================
FlagWarCancelled

Whether the match that starts at start was cancelled at its start
instant, for the public schedule: a cancelled match is not listed as
running (#3706). Only the latest cancelled start is kept, which is all
the schedule asks about (the match that would still be running).
================
*/
func (rt *Runtime) FlagWarCancelled(start time.Time) bool {
	event := &rt.flagWar
	event.mu.Lock()
	defer event.mu.Unlock()
	return event.cancelledStartMs != 0 && event.cancelledStartMs == start.UnixMilli()
}
