/*
===========================================================================

params.go - Blacksmith's Blessing's operator parameters

Port-only, custom (SRO_SERVER_MISSIONS). An event definition of kind
blacksmith-blessing carries, in its params block:

	durationMinutes            how long one instance runs (default 60)
	bonusPercentagePoints      the reinforcement bonus, whole percentage
	                           points 1..100 (default 3)
	expirationReminderMinutes  the reminders before the end, in minutes
	                           (default [10, 1]; [] for none)

The bonus is whole points because the native roll reads the chance as
a whole percentage (rand % 100, v1.188 CEnchant_Reinforce_Execute
0x506090): a decimal value is refused with the file. The values are the
owner's provisional balance (2026-12-14), tuned after the beta in the
operator file, never in code.

===========================================================================
*/
package blacksmithblessing

import (
	"fmt"
	"slices"
	"sort"

	"opensro.online/server/internal/game/servermission"
)

const (
	// defaultDurationMinutes, defaultBonusPoints: the owner's nominal
	// configuration (2026-12-14).
	defaultDurationMinutes = 60
	defaultBonusPoints     = 3
	// maxDurationMinutes bounds one instance to a day.
	maxDurationMinutes = 1440
	// minBonusPoints, maxBonusPoints: the accepted bonus (owner).
	minBonusPoints = 1
	maxBonusPoints = 100
	// maxReminders bounds the expiration reminders of one definition.
	maxReminders = 8
	msPerMinute  = 60_000
)

// defaultReminderMinutes are the expiration reminders (owner: 10 and 1
// minute before the end).
var defaultReminderMinutes = []int{10, 1}

/*
================
Params

The decoded params block. Duration and Bonus are pointers so an explicit
0 is refused rather than taken for "unset".
================
*/
type Params struct {
	DurationMinutes           *int  `json:"durationMinutes,omitempty"`
	BonusPercentagePoints     *int  `json:"bonusPercentagePoints,omitempty"`
	ExpirationReminderMinutes []int `json:"expirationReminderMinutes"`
}

/*
================
settings

The params with their defaults filled in: the duration, the bonus and
the reminder leads, longest first (the order they fire in).
================
*/
type settings struct {
	durationMs int64
	bonus      int
	reminders  []int
}

/*
================
settingsOf

Decodes and checks a definition's params: the duration in 1..a day,
the bonus in 1..100 whole points, and each reminder inside the run
(1..duration-1 minutes), distinct, at most maxReminders.
================
*/
func settingsOf(def servermission.EventDef) (settings, error) {
	var p Params
	if len(def.Params) != 0 {
		if err := servermission.DecodeStrict(def.Params, &p); err != nil {
			return settings{}, fmt.Errorf("%s: %s params: %w", def.ID, Kind, err)
		}
	}
	duration, bonus := defaultDurationMinutes, defaultBonusPoints
	if p.DurationMinutes != nil {
		duration = *p.DurationMinutes
	}
	if p.BonusPercentagePoints != nil {
		bonus = *p.BonusPercentagePoints
	}
	if duration < 1 || duration > maxDurationMinutes {
		return settings{}, fmt.Errorf("%s: durationMinutes %d outside 1..%d", def.ID, duration, maxDurationMinutes)
	}
	if bonus < minBonusPoints || bonus > maxBonusPoints {
		return settings{}, fmt.Errorf("%s: bonusPercentagePoints %d outside %d..%d", def.ID, bonus, minBonusPoints, maxBonusPoints)
	}
	reminders := p.ExpirationReminderMinutes
	if reminders == nil {
		reminders = defaultReminderMinutes
	}
	if err := checkReminders(def.ID, reminders, duration); err != nil {
		return settings{}, err
	}
	leads := slices.Clone(reminders)
	sort.Sort(sort.Reverse(sort.IntSlice(leads)))
	return settings{durationMs: int64(duration) * msPerMinute, bonus: bonus, reminders: leads}, nil
}

/*
================
checkReminders
================
*/
func checkReminders(id string, reminders []int, duration int) error {
	if len(reminders) > maxReminders {
		return fmt.Errorf("%s: expirationReminderMinutes holds %d leads, at most %d", id, len(reminders), maxReminders)
	}
	seen := map[int]bool{}
	for _, lead := range reminders {
		if lead < 1 || lead >= duration {
			return fmt.Errorf("%s: expirationReminderMinutes %d outside 1..%d (inside the run)", id, lead, duration-1)
		}
		if seen[lead] {
			return fmt.Errorf("%s: expirationReminderMinutes %d listed twice", id, lead)
		}
		seen[lead] = true
	}
	return nil
}
