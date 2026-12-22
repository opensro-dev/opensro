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
	[STR] Enraged Tiger Girl  Karakoram
	[INT] Enraged Uruchi      Taklamakan

then one row per living unique, in slot order, with the name of the
region it stands in: the region, never its point, so the hunt stays a
hunt. A wave has started once one of its uniques left the schedule.
Each living unique also marks its map block's circle on the world map
when the event draws map zones and the shard sends them (zone.go).

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"fmt"
	"strconv"

	"opensro.online/server/internal/game/servermission"
)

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
	progress := servermission.EventProgress{Done: alive, Total: total}
	progress.Details = append(waveRows(def, state), livingRows(state)...)
	if h.MapZones {
		progress.Zones = mapZones(def, state)
	}
	return progress
}

/*
================
waveRows

The wave reached, the next wave's start while one is still to come, and
the kills so far. The wave count is the definition's, or the state's
when the definition no longer reads.
================
*/
func waveRows(def servermission.EventDef, state eventState) []servermission.DetailRow {
	waves := 0
	if params, err := paramsOf(def); err == nil {
		waves = len(params.Waves)
	}
	started, killed := map[int]bool{}, 0
	next := int64(0)
	for _, u := range state.Uniques {
		waves = max(waves, u.Wave+1)
		if u.Status == stateKilled {
			killed++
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
		return nil
	}
	rows := []servermission.DetailRow{{Label: "Wave", Value: fmt.Sprintf("%d/%d", len(started), waves)}}
	if next != 0 {
		rows = append(rows, servermission.DetailRow{Label: "Next wave", UntilMs: next})
	}
	return append(rows, servermission.DetailRow{Label: "Killed", Value: strconv.Itoa(killed)})
}

/*
================
livingRows

One row per living unique, in slot order: its name and its region's.
================
*/
func livingRows(state eventState) []servermission.DetailRow {
	var rows []servermission.DetailRow
	for _, u := range state.Uniques {
		if u.Status != stateActive && u.Status != stateExpiring {
			continue
		}
		zone := u.At.Zone
		if zone == "" {
			zone = UnknownZone
		}
		rows = append(rows, servermission.DetailRow{Label: u.Name, Value: zone})
	}
	return rows
}
