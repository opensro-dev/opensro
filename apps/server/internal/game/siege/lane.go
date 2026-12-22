/*
===========================================================================

lane.go - the fortress-war lane: schedule edges, periods and the login list

The lane is the ShardManager-and-GameServer pair of the fortress war folded
into one owner. Each tick it evaluates the shard's schedules; on an edge it
does what the server's fortress manager does with that shard subtype
and relays the subtype to every player:

	AllowSiegeRequest  start 0x33 / end 0x34   request period
	AllowSiegeTaxJob   start 0x31 / end 0x32   tax period
	SiegeProgressing   start 2    / end 6      war mode
	AlertSiegeStartAfter30Min            1
	AlertSiegeFinishAfter30/20/10/1Min   3, 4, 5, 9

Every player entering the world receives the fortress list (subtype 0) and
the war's registered guilds (subtype 0x10). The fortress state itself is
the fortress authority's; the lane only drives its periods.

===========================================================================
*/
package siege

import (
	"fmt"
	"slices"
	"sync"
	"time"

	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/simulation"
)

// dungeonQuietBeforeWar is how long before the war the manager's
// dungeon flag falls: the span the AlertSiegeStartAfter30Min notice
// (subtype 1) opens, thirty minutes ahead of the war.
const dungeonQuietBeforeWar = 30 * time.Minute

/*
================
scheduleEdge

What one schedule does on its edges. A zero subtype sends nothing.
================
*/
type scheduleEdge struct {
	name       string
	period     fortress.Period
	start, end uint8
	// bootSkip marks an occurrence a boot inside its window skips
	// whole (the war and its notice): it never turns on here.
	bootSkip bool
	// warAlert marks a finish alert of the war: silent while a
	// boot-skipped war runs out its window (Tick).
	warAlert bool
}

// edgeOrder is the order edges are applied when several land in one tick:
// the periods before the alerts, so an alert reads the period it follows.
var edgeOrder = []scheduleEdge{
	{name: "AllowSiegeRequest", period: fortress.PeriodRequest, start: SubtypeRequestPeriodOpen, end: SubtypeRequestPeriodEnd},
	{name: "AllowSiegeTaxJob", period: fortress.PeriodTax, start: SubtypeTaxPeriodBegin, end: SubtypeTaxPeriodEnd},
	{name: "SiegeProgressing", period: fortress.PeriodWar, start: SubtypeWarBegin, end: SubtypeWarEnd, bootSkip: true},
	{name: "AlertSiegeStartAfter30Min", start: SubtypeWarSoon, bootSkip: true},
	{name: "AlertSiegeFinishAfter30Min", start: SubtypeWarEnds30, warAlert: true},
	{name: "AlertSiegeFinishAfter20Min", start: SubtypeWarEnds20, warAlert: true},
	{name: "AlertSiegeFinishAfter10Min", start: SubtypeWarEnds10, warAlert: true},
	{name: "AlertSiegeFinishAfter1Min", start: SubtypeWarEnds1, warAlert: true},
}

/*
================
LaneConfig
================
*/
type LaneConfig struct {
	Division   string
	Fortresses *fortress.Authority
	Schedules  map[string]Schedule
	Location   *time.Location
	// Holder names a holding guild for the list: its name and crests.
	// Nil sends the guild id alone.
	Holder func(guildID int64) FortressHolder
	// Allied reports whether a guild stands in the holder's union, the
	// defending side of a fortress (WarGuilds). Nil counts nobody allied,
	// so an unwired lane names the holder alone rather than an attacker.
	Allied func(holder, guildID int64) bool
	// GuildIntroduce names a holding guild's About text for the 0x13
	// rows (#3917). Nil names no texts, so an unwired lane sends none.
	GuildIntroduce func(guildID int64) string
	// WarChanged runs after the war period turns on or off, for the
	// fortress worlds' own war phases.
	WarChanged func(nowMs int64, active bool) []simulation.DivisionFrames
	// BootSettle runs once, on the first tick, unless a war this lane
	// began is running: it finishes a fortress still temporarily held
	// (Tick). Nil leaves such a fortress held.
	BootSettle func(nowMs int64) []simulation.DivisionFrames
}

