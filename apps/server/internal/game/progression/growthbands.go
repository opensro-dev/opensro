/*
===========================================================================

growthbands.go - the beta EXP and SP multiplier by level band (port-only,
not native)

SRO_BETA_GROWTH_BANDS takes ascending ranges. "pace" keeps the level-1
pace, a whole multiplier scales the native gain, and "kills=8..58"
interpolates the expected number of at-level kills at each level.
The last form uses the actual EXP table, so a change of band need not
cause an abrupt grind. Unlisted levels use native gain. An empty list
keeps the original all-pace beta. Skill EXP uses the same multiplier
before SkillExpRate.

The bands live in a fixed array so GrowthRates stays comparable and
switching back is still unsetting a variable and restarting the world.

===========================================================================
*/
package progression

import (
	"fmt"
	"os"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/enterworld"
)

// EnvBetaGrowthBands overrides the per-level-band growth multipliers.
const EnvBetaGrowthBands = "SRO_BETA_GROWTH_BANDS"

// maxGrowthBands bounds the band list.
const maxGrowthBands = 8

// maxBandMultiplier bounds a fixed band multiplier.
const maxBandMultiplier = 10_000

// growthBandPace marks a band that keeps the level-1 pace.
const growthBandPace = 0

const targetPrefix = "kills="

/*
================
GrowthBand

A nonzero FirstKills selects the kill target curve. Otherwise use a fixed
multiplier or the level-1 pace.
================
*/
type GrowthBand struct {
	First, Last           int64
	Multiplier            int64
	FirstKills, LastKills int64
}

/*
================
GrowthBands

The parsed bands in level order; Count 0 means every level keeps the pace.
================
*/
type GrowthBands struct {
	Count int
	Band  [maxGrowthBands]GrowthBand
}

/*
================
ParseGrowthBands

Strict: bands must be ascending, non-overlapping, within level 1..
ExpansionLevelCap. A target range must be positive and nondecreasing.
An empty text is the all-pace default. Bands stop
at the expansion level even though the max level can name more
(#5013): a level no band covers earns the native gain, so a max past
110 needs no band.
================
*/
func ParseGrowthBands(text string) (GrowthBands, error) {
	var bands GrowthBands
	text = strings.TrimSpace(text)
	if text == "" {
		return bands, nil
	}
	last := int64(0)
	for _, part := range strings.Split(text, ",") {
		span, rule, ok := strings.Cut(strings.TrimSpace(part), ":")
		if !ok {
			return GrowthBands{}, fmt.Errorf("%s: %q needs <first>-<last>:<rule>", EnvBetaGrowthBands, part)
		}
		lo, hi, ok := strings.Cut(span, "-")
		if !ok {
			return GrowthBands{}, fmt.Errorf("%s: %q needs a level range", EnvBetaGrowthBands, part)
		}
		first, err1 := strconv.ParseInt(strings.TrimSpace(lo), 10, 64)
		end, err2 := strconv.ParseInt(strings.TrimSpace(hi), 10, 64)
		if err1 != nil || err2 != nil || first < 1 || end < first || end > ExpansionLevelCap || first <= last {
			return GrowthBands{}, fmt.Errorf("%s: %q is not an ascending range within 1-%d", EnvBetaGrowthBands, part, ExpansionLevelCap)
		}
		band, err := parseGrowthRule(first, end, strings.ToLower(strings.TrimSpace(rule)))
		if err != nil {
			return GrowthBands{}, fmt.Errorf("%s: %q: %w", EnvBetaGrowthBands, part, err)
		}
		if bands.Count == maxGrowthBands {
			return GrowthBands{}, fmt.Errorf("%s: at most %d bands", EnvBetaGrowthBands, maxGrowthBands)
		}
		bands.Band[bands.Count] = band
		bands.Count++
		last = end
	}
	return bands, nil
}

/*
================
parseGrowthRule
================
*/
func parseGrowthRule(first, last int64, rule string) (GrowthBand, error) {
	band := GrowthBand{First: first, Last: last}
	if rule == "pace" {
		return band, nil
	}
	if raw, ok := strings.CutPrefix(rule, targetPrefix); ok {
		a, b, found := strings.Cut(raw, "..")
		lo, e1 := strconv.ParseUint(a, 10, 32)
		hi, e2 := strconv.ParseUint(b, 10, 32)
		if !found || e1 != nil || e2 != nil || lo == 0 || hi < lo || (first == last && hi != lo) {
			return GrowthBand{}, fmt.Errorf("expected a positive, nondecreasing kill range")
		}
		band.FirstKills, band.LastKills = int64(lo), int64(hi)
		return band, nil
	}
	n, err := strconv.ParseInt(rule, 10, 64)
	if err != nil || n < 1 || n > maxBandMultiplier {
		return GrowthBand{}, fmt.Errorf("expected pace, kills=first..last or 1-%d", maxBandMultiplier)
	}
	band.Multiplier = n
	return band, nil
}

/*
================
GrowthBand.targetRate

A relative target, before party, skill and monster bonuses. Never
penalize native gains or amplify a malformed table beyond the fixed
band limit. A single level has identical endpoints.
================
*/
func (b GrowthBand) targetRate(levels enterworld.LevelDataSource, level int64) float64 {
	if levels == nil {
		return 1
	}
	kills, ok := levelKills(levels, level)
	if !ok {
		return 1
	}
	fraction := float64(level-b.First) / float64(max(1, b.Last-b.First))
	target := float64(b.FirstKills) + fraction*float64(b.LastKills-b.FirstKills)
	return min(float64(maxBandMultiplier), max(1.0, kills/target))
}

/*
================
GrowthBandsFromEnv
================
*/
func GrowthBandsFromEnv() (GrowthBands, error) {
	return ParseGrowthBands(os.Getenv(EnvBetaGrowthBands))
}

/*
================
GrowthBands.multiplier

The gain multiplier at this level: the band's curve or fixed rate, the
level-1 pace for a pace band (and for every level when no band is set),
or 1 (native) for a level no band covers.
================
*/
func (b GrowthBands) multiplier(levels enterworld.LevelDataSource, level int64) float64 {
	if b.Count == 0 {
		return levelPace(levels, level)
	}
	for i := 0; i < b.Count; i++ {
		band := b.Band[i]
		if level < band.First || level > band.Last {
			continue
		}
		if band.FirstKills > 0 {
			return band.targetRate(levels, level)
		}
		if band.Multiplier == growthBandPace {
			return levelPace(levels, level)
		}
		return float64(band.Multiplier)
	}
	return 1
}

/*
================
GrowthBands.Describe

The bands in plain words for the public rules page.
================
*/
func (b GrowthBands) Describe() string {
	if b.Count == 0 {
		return "Every level levels about as fast as level 1."
	}
	parts := make([]string, 0, b.Count)
	for i := 0; i < b.Count; i++ {
		band := b.Band[i]
		rule := fmt.Sprintf("%d times the retail rate", band.Multiplier)
		if band.FirstKills > 0 {
			rule = fmt.Sprintf("about %d to %d same-level kills per level", band.FirstKills, band.LastKills)
		} else if band.Multiplier == growthBandPace {
			rule = "about as fast as level 1"
		}
		parts = append(parts, fmt.Sprintf("levels %d-%d: %s", band.First, band.Last, rule))
	}
	return "Experience and skill points by level band: " + strings.Join(parts, "; ") + "."
}
