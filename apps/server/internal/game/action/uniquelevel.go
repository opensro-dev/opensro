/*
===========================================================================

uniquelevel.go - the level a unique's equipment tables roll at

With SRO_UNIQUE_MAX_LEVEL_LOOT on (port-only, not native) every unique
rolls its equipment at the level cap's degree instead of its own level.
The rule lives here, apart from the kill planner, because two readers need
it: the GameWorld's loot (monsterloot.go, monsterunique.go) and the
website's catalogue (internal/catalogue), which must publish the tables a
unique really rolls.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

// maxLevelCapByte is the largest shard level cap a byte-keyed loot table can
// name. The configured caps (90, 100, 110) are far below it; the clamp only
// keeps a malformed value from wrapping.
const maxLevelCapByte int64 = 255

// levelsPerDegree is the width of one equipment degree's level band: degree
// d covers levels 10(d-1)+1..10d, so its top level is 10d.
const levelsPerDegree uint8 = 10

/*
================
UniqueLootLevel

What decides the level-cap table: the shard's level cap
(SRO_LEVEL_CAP), the named loot degree (SRO_UNIQUE_LOOT_DEGREE, 0 for the
cap's), whether SRO_ABOVE_DEGREE9_DROPS_OFF runs, and the catalogue lookup
(nil is loot.UniqueCapDropLevel; a test injects a stub).
================
*/
type UniqueLootLevel struct {
	LevelCap        int64
	LootDegree      uint8
	AboveDegree9Off bool
	Resolve         func(levelCap uint8) uint8
}

/*
================
UniqueTableLevel

The level every unique rolls its equipment at while
SRO_UNIQUE_MAX_LEVEL_LOOT runs: the level cap's degree
(loot.UniqueCapDropLevel: 90 native, 100 at cap 100, 110 with the cap-110
catalog), whatever the unique's own level, so a level-120 unique at cap 90
rolls at 90. A named loot degree's top level stands in for the cap (degree
10 rolls as cap 100). While SRO_ABOVE_DEGREE9_DROPS_OFF runs the level is
clamped to the native 90, so that switch keeps its own rule. Port-only,
not native (owner 2026-11-30, replacing the top-band rule): the level-gap
exemption admitted the capped hunter's kill, and now every unique pays the
cap's table for it.
================
*/
func UniqueTableLevel(in UniqueLootLevel) uint8 {
	resolve := in.Resolve
	if resolve == nil {
		resolve = loot.UniqueCapDropLevel
	}
	capLevel := uniqueLevelCapByte(in.LevelCap)
	if in.LootDegree > 0 {
		capLevel = in.LootDegree * levelsPerDegree
	}
	level := resolve(capLevel)
	if in.AboveDegree9Off {
		level = min(level, loot.NativeDropLevel)
	}
	return level
}

/*
================
UniqueTableLevelFromEnv

The level-cap table level from the same settings the GameWorld wires
(cmd/services/sro-gameworld wiring_gameplay.go), and whether
SRO_UNIQUE_MAX_LEVEL_LOOT runs at all; off, a unique rolls at its own level
and the level returned is 0. The catalogue publishes it.
================
*/
func UniqueTableLevelFromEnv() (uint8, bool, error) {
	if !progression.UniqueRulesFromEnv().MaxLevelLoot {
		return 0, false, nil
	}
	levelCap, err := progression.LevelCapFromEnv()
	if err != nil {
		return 0, false, err
	}
	degree, _, err := progression.UniqueTuningFromEnv()
	if err != nil {
		return 0, false, err
	}
	in := UniqueLootLevel{LevelCap: levelCap, LootDegree: degree, AboveDegree9Off: progression.AboveDegree9DropsFromEnv().Off()}
	return UniqueTableLevel(in), true, nil
}

/*
================
uniqueDropTableLevel

The level this monster's equipment tables roll at: its own level natively,
for a monster TakesUniqueRules refuses, and with SRO_UNIQUE_MAX_LEVEL_LOOT off;
UniqueTableLevel otherwise.
================
*/
func (rt *Runtime) uniqueDropTableLevel(mob monster.Instance) uint8 {
	if !rt.UniqueRules.MaxLevelLoot || !TakesUniqueRules(mob.Rarity(), mob.Ref.BaseCodename()) {
		return mob.Ref.Level
	}
	return UniqueTableLevel(UniqueLootLevel{LevelCap: rt.LevelCap, LootDegree: rt.UniqueRules.LootDegree,
		AboveDegree9Off: rt.AboveDegree9Drops.Off(), Resolve: rt.UniqueCapDropLevel})
}

/*
================
uniqueLevelCapByte

The shard's level cap as the loot tables read it. Zero (or an unset cap)
stays zero, which UniqueCapDropLevel reads as the native 90.
================
*/
func uniqueLevelCapByte(levelCap int64) uint8 {
	if levelCap <= 0 {
		return 0
	}
	return uint8(min(levelCap, maxLevelCapByte))
}
