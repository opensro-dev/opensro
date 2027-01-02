/*
===========================================================================

earncaps.go - the daily earning caps and the unranked sources

Port-only, custom (the wave 1 Earn, Don't Buy rework, slice 2). This
file decides how much of a credit the day still has room for, and which
sources never reach the weekly ranking.

SRO_ACTIVITY_HONOR_CAPS is "source=points,...,total=points", the format
of SRO_ACTIVITY_HONOR_REWARDS. A source's key caps that source alone;
total caps every source together except the one-off achievement-*
awards and the staff's gm grants. Both are counted in the honor ledger
over one honor day, 04:00 UTC to 04:00 UTC (the unique-kill token day,
nasrun/tokens.go), so a restart forgets nothing. Empty, the default,
caps nothing: the engine as it was.

Which sources are unranked is code, not a setting (the spec's decision
6): So-ok, nasrun-unique, enraged-unique, fortress-holder and every achievement-* key raise the
permanent balance only, so honor saved from them cannot buy a ranking
place.

===========================================================================
*/
package honor

import (
	"fmt"
	"strings"
	"time"
)

// EnvCaps names the caps setting.
const EnvCaps = "SRO_ACTIVITY_HONOR_CAPS"

// CapTotal is the caps key of the overall daily cap.
const CapTotal = "total"

// The sources the wave 1 rework names (the honor ledger's source column
// and the keys of both settings). nasrun-unique and jobwar keep their
// own constants beside their activities.
const (
	SourceJobWar       = "jobwar"
	SourceNasrunUnique = "nasrun-unique"
	SourceStyria       = "styria"
	SourceBattleArena  = "battlearena"
	SourceCTF          = "ctf"
	// SourceSurvivalArena pays a finished Survival Arena run (port-only,
	// custom, owner 2026-12-16; action/sookarena_honor.go).
	SourceSurvivalArena = "survival-arena"
	// SourceEnragedUnique pays an Enraged unique's ranked parties
	// (port-only, custom, owner Phase 4 2026-12-22;
	// action/enraged_honor.go): ranked, the weekly ranking and the
	// balance, since the ranks compete for it (owner, 2026-12-22), under
	// the overall cap, with no cap of its own unless one is configured.
	SourceEnragedUnique       = "enraged-unique"
	SourceFGWBoss             = "fgw-boss"
	SourceAttendance          = "attendance"
	SourceServerMission       = "server-mission"
	SourceFortressHolder      = "fortress-holder"
	SourceFortressParticipant = "fortress-participant"
	// SourceDailyQuest pays the Daily Quest Managers' quests (port-only,
	// custom, #6167), under the overall daily cap; SourceDailyQuestUncapped
	// pays a row that opts out of it (honorCapped false): its credits
	// neither meet the overall cap nor fill it, and only its own cap, when
	// set, applies.
	SourceDailyQuest         = "daily-quest"
	SourceDailyQuestUncapped = "daily-quest-uncapped"
	// SourceAcademy pays a Guardian whose student reached the reward level
	// (port-only, custom; mentor/student_reward.go), under the overall cap
	// and a weekly limit of its own (Award.WeekLimit).
	SourceAcademy = "academy-student"
	// SourceAchievementPrefix opens the achievement keys, one per tier
	// (achievement-1 to achievement-4).
	SourceAchievementPrefix = "achievement-"
)

const (
	// EarnDayResetHour is the UTC hour an honor day starts: the unique
	// kill token day's (nasrun tokenDayResetHour), so every daily cap
	// restarts at one moment.
	EarnDayResetHour = 4
	earnDayResetMs   = EarnDayResetHour * msPerHour
)

/*
================
UnrankedSource

Whether a source credits the permanent balance only. Fixed in code
(decision 6): the unique kills (#5860), the fortress holder and every
achievement tier, contested jobs, duels, So-ok exchanges and a
Guardian's students.
================
*/
func UnrankedSource(source string) bool {
	source = strings.ToLower(strings.TrimSpace(source))
	switch source {
	case SourceDelivery, SourceNasrunUnique, SourceFortressHolder, SourceCaravan, SourceDuel, SourceServerMission, SourceAcademy:
		return true
	}
	return strings.HasPrefix(source, SourceAchievementPrefix)
}

/*
================
CountsTowardTotal

Whether a source's credits fill the overall cap: every activity except
the one-off achievements, the staff's grants and the daily quests a row
keeps outside the cap (#6167).
================
*/
func CountsTowardTotal(source string) bool {
	return source != SourceGM && source != SourceDailyQuestUncapped && !strings.HasPrefix(source, SourceAchievementPrefix)
}

/*
================
EarnDayWindow

The millisecond window [fromMs, toMs) of the honor day holding atMs.
================
*/
func EarnDayWindow(atMs int64) (fromMs, toMs int64) {
	fromMs = floorTo(atMs, earnDayResetMs, msPerDay)
	return fromMs, fromMs + msPerDay
}

/*
================
CapFor

The configured cap of a source or of CapTotal, and whether one is set.
================
*/
func (c Config) CapFor(source string) (int64, bool) {
	points, ok := c.Caps[strings.ToLower(source)]
	return points, ok
}

// dayRoom is how many of an award's points today still has room for, and
// the cap that cut it: its daily limit, and whether it is the overall one.
// today and dayLimit are the overall cap's count and size, both 0 for an
// award that does not fill it.
type dayRoom struct {
	points   int64
	limit    int64
	overall  bool
	weekly   bool
	today    int64
	dayLimit int64
}

