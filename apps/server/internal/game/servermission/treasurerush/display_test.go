/*
===========================================================================

display_test.go - the Treasure Rush's gauge and panel

The panel shows the current wave, one row per revealed region with the
chests still standing there by rarity, and the next wave's countdown;
it never names a region before its wave starts, and stays within the
engine's row and byte limits at the largest configuration.

===========================================================================
*/
package treasurerush

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/game/servermission"
)

// detailValueBytes is the engine's cut of a detail value (view.go).
const detailValueBytes = 64

/*
================
TestRushPanelRevealsRegionsAsTheirWavesStart
================
*/
func TestRushPanelRevealsRegionsAsTheirWavesStart(t *testing.T) {
	h := newHarnessOf(t, 1, rushParams())
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	state := h.state(divisionA, instance)
	region := testRegions[state.Waves[0].Region].Name
	h.world.destroy(divisionA, Key(instance, 0), "Rebrax", t0+4*tickMs)
	h.world.destroy(divisionA, Key(instance, 1), "Rebrax", t0+4*tickMs)
	h.run(divisionA, t0+4*tickMs, t0+4*tickMs)
	progress := h.display(divisionA, instance)
	want := []servermission.DetailRow{
		{Label: "Wave", Value: "1/5"},
		{Label: region, Value: "Bronze 14 | Silver 4 | Gold 0"},
		{Label: "Next wave", UntilMs: state.Waves[1].DueAtMs},
	}
	if fmt.Sprint(progress.Details) != fmt.Sprint(want) {
		t.Fatalf("details = %+v, want %+v", progress.Details, want)
	}
	if progress.Unit != "chests" || progress.Summary != "Wave 1/5" {
		t.Fatalf("unit %q, summary %q", progress.Unit, progress.Summary)
	}
	if progress.Done != 2 || progress.Total != 100 || progress.EndsAtMs != state.EndsAtMs {
		t.Fatalf("progress = %+v", progress)
	}
	h.run(divisionA, t0+5*tickMs, state.Waves[1].DueAtMs+2*tickMs)
	progress = h.display(divisionA, instance)
	if len(progress.Details) != 4 || progress.Details[0].Value != "2/5" || progress.Details[3].Label != "Next wave" {
		t.Fatalf("details after wave 2 = %+v", progress.Details)
	}
}

/*
================
TestRushPanelFitsTheEngineLimits

The largest configuration (maxWaves distinct regions, the longest
names, two-digit counts) stays within DetailRowsMax rows and the value
cut.
================
*/
func TestRushPanelFitsTheEngineLimits(t *testing.T) {
	params := rushParams()
	params.Waves, params.DurationMinutes, params.WaveIntervalMinutes = maxWaves, maxWaves+1, 1
	params.Regions = nil
	for i := range maxWaves {
		params.Regions = append(params.Regions, RegionParams{Name: fmt.Sprintf("Region %016d", i), Field: fmt.Sprint(i)})
	}
	params.Chests.Bronze.PerWave, params.Chests.Silver.PerWave, params.Chests.Golden.PerWave = 20, 20, 20
	state := eventState{EndsAtMs: 1, Last: noRegion}
	for wave := range params.Waves {
		state.Waves = append(state.Waves, waveState{Region: wave, Status: waveAnnounced})
		for range params.waveSize() {
			state.Chests = append(state.Chests, chestState{Wave: wave, Rarity: "bronze", Status: stateStanding})
		}
	}
	state.Waves[maxWaves-1].Status = waveScheduled
	data, err := encode(state)
	if err != nil {
		t.Fatal(err)
	}
	def := defOf(t, params)
	progress := Handler{}.Display(def, data)
	if len(progress.Details) > servermission.DetailRowsMax {
		t.Fatalf("%d rows, the engine shows %d", len(progress.Details), servermission.DetailRowsMax)
	}
	for _, row := range progress.Details {
		if len(row.Value) > detailValueBytes || len(row.Label) > detailValueBytes {
			t.Fatalf("row %+v is over %d bytes", row, detailValueBytes)
		}
	}
}
