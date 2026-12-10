/*
===========================================================================

config.go - the Activity Honor switch, its schedule and its threshold

Port-only, not native. SRO_ACTIVITY_HONOR off (the default) is the native
Academy honor system: nothing in this package is built or consulted.
On, the operator's numbers come from the environment, read once at
boot; every period is UTC:

	SRO_ACTIVITY_HONOR                  on / 1 / true (anything else is off)
	SRO_ACTIVITY_HONOR_MIN_POINTS       weekly points needed to be ranked (>= 1, default 1)
	SRO_ACTIVITY_HONOR_EVALUATION_HOURS hours between buff evaluations (divides 24, default 12)
	SRO_ACTIVITY_HONOR_WEEK_DAYS        days in an honor week, from Monday 00:00 (default 7)
	SRO_ACTIVITY_HONOR_REWARDS          the points each activity awards:
	                              "source=points,..." (RewardFor)
	SRO_ACTIVITY_HONOR_CAPS             the daily caps, same format plus
	                              "total=points" (CapFor, earncaps.go)

===========================================================================
*/
package honor

import (
	"fmt"
	"strconv"
	"strings"
)

// Environment names.
const (
	EnvEnabled         = "SRO_ACTIVITY_HONOR"
	EnvMinPoints       = "SRO_ACTIVITY_HONOR_MIN_POINTS"
	EnvEvaluationHours = "SRO_ACTIVITY_HONOR_EVALUATION_HOURS"
	EnvWeekDays        = "SRO_ACTIVITY_HONOR_WEEK_DAYS"
	EnvRewards         = "SRO_ACTIVITY_HONOR_REWARDS"
)

// The owner's defaults (2026-11-30): evaluations at 00:00 and 12:00 UTC,
// a seven-day week from Monday 00:00 UTC. The minimum is the owner's to
// decide later; 1 keeps a zero score from ever being ranked.
const (
	DefaultMinPoints       = 1
	DefaultEvaluationHours = 12
	DefaultWeekDays        = 7
	hoursPerDay            = 24
)

/*
================
Config

The switch and the numbers. Rewards maps a source name to the points
its activity awards (RewardFor); Caps maps a source name, or CapTotal,
to its daily cap (CapFor).
================
*/
type Config struct {
	Enabled         bool
	MinPoints       int64
	EvaluationHours int
	WeekDays        int
	Rewards         map[string]int64
	Caps            map[string]int64
}

/*
================
Enabled

Reads the switch alone: on, 1 or true.
================
*/
func Enabled(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
ConfigFromEnv

Reads the switch and, when it is on, the numbers. A malformed number is
an operator error and is returned, never silently defaulted: an honor
week of the wrong length would archive the wrong rankings.
================
*/
func ConfigFromEnv(getenv func(string) string) (Config, error) {
	config := Config{
		Enabled:         Enabled(getenv(EnvEnabled)),
		MinPoints:       DefaultMinPoints,
		EvaluationHours: DefaultEvaluationHours,
		WeekDays:        DefaultWeekDays,
		Rewards:         map[string]int64{},
		Caps:            map[string]int64{},
	}
	if !config.Enabled {
		return config, nil
	}
	var err error
	if config.MinPoints, err = positiveInt(getenv, EnvMinPoints, DefaultMinPoints); err != nil {
		return config, err
	}
	hours, err := positiveInt(getenv, EnvEvaluationHours, DefaultEvaluationHours)
	if err != nil {
		return config, err
	}
	if hours > hoursPerDay || hoursPerDay%hours != 0 {
		return config, fmt.Errorf("%s=%d: must divide 24 so every evaluation starts on the same UTC hours", EnvEvaluationHours, hours)
	}
	config.EvaluationHours = int(hours)
	days, err := positiveInt(getenv, EnvWeekDays, DefaultWeekDays)
	if err != nil {
		return config, err
	}
	config.WeekDays = int(days)
	if config.Rewards, err = pointsBySource(getenv(EnvRewards), EnvRewards); err != nil {
		return config, err
	}
	if config.Caps, err = pointsBySource(getenv(EnvCaps), EnvCaps); err != nil {
		return config, err
	}
	return config, nil
}

/*
================
positiveInt
================
*/
func positiveInt(getenv func(string) string, name string, fallback int64) (int64, error) {
	raw := strings.TrimSpace(getenv(name))
	if raw == "" {
		return fallback, nil
	}
	value, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || value < 1 {
		return 0, fmt.Errorf("%s=%q: want a whole number of at least 1", name, raw)
	}
	return value, nil
}

/*
================
pointsBySource

Parses "source=points,source=points". Sources are lower-cased.
================
*/
func pointsBySource(raw, name string) (map[string]int64, error) {
	out := map[string]int64{}
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		source, value, ok := strings.Cut(part, "=")
		source = strings.ToLower(strings.TrimSpace(source))
		points, err := strconv.ParseInt(strings.TrimSpace(value), 10, 64)
		if !ok || source == "" || err != nil || points < 0 {
			return nil, fmt.Errorf("%s: %q is not source=points", name, part)
		}
		out[source] = points
	}
	return out, nil
}

/*
================
RewardFor

The configured award of an activity (0 when the operator set none), so
an activity never hard-codes its points.
================
*/
func (c Config) RewardFor(source string) int64 {
	return c.Rewards[strings.ToLower(source)]
}
