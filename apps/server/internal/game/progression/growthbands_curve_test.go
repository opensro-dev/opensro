/*
===========================================================================

growthbands_curve_test.go - the live shard's growth bands keep a smooth
level curve on the retail level table

The live shard keeps the deliberate level 90 step. Test the optional
Road curve separately, without making it the beta default.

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
const wallLevel = 90
const roadTrialBands = "1-59:pace,60-69:1639,70-79:1215,80-89:748,90-91:kills=96..170,92-93:kills=300..525,94-95:kills=900..1500,96-100:kills=2400..6000"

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

The last level covered by the highest configured boosted band in the shard
profile (not a "pace" band).
================
*/
func topBoostedLevel(bands GrowthBands) int64 {
	var top int64
	for i := 0; i < bands.Count; i++ {
		band := bands.Band[i]
		if band.Multiplier == growthBandPace && band.FirstKills == 0 {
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
bands stays within maxAdjacentLevelStep. Boosts extend through cap.
Only levels above that band use the native kill count.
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
	rate, err := strconv.ParseInt(profile[EnvBetaSkillExpRate], 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	checkRoadProfile(t, levels, profile, bands)
	floor, err := ParseBetaGrowthSetting(EnvHuntSkillFloor, profile[EnvHuntSkillFloor])
	if err != nil {
		t.Fatal(err)
	}
	rates := GrowthRates{Enabled: true, Bands: bands, SkillExpRate: rate, HuntSkillFloor: floor}
	checkBetaSkillBudget(t, levels, rates, capLevel)
	for level := int64(1); level <= capLevel; level++ {
		xp, skill := rates.HuntRewards(levels, level, 1_000, 100)
		regular, unchanged := paidRewards(rates, levels, level, 1_000, 100)
		if xp != regular || (level < wallLevel && skill != unchanged) || (level >= wallLevel && skill != 5*SkillExpPerSP) {
			t.Fatalf("unexpected beta hunt at level %d: EXP %d, skill EXP %d", level, xp, skill)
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
		if after+1e-6 < before {
			t.Errorf("at-level effort fell from %.2f to %.2f at level %d", before, after, level+1)
		}
		if step := after / before; step > maxAdjacentLevelStep && level+1 != wallLevel {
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

/*
================
TestKillTargetRewardsUseTheLevelTable

At level 50 a normal monster awards 1,000 XP against 400,000
required. Interpolate the target, not the multiplier. Runtime,
quest catalogue and pet pace must use the same curve.
================
*/
func TestKillTargetRewardsUseTheLevelTable(t *testing.T) {
	for _, bad := range []string{"1-2:kills=0..4", "1-2:kills=4..3", "1-1:kills=1..2", "1-2:kills=1", "1-2:kills=2..3..4", "1-2:kills=x..5", "1-2:kills=3..4294967296"} {
		if _, err := ParseGrowthBands(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
	rates := GrowthRates{Enabled: true, SkillExpRate: 2, Bands: mustBands(t, "49-51:kills=10..30")}
	if pace := rates.ExpPace(growthLevels{}, 50); pace != 20 {
		t.Fatalf("pace %g", pace)
	}
	exp, sp := paidRewards(rates, growthLevels{}, 50, 1000, 10)
	if exp != 20000 || sp != 400 {
		t.Fatalf("reward %d/%d", exp, sp)
	}
	if loss, spLoss := paidRewards(rates, growthLevels{}, 50, -123, -4); loss != -123 || spLoss != -4 {
		t.Fatalf("scaled losses %d/%d", loss, spLoss)
	}
	if rates.ExpPace(growthLevels{}, 49) != 1 || rates.ExpPace(nil, 50) != 1 {
		t.Fatal("missing data must use native pace")
	}
	if !strings.Contains(rates.Bands.Describe(), "about 10 to 30 same-level kills per level") {
		t.Fatal(rates.Bands.Describe())
	}
	if got := mustBands(t, "50-50:kills=500..500").multiplier(growthLevels{}, 50); got != 1 {
		t.Fatal(got)
	}
}

/*
================
checkBetaSkillBudget

Model a solo normal monster worth the level's EXP basis and 100 skill
EXP, with no mastery gap. Carry over excess XP and fractional SP between
levels. This is a fixed balance benchmark, not a forecast of player builds.
================
*/
func checkBetaSkillBudget(t *testing.T, levels enterworld.LevelDataSource, rates GrowthRates, capLevel int64) {
	t.Helper()
	var carry, skillExp, mastery int64
	for level := int64(1); level < capLevel; level++ {
		need, ok := levels.ExpRequired(level)
		basis, hasBasis := levels.MonsterExpBasis(level)
		cost, hasCost := levels.SkillPointCost(level)
		if !ok || !hasBasis || !hasCost || basis <= 0 {
			t.Fatalf("missing balance data at level %d", level)
		}
		xp, skill := rates.HuntRewards(levels, level, basis, 100)
		if xp <= 0 || skill <= 0 {
			t.Fatalf("no progression at level %d", level)
		}
		kills := max(0, (need-carry+xp-1)/xp)
		carry += kills*xp - need
		skillExp += kills * skill
		mastery += cost
	}
	points := skillExp / SkillExpPerSP
	t.Logf("level %d, zero gap: %d SP, %d after three masteries", capLevel, points, points-3*mastery)
	if capLevel == 100 && (points < 1_430_000 || points > 1_440_000 || points-3*mastery < 1_070_000) {
		t.Fatalf("review level 100 skill budget: %d SP, %d per mastery", points, mastery)
	}
	if capLevel == 90 && (points < 420_000 || points > 430_000 || points-3*mastery < 200_000) {
		t.Fatalf("review level 90 skill budget: %d SP, %d per mastery", points, mastery)
	}
}

/*
================
checkRoadProfile

checkRoadProfile protects the current beta pace and exercises the opt-in profile.
================
*/
func checkRoadProfile(t *testing.T, levels enterworld.LevelDataSource, profile map[string]string, bands GrowthBands) {
	t.Helper()
	if profile["SRO_ROAD_TO_100"] == "on" || profile[EnvBetaQuestBands] != "" {
		t.Fatal("Road contracts and independent quest rates are off on this shard")
	}
	for level := int64(wallLevel); level <= 100; level++ {
		if got := int(bandedLevelCost(t, levels, bands, level) + 0.5); got != 20160 {
			t.Errorf("live cost at %d changed to %d", level, got)
		}
	}
	t.Setenv(EnvBetaQuestBands, profile[EnvBetaGrowthBands])
	bands = mustBands(t, roadTrialBands)
	rates := GrowthRates{Enabled: true, Bands: bands}
	quests, err := rates.QuestRatesFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	targets := []int{96, 170, 300, 525, 900, 1500, 2400, 3300, 4200, 5100, 6000}
	for i, want := range targets {
		level := int64(90 + i)
		if got := int(bandedLevelCost(t, levels, bands, level) + 0.5); got != want {
			t.Errorf("hunt %d costs %d, want %d", level, got, want)
		}
		if got := int(bandedLevelCost(t, levels, quests.Bands, level) + 0.5); got != 20160 {
			t.Errorf("ordinary quest pricing moved at %d: %d", level, got)
		}
	}
	for l := int64(1); l < 90; l++ {
		if rates.ExpPace(levels, l) != quests.ExpPace(levels, l) {
			t.Fatalf("early pace differs at %d", l)
		}
	}
}

/*
================
TestQuestPricingOverride

TestQuestPricingOverride rejects malformed settings and preserves vanilla rewards.
================
*/
func TestQuestPricingOverride(t *testing.T) {
	for _, test := range []struct {
		bands   string
		enabled bool
		want    int64
		invalid bool
	}{
		{"", true, 20, false}, {"1-99:3", true, 30, false}, {"1-99:3", false, 10, false}, {"90-80:1", true, 0, true},
	} {
		t.Setenv(EnvBetaQuestBands, test.bands)
		rates := GrowthRates{Enabled: test.enabled, Bands: mustBands(t, "1-99:2")}
		quest, err := rates.QuestRatesFromEnv()
		if (err != nil) != test.invalid {
			t.Fatalf("override %q: %v", test.bands, err)
		}
		if test.invalid {
			continue
		}
		if xp, _ := paidRewards(quest, nil, 90, 10, 0); xp != test.want {
			t.Fatalf("grant %d, want %d", xp, test.want)
		}
	}
}
