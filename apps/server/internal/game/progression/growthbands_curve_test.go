/*
===========================================================================

growthbands_curve_test.go - the live shard's growth bands keep a smooth
level curve on the retail level table

The live shard's SRO_BETA_GROWTH_BANDS (config/shard-settings.json,
#606; the public default is native) is port-only tuning. What
it must never do is what the first bands did: make one level cost 84 times
the level before it (59 -> 60). Inside the beta bands (levels 1-89) every
adjacent cost stays within maxAdjacentLevelStep. From level 90 the shard
keeps the retail grind (owner 2026-11-30, with the 100 cap): no band
covers 90-99, so those levels cost exactly the native kill count. The cost
of a level is its at-level kills under the bands: the native kill count
levelKills over the band's multiplier, exactly as applyExperience scales
a gain.

===========================================================================
*/
package progression

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/testsupport/clientdata"
)

// maxAdjacentLevelStep bounds one level's cost over the level before it.
const maxAdjacentLevelStep = 2.0

// shardProfile is the live shard's settings, relative to this package.
var shardProfile = filepath.Join("..", "..", "..", "config", "shard-settings.json")

/*
================
bandedLevelCost

At-level kills for level -> level+1 under bands.
================
*/
func bandedLevelCost(t *testing.T, levels enterworld.LevelDataSource, bands GrowthBands, level int64) float64 {
	t.Helper()
	kills, ok := levelKills(levels, level)
	if !ok {
		t.Fatalf("level %d has no level-table row", level)
	}
	return kills / bands.multiplier(levels, level)
}

/*
================
TestDefaultGrowthBandsKeepASmoothCurve

The bands the live shard deploys. Every adjacent pair inside the beta
bands (1..89) stays within maxAdjacentLevelStep, which covers the band
edges between boosted levels; the 89 -> 90 step out of the boost is the
deliberate return to the retail grind, and levels 90..99 are pinned to
exactly the native kill count instead (no band, the 100 cap).
================
*/
func TestDefaultGrowthBandsKeepASmoothCurve(t *testing.T) {
	clientdata.RequireGameData(t)
	levels := enterworld.NewTextdataLevels(clientdata.RetailTextdataDir(t))
	data, err := os.ReadFile(shardProfile)
	if err != nil {
		t.Fatal(err)
	}
	var profile map[string]string
	if err := json.Unmarshal(data, &profile); err != nil {
		t.Fatalf("shard-settings.json: %v", err)
	}
	bands, err := ParseGrowthBands(profile[EnvBetaGrowthBands])
	if err != nil {
		t.Fatalf("live shard bands: %v", err)
	}
	for level := int64(1); level < 89; level++ {
		before := bandedLevelCost(t, levels, bands, level)
		after := bandedLevelCost(t, levels, bands, level+1)
		if step := after / before; step > maxAdjacentLevelStep {
			t.Errorf("level %d costs %.1f kills, %.2fx level %d's %.1f (max %.0fx)",
				level+1, after, step, level, before, maxAdjacentLevelStep)
		}
	}
	for level := int64(90); level < 100; level++ {
		native, ok := levelKills(levels, level)
		if !ok {
			t.Fatalf("level %d has no level-table row", level)
		}
		if cost := bandedLevelCost(t, levels, bands, level); cost != native {
			t.Errorf("level %d costs %.1f kills under the bands, want the native %.1f (retail grind)",
				level, cost, native)
		}
	}
}
