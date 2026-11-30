/*
===========================================================================

levelcap.go - optional 110-cap progression (port-only, not native)

Only the stopping level changes. The installed v1.150 curve remains the
shared server/client curve; importing a different curve requires a separate
data conversion. Unset or off retains the native cap. Read configuration
at composition time, never during a character transaction.

One of three switches that must agree (#1746): the build's skill import
and database snapshot publish the tier's rows; this cap admits their
levels. The gameworld warns at startup when the loaded table requires
a mastery above the cap.

The 100 stop (owner 2026-11-30) is a stopping level only: it admits the
degree-10 levels of the same installed curve and lifts no expansion
rule - enterworld's expansion stays exactly the 110 value.

===========================================================================
*/
package progression

import (
	"fmt"
	"os"
	"strings"
)

const EnvLevelCap = "SRO_LEVEL_CAP"

// Degree10LevelCap is the degree-10 stopping level on the same switch.
const Degree10LevelCap int64 = 100

const ExpansionLevelCap int64 = 110

/*
================
LevelCapFromEnv

Reject unsupported values rather than silently starting at the wrong cap.
================
*/
func LevelCapFromEnv() (int64, error) {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvLevelCap))) {
	case "", "0", "off", "false", "90":
		return LevelCap, nil
	case "100":
		return Degree10LevelCap, nil
	case "110":
		return ExpansionLevelCap, nil
	default:
		return 0, fmt.Errorf("%s must be off, 90, 100 or 110", EnvLevelCap)
	}
}

/*
================
levelCap

A standalone runtime's zero value keeps the native stopping level.
================
*/
func (rt *Runtime) levelCap() int64 {
	switch rt.LevelLimit {
	case Degree10LevelCap, ExpansionLevelCap:
		return rt.LevelLimit
	}
	return LevelCap
}