/*
================
Lane
================
*/
type Lane struct {
	config LaneConfig
	mu     sync.Mutex
	active map[string]bool
	// booted records the first tick, which settles a war a crash cut
	// short (Tick).
	booted bool
	// warSkipped marks the war occurrence the boot found already
	// running: skipped, it never begins here, and its alerts and its
	// end stay silent until its window has closed (Tick).
	warSkipped bool
	// lastTickMs is the siege tick's clock, which the list's countdowns
	// are read against (the server's fortress tick refreshes the seconds each tick).
	lastTickMs int64
	// observer hears every edge the schedules reach (firing.go).
	observer func(Firing)
}

/*
================
NewLane

The shipped schedule unless the config names one. Every edge schedule must
exist: a schedule.cfg missing one would silently drop a war phase.
================
*/
func NewLane(config LaneConfig) (*Lane, error) {
	if config.Fortresses == nil || config.Division == "" {
		return nil, fmt.Errorf("siege: lane needs a division and a fortress authority")
	}
	if config.Location == nil {
		config.Location = time.Local
	}
	if config.Schedules == nil {
		parsed, err := ParseSchedules(shippedSchedule, config.Location)
		if err != nil {
			return nil, fmt.Errorf("siege: shipped schedule: %w", err)
		}
		config.Schedules = parsed
	}
	for _, edge := range edgeOrder {
		if _, ok := config.Schedules[edge.name]; !ok {
			return nil, fmt.Errorf("siege: schedule %s is missing", edge.name)
		}
	}
	return &Lane{config: config, active: map[string]bool{}}, nil
}

/*
================
Tick

Applies every schedule edge between the last tick and now. The first
tick opens the request and tax periods late when their windows are
already running, but a war (or its 30-minute notice) found already
running is skipped, never resumed: that occurrence sends nothing and
begins nothing, and the next one runs normally. Booting with a
fortress still temporarily held (a war a crash cut short) finishes
that fortress at once through BootSettle, as the reference server's
post-boot restore settles only the held ones.
================
*/
func (l *Lane) Tick(nowMs int64) []simulation.DivisionFrames {
	// With every fortress switched off (#5322) there is no war to run or
	// announce.
	if l == nil || !l.config.Fortresses.Serves() {
		return nil
	}
	now := time.UnixMilli(nowMs).In(l.config.Location)
	var frames []simulation.Frame
	var warChanged, warActive, bootSettle bool
	l.mu.Lock()
	l.lastTickMs = nowMs
	for _, edge := range edgeOrder {
		running := l.config.Schedules[edge.name].Active(now)
		if running == l.active[edge.name] {
			continue
		}
		l.active[edge.name] = running
		skipped := l.skipped(edge, running)
		l.report(edge.name, running, skipped)
		if skipped {
			continue
		}
		if edge.period != 0 && l.config.Fortresses.SetPeriod(l.config.Division, edge.period, running) &&
			edge.period == fortress.PeriodWar {
			warChanged, warActive = true, running
		}
		subtype := edge.end
		if running {
			subtype = edge.start
		}
		if subtype != 0 {
			frames = append(frames, simulation.Frame{Opcode: OpFortressWarState, Payload: EncodeEdge3887(subtype)})
		}
	}
	if !l.booted {
		l.booted = true
		if !l.warBegun() {
			for _, record := range l.config.Fortresses.Records(l.config.Division) {
				if record.TempGuildID != 0 {
					bootSettle = true
					break
				}
			}
		}
	}
	l.mu.Unlock()
	var out []simulation.DivisionFrames
	if len(frames) > 0 {
		out = append(out, simulation.DivisionFrames{DivisionID: l.config.Division, Frames: frames})
	}
	if warChanged && l.config.WarChanged != nil {
		out = append(out, l.config.WarChanged(nowMs, warActive)...)
	} else if bootSettle && l.config.BootSettle != nil {
		out = append(out, l.config.BootSettle(nowMs)...)
	}
	return out
}

