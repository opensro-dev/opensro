/*
===========================================================================

display.go - the Enraged Unique Hunt on the client's gauge

Port-only, custom (SRO_SERVER_MISSIONS). The generic event view
(servermission.EventDisplayer): the gauge counts the Enraged uniques
alive now out of the uniques the hunt fields (owner, 2026-12-21). A
unique is alive from its settled spawn until its death or its removal
(active or expiring); one that found no point (failed) or was cancelled
leaves the total, as it never stood in the world. The gauge rises at
each wave and falls at each kill or expiry. The panel lists:

	Wave                      1/2
	Next wave                 2:41      (while a wave is still to come)
	Killed                    1
	Expired                   0
	[STR] Enraged Tiger Girl  Karakoram   (Show on map)
	[INT] Enraged Uruchi      Taklamakan  (Show on map)

then one row per living unique, in slot order, its build as a badge,
with the name of the region it stands in: the region, never its point,
so the hunt stays a hunt. The counter's unit is "alive"; a folded event
reads "Wave 1/2 · 1 killed". A wave has started once one of its uniques left the schedule.
Each living unique also marks its map block's circle on the world map
when the event draws map zones and the shard sends them (zone.go).

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/servermission"
)

const (
	// counterUnit names what the gauge counts.
	counterUnit = "alive"
	// summaryFormat is the folded event's line: wave reached, waves, kills.
	summaryFormat = "Wave %d/%d · %d killed"
)

// badgeTones colours a unique's build badge: STR red, INT blue (the
// mockup the owner approved, 2026-12-21).
var badgeTones = map[string]string{buildSTR: servermission.ToneBad, buildINT: servermission.ToneInfo}

/*
================
Handler.Display
================
*/
func (h Handler) Display(def servermission.EventDef, data json.RawMessage) servermission.EventProgress {
	var state eventState
	if err := json.Unmarshal(data, &state); err != nil {
		return servermission.EventProgress{}
	}
	alive, total := int64(0), int64(0)
	for _, u := range state.Uniques {
		switch u.Status {
		case stateFailed, stateCancelled:
			continue
		case stateActive, stateExpiring:
			alive++
		}
		total++
	}
	progress := servermission.EventProgress{Done: alive, Total: total, Unit: counterUnit}
	waves := waveRows(def, state)
	if h.MapZones {
		progress.Zones = mapZones(def, state)
	}
	progress.Details = append(waves.rows, livingRows(state, len(progress.Zones) > 0)...)
	progress.Summary = waves.summary
	return progress
}

/*
================
waveLines

The wave rows and the folded line they come down to.
================
*/
type waveLines struct {
	rows    []servermission.DetailRow
	summary string
}

/*
================
waveRows

The wave reached, the next wave's start while one is still to come, the
kills and the expiries so far. The wave count is the definition's, or
the state's when the definition no longer reads.
================
*/
func waveRows(def servermission.EventDef, state eventState) waveLines {
	waves := 0
	if params, err := paramsOf(def); err == nil {
		waves = len(params.Waves)
	}
	started, killed, expired := map[int]bool{}, 0, 0
	next := int64(0)
	for _, u := range state.Uniques {
		waves = max(waves, u.Wave+1)
		if u.Status == stateKilled {
			killed++
		}
		if u.Status == stateExpired {
			expired++
		}
		if u.Status != stateScheduled {
			started[u.Wave] = true
			continue
		}
		if next == 0 || u.DueAtMs < next {
			next = u.DueAtMs
		}
	}
	if waves == 0 {
		return waveLines{}
	}
	rows := []servermission.DetailRow{{Label: "Wave", Value: fmt.Sprintf("%d/%d", len(started), waves)}}
	if next != 0 {
		rows = append(rows, servermission.DetailRow{Label: "Next wave", UntilMs: next})
	}
	rows = append(rows, servermission.DetailRow{Label: "Killed", Value: strconv.Itoa(killed)},
		servermission.DetailRow{Label: "Expired", Value: strconv.Itoa(expired)})
	return waveLines{rows: rows, summary: fmt.Sprintf(summaryFormat, len(started), waves, killed)}
}

/*
================
livingRows

One row per living unique, in slot order: its build as a badge, its
name without the build's prefix and its region's name. When the event
draws zones, a unique with one links to it: mapZones lists the same
uniques in the same order, so the n-th zoned unique owns zone n.
================
*/
func livingRows(state eventState, zoned bool) []servermission.DetailRow {
	var rows []servermission.DetailRow
	zones := 0
	for _, u := range state.Uniques {
		if u.Status != stateActive && u.Status != stateExpiring {
			continue
		}
		row := servermission.DetailRow{Label: strings.TrimPrefix(u.Name, "["+u.Build+"] "), Value: u.At.Zone,
			Badge: u.Build, BadgeTone: badgeTones[u.Build]}
		if row.Value == "" {
			row.Value = UnknownZone
		}
		if zoned && u.ZoneAt != nil {
			zones++
			row.Zone = zones
		}
		rows = append(rows, row)
	}
	return rows
}
