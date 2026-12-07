/*
===========================================================================

levelcap.go - the shard's max level (port-only, not native)

Only the stopping level changes. The installed v1.150 curve remains the
shared server/client curve; importing a different curve requires a separate
data conversion. Unset retains the native cap. Read configuration
at composition time, never during a character transaction.

The max is a plain number (owner 2026-12-06, #5013 slice 1): SRO_MAX_LEVEL
names any whole level the installed curve carries, and SRO_LEVEL_CAP stays
as its alias - the alias speaks only when the numeric setting does not.
Either spelling empty or off is the native 90. Content loaded above the
max stays loaded; the gameworld warns about it at boot and characters
simply cannot reach it (wiring_levelcap.go).

One of three switches that must agree (#1746): the build's skill import
and database snapshot publish the tier's rows; this cap admits their
levels. The gameworld warns at startup when the loaded table requires
a mastery above the cap.

The 100 stop (owner 2026-11-30) is a stopping level only: it admits the
degree-10 levels of the same installed curve and lifts no expansion
rule - enterworld's expansion starts at the 110 level, and runs at
that max and every max above it.

===========================================================================
*/
package progression

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

// EnvMaxLevel names the shard's max level directly (#5013).
const EnvMaxLevel = "SRO_MAX_LEVEL"

// EnvLevelCap is the kept alias of EnvMaxLevel (#5013).
const EnvLevelCap = "SRO_LEVEL_CAP"

// Degree10LevelCap is the degree-10 stopping level on the same switch.
const Degree10LevelCap int64 = 100

const ExpansionLevelCap int64 = 110

// MaxLevelMax is the highest level the setting may name: the installed
// v1.150 curve carries 140 rows (levelup.go), so no character could
// level past it whatever the setting said.
const MaxLevelMax int64 = 140

/*
================
MaxLevelResolution

What the two spellings resolved to: the level the shard runs, the
spelling that named it ("" when neither did), and, when both named
different levels, the losing level - the boot warns about that
conflict instead of silently starting at a level nobody chose.
================
*/
type MaxLevelResolution struct {
	Level       int64
	Source      string
	Conflict    bool
	Other       int64
	OtherSource string
}

/*
================
maxLevelOpinion

One spelling's opinion: the native cap for the off words, the number
itself inside the curve's range, and a refusal outside it. An absent
spelling has no opinion.
================
*/
func maxLevelOpinion(env, word string) (int64, bool, error) {
	word = strings.TrimSpace(word)
	switch strings.ToLower(word) {
	case "":
		return 0, false, nil
	case "0", "off", "false":
		return LevelCap, true, nil
	}
	level, err := strconv.ParseInt(word, 10, 64)
	if err != nil || level < LevelCap || level > MaxLevelMax {
		return 0, false, fmt.Errorf("%s must be off or a whole level from %d to %d, not %q", env, LevelCap, MaxLevelMax, word)
	}
	return level, true, nil
}

/*
================
MaxLevelFromEnv

Reject unsupported values rather than silently starting at the wrong
cap: junk in either spelling refuses, even in the spelling that would
have lost. When both spellings name a level, SRO_MAX_LEVEL wins and
the resolution reports the conflict for the boot to warn about.
================
*/
func MaxLevelFromEnv() (MaxLevelResolution, error) {
	fromMax, maxSet, err := maxLevelOpinion(EnvMaxLevel, os.Getenv(EnvMaxLevel))
	if err != nil {
		return MaxLevelResolution{}, err
	}
	fromAlias, aliasSet, err := maxLevelOpinion(EnvLevelCap, os.Getenv(EnvLevelCap))
	if err != nil {
		return MaxLevelResolution{}, err
	}
	if maxSet {
		return MaxLevelResolution{Level: fromMax, Source: EnvMaxLevel,
			Conflict: aliasSet && fromAlias != fromMax, Other: fromAlias, OtherSource: EnvLevelCap}, nil
	}
	if aliasSet {
		return MaxLevelResolution{Level: fromAlias, Source: EnvLevelCap}, nil
	}
	return MaxLevelResolution{Level: LevelCap}, nil
}

/*
================
LevelCapFromEnv

The resolved max level; see MaxLevelFromEnv.
================
*/
func LevelCapFromEnv() (int64, error) {
	resolution, err := MaxLevelFromEnv()
	if err != nil {
		return 0, err
	}
	return resolution.Level, nil
}

/*
================
levelCap

A standalone runtime's zero value keeps the native stopping level;
every limit the settings can name is honoured as itself.
================
*/
func (rt *Runtime) levelCap() int64 {
	if rt.LevelLimit >= LevelCap && rt.LevelLimit <= MaxLevelMax {
		return rt.LevelLimit
	}
	return LevelCap
}