/*
================
skipped

Whether one edge's change stays silent on this tick. The boot tick
silences a war or notice occurrence it finds already running: at
service start the reference schedule manager asks each job whether
it starts late, and the war jobs answer no, so that occurrence never
begins. A war skipped that way keeps its finish alerts and its end
silent until its window has closed; the next occurrence runs
normally. The request and tax periods are never silenced: they open
late.
================
*/
func (l *Lane) skipped(edge scheduleEdge, running bool) bool {
	if edge.period == fortress.PeriodWar {
		if running && !l.booted {
			l.warSkipped = true
		}
		if !l.warSkipped {
			return false
		}
		if !running {
			l.warSkipped = false
		}
		return true
	}
	if !running {
		return false
	}
	if edge.bootSkip && !l.booted {
		return true
	}
	return edge.warAlert && l.warSkipped
}

/*
================
warBegun

Whether the war is running because this lane began it: a boot-skipped
war reads running on its schedule but never began, so a boot inside
its window still settles a temporarily held fortress.
================
*/
func (l *Lane) warBegun() bool {
	return l.active["SiegeProgressing"] && !l.warSkipped
}

/*
================
FortressList

The subtype-0 list for one player: every fortress with its holding guild
(the temporary holder during a war, as the reference server's list row
reads it), the period flags, and the fortress the player's guild owns or
applied to.
================
*/
func (l *Lane) FortressList(guildID int64) []byte {
	records := l.config.Fortresses.Records(l.config.Division)
	rows := make([]FortressRow, 0, len(records))
	var guildFortress uint32
	l.mu.Lock()
	nowMs := l.lastTickMs
	l.mu.Unlock()
	for _, record := range records {
		row := FortressRow{FortressID: record.ID}
		// Slots 41/42 and 44/45: the seconds left of the capture wait and
		// of the stone's countdown, sent while each runs.
		if !record.EntryOpen && record.EntryClosedUntilMs > nowMs {
			row.HasCaptureWait, row.CaptureWait = true, uint32((record.EntryClosedUntilMs-nowMs)/1000)
		}
		if record.CountdownUntilMs > nowMs {
			row.HasEndCountdown, row.EndCountdown = true, uint32((record.CountdownUntilMs-nowMs)/1000)
		}
		if holder := record.Holder(); holder != 0 {
			row.Holder = FortressHolder{GuildID: uint32(holder)}
			if l.config.Holder != nil {
				row.Holder = l.config.Holder(holder)
			}
		}
		rows = append(rows, row)
		_, applied := record.Applicants[guildID]
		if guildID != 0 && (record.GuildID == guildID || applied) {
			guildFortress = record.ID
		}
	}
	return EncodeFortressList3887(rows, uint8(l.config.Fortresses.Periods(l.config.Division)), guildFortress)
}

/*
================
HolderIntroduces

The subtype-0x13 rows (#3917): every fortress this lane holds with the
holder guild's About text, for the world-entry sends. Nil while no
wiring names texts or no holder wrote one, so an unwired lane and an
undiscovered text both stay silent.
================
*/
func (l *Lane) HolderIntroduces() []byte {
	if l.config.GuildIntroduce == nil {
		return nil
	}
	var rows []HolderIntroduceRow
	for _, record := range l.config.Fortresses.Records(l.config.Division) {
		holder := record.Holder()
		if holder == 0 {
			continue
		}
		text := l.config.GuildIntroduce(holder)
		if text == "" {
			continue
		}
		rows = append(rows, HolderIntroduceRow{FortressID: record.ID, Introduce: text})
	}
	if len(rows) == 0 {
		return nil
	}
	return EncodeHolderIntroduces3887(rows)
}

/*
================
WarGuilds

The subtype-0x10 registry for a fortress: the defending side only, the
holder and the applicants standing in its union. The client rates two
guilds inside the set as not attackable, so an attacking applicant
listed here would read as a defender to every client (the reference
server builds the same holder-side set). The holder leads; its allied
applicants follow in id order, so the frame's bytes are steady.
================
*/
func (l *Lane) WarGuilds(record fortress.Record) []byte {
	holder := record.Holder()
	var ids []uint32
	if holder != 0 {
		ids = append(ids, uint32(holder))
	}
	var allies []uint32
	for guild := range record.Applicants {
		if guild != holder && l.defenderAlly(holder, guild) {
			allies = append(allies, uint32(guild))
		}
	}
	slices.Sort(allies)
	return EncodeWarGuildRegistry3887(record.ID, append(ids, allies...))
}

