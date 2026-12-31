/*
===========================================================================

display.go - the Treasure Rush on the client's gauge and panel

Port-only, custom (SRO_SERVER_MISSIONS). The generic event view
(servermission.EventDisplayer): the gauge counts the chests destroyed
out of the chests the event can still field, the clock runs to the
event's end, and the panel lists:

	Wave             2/5
	Hotan            Bronze 9 | Silver 3 | Gold 1
	Jangan           Bronze 0 | Silver 0 | Gold 0
	Next wave        4:12

One row per region already revealed (a wave's region is drawn only when
the wave starts), with the chests still standing there; in hunting
grounds, one row per announced ground instead, the newest wave first,
labelled with its region. Nothing about a
future wave's region, a chest's point or its contents is ever shown.

===========================================================================
*/
package treasurerush

import (
	"encoding/json"
	"fmt"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// counterUnit names what the gauge counts; summaryFormat is the
	// folded event's line (waves started, waves).
	counterUnit   = "chests"
	summaryFormat = "Wave %d/%d"
	// countsFormat is a row's standing chests.
	countsFormat = "Bronze %d | Silver %d | Gold %d"
)

/*
================
Handler.Display
================
*/
func (h Handler) Display(def servermission.EventDef, data json.RawMessage) servermission.EventProgress {
	params, err := paramsOf(def)
	if err != nil {
		return servermission.EventProgress{}
	}
	state, err := decodeState(data)
	if err != nil || len(state.Waves) == 0 {
		return servermission.EventProgress{}
	}
	done, failed, started := int64(0), int64(0), 0
	for _, c := range state.Chests {
		switch c.Status {
		case stateDestroyed:
			done++
		case stateFailed:
			failed++
		}
	}
	for _, wave := range state.Waves {
		if wave.Region != noRegion {
			started++
		}
	}
	total := int64(len(state.Waves)*params.waveSize()) - failed
	progress := servermission.EventProgress{Done: done, Total: max(total, done), EndsAtMs: state.EndsAtMs,
		Unit: counterUnit, Summary: fmt.Sprintf(summaryFormat, started, len(state.Waves))}
	progress.Details = append(progress.Details, servermission.DetailRow{Label: "Wave",
		Value: fmt.Sprintf("%d/%d", started, len(state.Waves))})
	if params.HuntingGrounds != nil {
		rows, zones := groundView(params, state)
		progress.Details, progress.Zones = append(progress.Details, rows...), zones
	} else {
		progress.Details = append(progress.Details, regionRows(params, state)...)
	}
	if next, ok := state.nextWave(); ok {
		progress.Details = append(progress.Details, servermission.DetailRow{Label: "Next wave", UntilMs: next})
	}
	return progress
}

/*
================
regionRows

One row per revealed region, in the order they were revealed. Only an
announced wave's chests count: a chest still being placed is not shown.
================
*/
func regionRows(params Params, state eventState) []servermission.DetailRow {
	var order []int
	standing := map[int]*[4]int{}
	for _, wave := range state.Waves {
		if wave.Status != waveAnnounced || standing[wave.Region] != nil {
			continue
		}
		order = append(order, wave.Region)
		standing[wave.Region] = &[4]int{}
	}
	for _, c := range state.Chests {
		wave := state.Waves[c.Wave]
		if wave.Status != waveAnnounced || (c.Status != stateStanding && c.Status != stateRemoving) {
			continue
		}
		standing[wave.Region][rarityOf(c.Rarity)]++
	}
	rows := make([]servermission.DetailRow, 0, len(order))
	for _, region := range order {
		rows = append(rows, countsRow(params.Regions[region].Name, standing[region]))
	}
	return rows
}

/*
================
eventState.nextWave

The next scheduled wave's start, when one remains.
================
*/
func (s eventState) nextWave() (int64, bool) {
	for _, wave := range s.Waves {
		if wave.Status == waveScheduled {
			return wave.DueAtMs, true
		}
	}
	return 0, false
}

/*
================
countsRow

A row of standing chests; none left (nil or all zero) mutes it.
================
*/
func countsRow(label string, counts *[4]int) servermission.DetailRow {
	if counts == nil {
		counts = &[4]int{}
	}
	tone := servermission.TonePlain
	if counts[monster.TreasureBronze]+counts[monster.TreasureSilver]+counts[monster.TreasureGolden] == 0 {
		tone = servermission.ToneMuted
	}
	return servermission.DetailRow{Label: label, Tone: tone, Value: fmt.Sprintf(countsFormat,
		counts[monster.TreasureBronze], counts[monster.TreasureSilver], counts[monster.TreasureGolden])}
}
