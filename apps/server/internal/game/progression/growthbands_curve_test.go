/*
===========================================================================

growthbands_curve_test.go - the live shard's growth bands keep a smooth
level curve on the retail level table

The live shard's SRO_BETA_GROWTH_BANDS (config/shard-settings.json,
#606; the public default is native) is port-only tuning. What
it must never do is what the first bands did: make one level cost 84 times
the level before it (59 -> 60). Inside the beta bands every adjacent cost
stays within maxAdjacentLevelStep. The boosted top band runs through the
shard's character cap (90 on the live shard, issue #6106) so kills at cap
stay on the same curve as 89, not retail. Levels above the boosted range
earn the native kill count. The cost of a level is its at-level kills
under the bands: the native kill count levelKills over the band's
multiplier, exactly as applyExperience scales a gain.

===========================================================================
*/
package progression

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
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
topBoostedLevel

The last level covered by the highest fixed-multiplier band in the shard
profile (not a "pace" band).
================
*/
func topBoostedLevel(bands GrowthBands) int64 {
	var top int64
	for i := 0; i < bands.Count; i++ {
		band := bands.Band[i]
		if band.Multiplier == growthBandPace {
			continue
		}
		if band.Last > top {
			top = band.Last
		}
	}
	return top
}

/*
================
TestDefaultGrowthBandsKeepASmoothCurve

The bands the live shard deploys. Every adjacent pair inside the beta
bands stays within maxAdjacentLevelStep. The top boosted level keeps the
80-89 (or configured) multiplier through cap; only levels above that band
use the native kill count.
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
	capLevel := int64(LevelCap)
	if text := strings.TrimSpace(profile[EnvLevelCap]); text != "" {
		if n, err := strconv.ParseInt(text, 10, 64); err == nil && n > 0 {
			capLevel = n
		}
	}
	boostTop := topBoostedLevel(bands)
	if boostTop < capLevel {
		t.Fatalf("top boosted level %d is below shard cap %d; extend SRO_BETA_GROWTH_BANDS", boostTop, capLevel)
	}
	smoothUntil := min(boostTop, capLevel)
	for level := int64(1); level < smoothUntil; level++ {
		before := bandedLevelCost(t, levels, bands, level)
		after := bandedLevelCost(t, levels, bands, level+1)
		if step := after / before; step > maxAdjacentLevelStep {
			t.Errorf("level %d costs %.1f kills, %.2fx level %d's %.1f (max %.0fx)",
				level+1, after, step, level, before, maxAdjacentLevelStep)
		}
	}
	nativeFrom := max(boostTop+1, capLevel+1)
	for level := nativeFrom; level < 100; level++ {
		native, ok := levelKills(levels, level)
		if !ok {
			continue
		}
		if cost := bandedLevelCost(t, levels, bands, level); cost != native {
			t.Errorf("level %d costs %.1f kills under the bands, want the native %.1f (retail grind)",
				level, cost, native)
		}
	}
}
