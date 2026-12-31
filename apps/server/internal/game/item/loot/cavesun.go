/*
===========================================================================

cavesun.go - D9 Sun selector for Jangan Cave (beta, port-only)

===========================================================================
*/
package loot

/*
================
RareRules

Loot, the seal expectation cache and the catalogue share this selector.
================
*/
type RareRules struct {
	Band          bool
	SunMultiplier int
	SunCurveFix   bool
	CaveSun       bool
}

/*
================
row

Keep every existing class on its original rolls. Only the unused tail of
the existing attempt can gain a D9 Sun. Never mutate a shared class row.
================
*/
func (rules RareRules) row(level uint8) ([]classThreshold, bool) {
	row, ok := composedRareRow(level, rules.Band, rules.SunMultiplier, rules.SunCurveFix)
	if !ok || !rules.CaveSun || !rules.Band || level <= sunScaleMaxLevel || sunClassGroup < 0 {
		return row, ok
	}
	source, found := composedRareRow(sunScaleMaxLevel, rules.Band, rules.SunMultiplier, rules.SunCurveFix)
	if !found {
		return row, ok
	}
	return extendCaveSun(row, source), ok
}

/*
================
extendCaveSun

groupAt uses inclusive thresholds. In particular 0..29 covers 30
outcomes. Never duplicate a future native class or squeeze another
class to make room.
================
*/
/*
================
extendCaveSun
================
*/
func extendCaveSun(row, source []classThreshold) []classThreshold {
	var start, lower uint32
	for _, c := range row {
		if c.group == sunClassGroup || c.threshold >= thresholdScale-1 {
			return row
		}
		start = c.threshold + 1
	}
	for _, c := range source {
		if c.group != sunClassGroup {
			lower = c.threshold + 1
			continue
		}
		end := start + c.threshold - lower
		if c.threshold < lower || end >= thresholdScale {
			return row
		}
		return append(row[:len(row):len(row)], classThreshold{group: sunClassGroup, threshold: end})
	}
	return row
}