// The lines a daily cap leaves, in place of the earned line and after it.
// A status line holds 100 characters (wire.StatusNotificationFrame).
const (
	cappedNotice         = "No Activity Honor: today's limit of %d is reached. It resets at %02d:00 UTC."
	cappedActivityNotice = "No Activity Honor: this activity's daily limit of %d is reached. It resets at %02d:00 UTC."
	cappedWeekNotice     = "No Activity Honor: this activity's weekly limit of %d is reached. It resets on Monday, 00:00 UTC."
	cappedSuffix         = " Daily limit reached."
	todaySuffix          = " Today: %d of %d."
)

/*
================
earnedSuffix

What the earned line says about today after granted more points: that the
limit cut the award, or how far the day is. Nothing without an overall
limit.
================
*/
func (r dayRoom) earnedSuffix(granted int64, capped bool) string {
	switch {
	case capped:
		return cappedSuffix
	case r.dayLimit > 0:
		return fmt.Sprintf(todaySuffix, r.today+granted, r.dayLimit)
	}
	return ""
}

/*
================
notice

The player's line for an award with no room left.
================
*/
func (r dayRoom) notice() string {
	if r.weekly {
		return fmt.Sprintf(cappedWeekNotice, r.limit)
	}
	if r.overall {
		return fmt.Sprintf(cappedNotice, r.limit, EarnDayResetHour)
	}
	return fmt.Sprintf(cappedActivityNotice, r.limit, EarnDayResetHour)
}

/*
================
cut

Lowers the room to what one cap leaves of the day. The overall cap wins
a tie: with it reached, no other activity pays either.
================
*/
func (r *dayRoom) cut(limit, earned int64, overall bool) {
	left := max(limit-earned, 0)
	if left < r.points || overall && left == r.points && r.limit != 0 {
		r.points, r.limit, r.overall, r.weekly = left, limit, overall, false
	}
}

/*
================
earnableLocked

The room today's caps leave an award, under the source's cap and the
overall cap (all of it when neither is set or the award is the staff's).
Called with e.mu held, so the ledger it reads already holds every award
made before this one.
================
*/
func (e *Engine) earnableLocked(a Award, nowMs int64) (dayRoom, error) {
	room := dayRoom{points: a.Points}
	sourceCap, hasSourceCap := e.config.CapFor(a.Source)
	totalCap, hasTotalCap := e.config.CapFor(CapTotal)
	hasTotalCap = hasTotalCap && CountsTowardTotal(a.Source)
	if err := e.cutToWeekLocked(a, nowMs, &room); err != nil {
		return dayRoom{}, err
	}
	if a.Source == SourceGM || room.points == 0 || !hasSourceCap && !hasTotalCap {
		return room, nil
	}
	fromMs, toMs := EarnDayWindow(nowMs)
	earned, err := e.deps.Store.HonorEarnedBySource(e.deps.Division, a.CharacterID, fromMs, toMs)
	if err != nil {
		return dayRoom{}, fmt.Errorf("honor: read today's earnings: %w", err)
	}
	if hasSourceCap {
		room.cut(sourceCap, earned[a.Source], false)
	}
	if hasTotalCap {
		room.today, room.dayLimit = totalEarned(earned), totalCap
		room.cut(totalCap, room.today, true)
	}
	return room, nil
}

/*
================
cutToWeekLocked

Lowers the room to what the award's own weekly limit leaves of the honor
week. Nothing for an award without one. Called with e.mu held.
================
*/
func (e *Engine) cutToWeekLocked(a Award, nowMs int64, room *dayRoom) error {
	if a.WeekLimit <= 0 {
		return nil
	}
	fromMs := e.config.WeekStart(time.UnixMilli(nowMs))
	toMs := fromMs + int64(e.config.WeekDays)*msPerDay
	earned, err := e.deps.Store.HonorSourceWindow(e.deps.Division, a.Source, a.CharacterID, fromMs, toMs)
	if err != nil {
		return fmt.Errorf("honor: read this week's earnings: %w", err)
	}
	if left := max(a.WeekLimit-earned, 0); left < room.points {
		room.points, room.limit, room.weekly = left, a.WeekLimit, true
	}
	return nil
}

/*
================
totalEarned

The day's credits that fill the overall cap.
================
*/
func totalEarned(earned map[string]int64) int64 {
	var total int64
	for source, points := range earned {
		if CountsTowardTotal(source) {
			total += points
		}
	}
	return total
}

/*
================
Earning

One activity's reward, priced by the operator: the ledger source its
caps count, the activity's own reference (the duplicate guard), and the
SRO_ACTIVITY_HONOR_REWARDS keys whose points it sums. No keys means the
source's own key; a result-priced source names its result keys
(styria-win, battlearena-finish plus battlearena-win).
================
*/
type Earning struct {
	CharacterID int64
	Source      string
	Ref         string
	Keys        []string
}

/*
================
Earn

Credits one activity reward at its configured price (RewardFor), under
the caps and the unranked rule of Award. An unpriced reward earns
nothing and is no error: SRO_ACTIVITY_HONOR_REWARDS empty pays nothing.
================
*/
func (e *Engine) Earn(earning Earning) (AwardResult, error) {
	keys := earning.Keys
	if len(keys) == 0 {
		keys = []string{earning.Source}
	}
	var points int64
	for _, key := range keys {
		points += e.config.RewardFor(key)
	}
	if points <= 0 {
		return AwardResult{}, nil
	}
	return e.Award(Award{CharacterID: earning.CharacterID, Source: earning.Source, Ref: earning.Ref, Points: points})
}

/*
================
AwardedBetween

The points one source has credited one character in [fromMs, toMs),
read from the ledger under the award lock so a source's daily cap
counts what its own awards just wrote (the unique-kill cap, #5860).
================
*/
func (e *Engine) AwardedBetween(source string, charID, fromMs, toMs int64) (int64, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.deps.Store.HonorSourceWindow(e.deps.Division, strings.ToLower(strings.TrimSpace(source)), charID, fromMs, toMs)
}