/*
================
defenderAlly

Whether an applicant stands on the holder's side: in its union, by the
lane config's word. No holder or no word counts nobody.
================
*/
func (l *Lane) defenderAlly(holder, guildID int64) bool {
	return holder != 0 && l.config.Allied != nil && l.config.Allied(holder, guildID)
}

/*
================
WarStart

The start of the war running now or next, in shard time (the reference
server stamps it from the shard's war edges).
================
*/
func (l *Lane) WarStart(nowMs int64) time.Time {
	start, _, _ := l.config.Schedules["SiegeProgressing"].Window(time.UnixMilli(nowMs).In(l.config.Location))
	return start
}

/*
================
DungeonAllowed

Whether the Cave of Discipline may be created or entered now: the
manager's dungeon flag stands outside the war's shadow and falls
dungeonQuietBeforeWar before the war begins, rising again at its end
(the war lane's own before-begin and end notices drive the same edges
natively). No scheduled war means the flag always stands.
================
*/
func (l *Lane) DungeonAllowed(nowMs int64) bool {
	if l == nil {
		return true
	}
	now := time.UnixMilli(nowMs).In(l.config.Location)
	start, end, ok := l.config.Schedules["SiegeProgressing"].Window(now)
	if !ok {
		return true
	}
	return now.Before(start.Add(-dungeonQuietBeforeWar)) || !now.Before(end)
}

/*
================
WarDates

The manager shows the previous and current/next war, not a start/end pair
(v1.150 CIF fortress manager controls 0x208 and 0x209). Derive both from
the same schedule that drives the war; no second timetable is maintained.
================
*/
func (l *Lane) WarDates(nowMs int64) (previous, next time.Time) {
	next = l.WarStart(nowMs)
	schedule := l.config.Schedules["SiegeProgressing"]
	before := time.UnixMilli(nowMs).In(l.config.Location)
	if !next.IsZero() {
		before = next.Add(-time.Nanosecond)
	}
	day := time.Date(before.Year(), before.Month(), before.Day(), 0, 0, 0, 0, before.Location())
	for i := 0; i < windowSearchDays; i++ {
		candidate := day.AddDate(0, 0, -i).Add(time.Duration(schedule.StartSecond) * time.Second)
		if !candidate.After(before) && schedule.Active(candidate) {
			return candidate, next
		}
	}
	return time.Time{}, next
}

/*
================
Window

One player-facing fortress period: the span running now, or else the next
one to start.
================
*/
type Window struct {
	// Name is the schedule's name in the shipped schedule
	// (AllowSiegeRequest, SiegeProgressing).
	Name       string
	Start, End time.Time
	Running    bool
}

// publicWindows are the periods a player plans around: guild registration
// and the war itself. The tax period and the alerts are not events.
var publicWindows = []string{"AllowSiegeRequest", "SiegeProgressing"}

/*
================
Windows

The registration and war windows from the same schedules that drive the
war (no second timetable), for the community site's calendar. A schedule
with no window left is omitted. The application days are one daily block
each, so each window is reported as its joined span (Schedule.Span): the
calendar shows Sunday to Tuesday, not Sunday alone.
================
*/
func (l *Lane) Windows(nowMs int64) []Window {
	if l == nil {
		return nil
	}
	now := time.UnixMilli(nowMs).In(l.config.Location)
	var out []Window
	for _, name := range publicWindows {
		start, end, ok := l.config.Schedules[name].Span(now)
		if !ok {
			continue
		}
		out = append(out, Window{Name: name, Start: start, End: end, Running: !now.Before(start) && now.Before(end)})
	}
	return out
}

/*
================
Holding

One fortress as the community site shows it: the authored codename, the
occupying guild (0 for none) and the signed tax rate in percent.
================
*/
type Holding struct {
	CodeName string
	GuildID  int64
	TaxRate  int16
}

/*
================
Holdings

Every fortress the lane serves, in catalog order, from the fortress
authority's live table (the one the in-game fortress list reads).
================
*/
func (l *Lane) Holdings() []Holding {
	if l == nil {
		return nil
	}
	records := l.config.Fortresses.Records(l.config.Division)
	out := make([]Holding, 0, len(records))
	for _, record := range records {
		out = append(out, Holding{CodeName: record.CodeName, GuildID: record.GuildID, TaxRate: record.TaxRate})
	}
	return out
}
