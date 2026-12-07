/*
===========================================================================

christmas_mode.go - which Christmas event SRO_CHRISTMAS_EVENT runs

Port-only, not native. SRO_CHRISTMAS_EVENT and its window turn "the
Christmas event" on; SRO_CHRISTMAS_EVENT_MODE picks which one:

  - "winter" (or unset): the winter event, Winter Princess and Knights:
    Snow Slaves, snow flakes and the Server Missions that summon the
    White Knights and the Princesses (christmas.go, winter_missions.go). Unset keeps every shard configured before the mode
    existed exactly as it was.
  - "so_ok_2006": So-Ok's Christmas Gift, the December 2006 event
    (sook_christmas.go): jewelry boxes from ordinary monsters, Santa
    So-Ok's random gifts, snowfalls on the winter event's timetable.
  - "decoration": the towns' Christmas decoration and carols alone
    (christmas_decoration.go), for the whole window. No event snow,
    drops, gifts or Server Missions (owner, 2026-11-27).
  - "full": the winter event and So-Ok's Christmas Gift together, with
    the carols (owner, 2026-12-06: "snow, decoration, snow slaves, sook
    random gifts"). The winter event owns the snowfalls and the
    decoration; So-ok keeps both exchange rows (snow flakes and Jewel
    Boxes), each with its own gift table (action/event_groups.go).

Each event asks the mode whether it runs (RunsWinter, RunsSoOk), so an
event never runs outside a mode that names it. An unknown mode runs
none; the composition root says so at boot.

===========================================================================
*/
package progression

import (
	"os"
	"strings"
)

// EnvChristmasEventMode picks the Christmas event SRO_CHRISTMAS_EVENT runs.
const EnvChristmasEventMode = "SRO_CHRISTMAS_EVENT_MODE"

/*
================
ChristmasMode
================
*/
type ChristmasMode string

const (
	// ChristmasModeWinter is the winter event, the default.
	ChristmasModeWinter ChristmasMode = "winter"
	// ChristmasModeSoOk2006 is So-Ok's Christmas Gift (December 2006).
	ChristmasModeSoOk2006 ChristmasMode = "so_ok_2006"
	// ChristmasModeDecoration is the towns' decoration and carols alone.
	ChristmasModeDecoration ChristmasMode = "decoration"
	// ChristmasModeFull is the winter event and the 2006 event together.
	ChristmasModeFull ChristmasMode = "full"
	// ChristmasModeUnknown is any other value: no Christmas event runs.
	ChristmasModeUnknown ChristmasMode = ""
)

/*
================
ChristmasModeFromEnv

Unset or blank is the winter event; the value is case-insensitive.
================
*/
func ChristmasModeFromEnv() ChristmasMode {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvChristmasEventMode))) {
	case "", string(ChristmasModeWinter):
		return ChristmasModeWinter
	case string(ChristmasModeSoOk2006):
		return ChristmasModeSoOk2006
	case string(ChristmasModeDecoration):
		return ChristmasModeDecoration
	case string(ChristmasModeFull):
		return ChristmasModeFull
	}
	return ChristmasModeUnknown
}

/*
================
ChristmasMode.RunsWinter

Whether the winter event (Winter Princess and Knights) runs in the mode.
================
*/
func (mode ChristmasMode) RunsWinter() bool {
	return mode == ChristmasModeWinter || mode == ChristmasModeFull
}

/*
================
ChristmasMode.RunsSoOk

Whether So-Ok's Christmas Gift runs in the mode.
================
*/
func (mode ChristmasMode) RunsSoOk() bool {
	return mode == ChristmasModeSoOk2006 || mode == ChristmasModeFull
}
