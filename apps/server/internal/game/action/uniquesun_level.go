/*
===========================================================================

uniquesun_level.go - the Sun draw of the level 93+ uniques

Port-only, custom (owner 2026-12-17). The guaranteed seal reward
(prepareUniqueSeals) rolls every unique at the level cap's degree, but
its Sun follows a table (uniqueSunChances) that names nine uniques from
level 20 to 90. So a level 20 unique could pay a degree 10 Sun while the
level 93-100 ones (the four beasts, Flame Master, Ghost Sereness)
never did. With SRO_UNIQUE_HIGH_LEVEL_SUN on, a field unique of level 93
or more that the table leaves out draws a Sun at 5%, Captain Ivy's and
Uruchi's chance. A table entry always wins, and instance copies (the
_CLON, _L2 and _L3 rows the table leaves out on purpose) still draw
none. Off, only the table draws a Sun.

===========================================================================
*/

package action

import "strings"

const (
	// uniqueHighLevelSunFirstLevel is the first unique level the rule
	// covers: above Demon Shaitan (90, the table's highest), from
	// Ghost Sereness (93) up.
	uniqueHighLevelSunFirstLevel uint8 = 93
	// uniqueHighLevelSunChance is the rule's Sun chance in
	// uniqueSunChanceDomain units: 5%, one kill in twenty.
	uniqueHighLevelSunChance uint32 = 500
)

// uniqueInstanceCopyMarks mark the instance copies of a unique, which
// draw no Sun (uniqueSunChances' header).
var uniqueInstanceCopyMarks = []string{"_CLON", "_L2", "_L3"}

/*
================
uniqueHighLevelSun

The rule's Sun chance for a unique the table leaves out, and whether it
has one: a field unique of level 93 or more.
================
*/
func uniqueHighLevelSun(codename string, level uint8) (uint32, bool) {
	if level < uniqueHighLevelSunFirstLevel {
		return 0, false
	}
	for _, mark := range uniqueInstanceCopyMarks {
		if strings.Contains(codename, mark) {
			return 0, false
		}
	}
	return uniqueHighLevelSunChance, true
}

/*
================
UniqueHighLevelSunRule

The rule as the catalogue publishes it: its first level, its chance in
per-10000 units and the codename marks it skips.
================
*/
func UniqueHighLevelSunRule() (firstLevel uint8, chance uint32, skips []string) {
	return uniqueHighLevelSunFirstLevel, uniqueHighLevelSunChance, append([]string(nil), uniqueInstanceCopyMarks...)
}
