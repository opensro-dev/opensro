/*
===========================================================================

uniqueprepass_odds.go - the per-kill odds of a unique's prepass equipment

A unique kill first picks its own equipment (prepareUniqueDrops): a
non-repair batch, whose refused accessory picks are drawn again, then an
ordinary batch, whose refused picks are lost; a pick whose magic entry
gate fails is lost in both. Those pieces stand outside
the beta drop cap. The website's catalogue publishes each item's chance of
leaving a kill this way, counted from the same tables and counts the
planner rolls, so the site never re-derives the stage rules.

===========================================================================
*/

package action

import (
	"math"
	"sort"

	"opensro.online/server/internal/game/item/loot"
)

/*
================
UniquePrepassOdds

One unique's prepass: its spawn grade and base codename (the count rules,
UniqueDropCounts), the level and country its special table rolls at, its
tomb gear rate (1 elsewhere), and whether the constructor refuses a
codename (UniquePrepassRefuses through the item references).
================
*/
type UniquePrepassOdds struct {
	Rarity   uint8
	Codename string
	Level    uint8
	Country  uint8
	GearRate int
	Refuses  func(codename string) bool
}

/*
================
UniquePrepassChances

Each item's chance to leave one kill through the prepass equipment, highest
first. A pick of the non-repair batch is conditioned on not being refused
(the planner draws a refused pick again); a pick of the ordinary batch
yields a refused item never. A count is taken as even over its range: the
planner's 15-bit modulo draw is off by under 0.1% at these widths.
================
*/
func UniquePrepassChances(in UniquePrepassOdds) []loot.Chance {
	if !RollsUniqueDrops(in.Rarity) {
		return nil
	}
	table := loot.SpecialEquipmentChances(in.Level, in.Country)
	refused := 0.0
	for _, c := range table {
		if in.Refuses(c.Codename) {
			refused += c.Chance
		}
	}
	counts := UniqueDropCounts(in.Rarity, in.Codename)
	first := prepassCountRange(uniqueStageEquipment, counts)
	first.scale = max(in.GearRate, 1)
	second := prepassCountRange(uniqueStageRepairable, counts)
	var out []loot.Chance
	for _, c := range table {
		if in.Refuses(c.Codename) || c.Chance <= 0 || refused >= 1 {
			continue
		}
		// A pick that fails the magic entry gate is discarded, never drawn
		// again (prepareSelectedItem's special-equipment rule).
		kept := c.Chance * loot.EquipmentMagicEntry(c.Codename)
		miss := first.missAll(kept/(1-refused)) * second.missAll(kept)
		out = append(out, loot.Chance{Codename: c.Codename, Count: c.Count, Chance: 1 - miss})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Chance > out[j].Chance })
	return out
}

/*
================
prepassCount

A stage's count: even over min..max, each times scale.
================
*/
type prepassCount struct {
	min, max, scale int
}

/*
================
prepassCountRange

The count one stage draws (rollUniqueStage): a redraw over the rule's
range, a rule that differs from the default without one is its fixed
minimum, and otherwise the default's own range.
================
*/
func prepassCountRange(stage int, counts [uniqueStages]UniqueCount) prepassCount {
	rule, first := counts[stage], uniqueCountDefaults[stage]
	if rule.Redraw {
		return prepassCount{min: rule.Min, max: rule.Max, scale: 1}
	}
	if rule != first {
		return prepassCount{min: rule.Min, max: rule.Min, scale: 1}
	}
	return prepassCount{min: first.Min, max: first.Max, scale: 1}
}

/*
================
prepassCount.missAll

The chance every pick of the stage misses an item each pick yields with
chance p: the mean of (1 - p)^n over the stage's counts.
================
*/
func (c prepassCount) missAll(p float64) float64 {
	if c.max < c.min {
		return 1
	}
	sum := 0.0
	for n := c.min; n <= c.max; n++ {
		sum += math.Pow(1-p, float64(n*c.scale))
	}
	return sum / float64(c.max-c.min+1)
}
