/*
===========================================================================

highlevelseals.go - an optional rare (SoX) roll for monsters of level 95-110

Port-only, not native (owner 2026-11-25, #4393: "make it default off, and
off on server"). Neither original server rolls a rare item above level 94:
the vSRO and ISRO-R _RefDropClassSel_RareEquip rows are empty from 95
through 180 (scripts/data/loot/*-drops-source.json), and the ISRO-R reward
groups that hold degree-10 seals (73-76, 95) are assigned only to monsters
v1.150 lacks, with every assignment's service byte off. So B4 and the
cap-110 field roll no seal at all.

SRO_HIGH_LEVEL_SEALS fills each empty rare row from 95 to 110 with the
Seal of Star of the degree the level's ordinary row already drops
(SealGroupAt, the unique seal reward's rule), at the probability of
the highest native rare row (level 94's 0.2689% in the shipped catalog).
Owner 2026-11-30: the level's Seal of Moon joins it, taking the trace
slice the shipped table itself gives a second seal tier beside a Star -
the level-90 native row carries a degree-9 Sun at 29 of its 2717 - so the
total mass is unchanged and Sun alone stays a unique and alchemy reward.
Inference: a native row would have carried on the level-94 pattern, a Star
of the level's own degree at the same mass. With the cap-110 catalog
installed that is degree 10 through 101 and degree 11 from 102 (its
mirrored ordinary rows); without it, degree 10. "off" leaves every row
native.

Owner 2026-12-06: ordinary degree-10 monsters (Roc Mountain, the Jangan
cave, Alexandria, the Forgotten World) drop their Seal of Moon too, never
a Seal of Sun. The native rows of levels 91-94 hold only the degree-10
Star; on, each such Star-only row takes the same Moon slice, again at an
unchanged total mass. (Owner 2026-12-24: SRO_FIELD_SUN_KILLS gives them a Sun by a
roll of its own, action/fieldsun.go; these rows still hold none.)

===========================================================================
*/
package loot

import (
	"os"
	"strings"
)

// EnvHighLevelSeals switches the level 95-110 seal roll, and the Moon
// slice of the native Star-only rows, on.
const EnvHighLevelSeals = "SRO_HIGH_LEVEL_SEALS"

const (
	// highLevelSealLastLevel is the highest level the rule fills: the
	// cap-110 field's top monster level.
	highLevelSealLastLevel = 110
	// sealTierStar is SealGroupAt's Star tier.
	sealTierStar = 0
	// sealTierMoon is SealGroupAt's Moon tier.
	sealTierMoon = 1
	// highLevelSealMoonMass is a filled row's Moon slice: the level-90
	// native row's second-tier slice (a degree-9 Sun at threshold 29
	// beside its degree-10 Star at 2717). Pinned by
	// TestHighLevelSealsMoonSliceMatchesNativeTrace.
	highLevelSealMoonMass = 29
)

/*
================
HighLevelSealsEnabled
================
*/
func HighLevelSealsEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvHighLevelSeals))) {
	case "1", "on", "true":
		return true
	}
	return false
}

/*
================
InitHighLevelSeals

Startup only, after InitCap110: the rows follow whichever ordinary table
is installed. Off leaves the catalog untouched.
================
*/
func InitHighLevelSeals(enabled bool) {
	if !enabled {
		return
	}
	equipment = withHighLevelSeals(equipment)
}

/*
================
withHighLevelSeals

A copy of c in which every native rare row that holds only its level's
Star rolls that Star at its own mass less the Moon's trace slice and the
level's Moon at the rest, and every empty row above the highest native
row, up to highLevelSealLastLevel, does the same at that row's mass. Other
native rows, and every row of the ordinary table, are shared unchanged.
================
*/
func withHighLevelSeals(c equipmentCatalog) equipmentCatalog {
	rare := c.classes[1]
	template := -1
	for level := len(rare) - 1; level >= 0; level-- {
		if len(rare[level]) > 0 {
			template = level
			break
		}
	}
	if template < 0 {
		return c
	}
	mass := rare[template][len(rare[template])-1].threshold
	next := append([][]classThreshold(nil), rare...)
	for level := 0; level < len(next) && level < highLevelSealLastLevel; level++ {
		if row, ok := c.sealRow(uint8(level+1), next[level], mass, level > template); ok {
			next[level] = row
		}
	}
	c.classes[1] = next
	return c
}

/*
================
sealRow

The Star and Moon row for level, or false when the level keeps native: a
row that is neither the level's lone Star nor (above the native rows) an
empty one, or a level with no Star class. A Star-only row keeps its own
mass; an empty row takes the template's.
================
*/
func (c equipmentCatalog) sealRow(level uint8, native []classThreshold, mass uint32, above bool) ([]classThreshold, bool) {
	star, ok := c.sealGroupAt(level, sealTierStar)
	if !ok {
		return nil, false
	}
	switch {
	case above && len(native) == 0:
	case len(native) == 1 && native[0].group == star:
		mass = native[0].threshold
	default:
		return nil, false
	}
	moon, ok := c.sealGroupAt(level, sealTierMoon)
	if !ok || mass <= highLevelSealMoonMass {
		return []classThreshold{{group: star, threshold: mass}}, true
	}
	return []classThreshold{
		{group: star, threshold: mass - highLevelSealMoonMass},
		{group: moon, threshold: mass},
	}, true
}
