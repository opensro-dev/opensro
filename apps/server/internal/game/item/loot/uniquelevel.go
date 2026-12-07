/*
===========================================================================

uniquelevel.go - the level every unique's equipment tables roll at

Port-only, not native (owner 2026-11-30, replacing the top-band rule of
2026-10-25/26). A unique's reward tables are built for its own level, so a
capped hunter looting Tiger Girl (level 20) received degree-3 gear even once
the level-gap exemption admitted the kill. The owner's rule: with
SRO_UNIQUE_MAX_LEVEL_LOOT on, every unique rolls its equipment at the
level cap's degree - degree 9 at cap 90, degree 10 at cap 100 and degree 11
at cap 110 - whatever the unique's own level. Off is the native table.

The cap's degree only exists once the optional cap-110 catalog (cap110.go)
fills a class row for a cap above the native 90; without it the highest
degree that can drop is the native one, so the rule falls back to it. No
degree is named by the caller: the level cap alone decides.

===========================================================================
*/
package loot

// expansionMonsterLevelCap is the highest monster level the optional
// cap-110 catalog adds; the level cap's own expansion level.
const expansionMonsterLevelCap uint8 = 110

// NativeDropLevel is the native catalog's highest drop level (90, degree 9).
// The action package clamps a unique's equipment level to it while
// SRO_ABOVE_DEGREE9_DROPS_OFF runs, so no degree above it can drop.
const NativeDropLevel = nativeMonsterLevelCap

// cap110Installed reports that InitCap110 published the expansion catalog.
// The catalog itself is the same kind of startup-owned table.
var cap110Installed bool

/*
================
UniqueCapDropLevel

The level every unique's equipment tables roll at while
SRO_UNIQUE_MAX_LEVEL_LOOT is on. The native cap (90) and an unset cap (0)
give the native level. A higher cap uses its own level only when the cap-110
catalog is installed and fills that level's class row; otherwise it falls
back to the native 90, the highest degree that can drop.
================
*/
func UniqueCapDropLevel(levelCap uint8) uint8 {
	if levelCap <= nativeMonsterLevelCap {
		return nativeMonsterLevelCap
	}
	if cap110Installed {
		if _, ok := SpecialEquipmentGroup(levelCap); ok {
			return levelCap
		}
	}
	return nativeMonsterLevelCap
}
