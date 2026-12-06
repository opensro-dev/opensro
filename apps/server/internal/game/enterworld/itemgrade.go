/*
===========================================================================

itemgrade.go - an item's degree and an equipment item's seal tier

One owner for the itemClass rule every reader shares: the catalogue's item
pages, the beta seal rates and the website's gear points. Equipment
itemClass counts three classes per degree (a degree-8 sword is class 22,
23 or 24), so degree = (class - 1) / 3 + 1; on a sealed piece (rarity 2, or 6 on an expansion shard)
the class within its degree is the seal, Star, Moon, Sun - the client's
CSOItem_CalculateTierGroup (ItemClass - 1) % 3, named by
the client's ItemTooltip_AppendRareGrade (558FF0).

===========================================================================
*/
package enterworld

import (
	"os"
	"strconv"
	"strings"
)

// Seal tiers: (ItemClass - 1) % SealTiers on a sealed piece.
const (
	SealStar = 0
	SealMoon = 1
	SealSun  = 2
)

// SealTiers is the itemClass span of one degree.
const SealTiers = 3

// Item type ids of equipment (TypeIDs 3, 1, ...) and the sealed rarities.
const (
	equipmentTypeID1 = 3
	equipmentTypeID2 = 1
	sealedRarity     = 2
	// sealedSetRarity is a sealed set piece (_SET_A_RARE / _SET_B_RARE), an item of the later
	// client: port-only, it counts as sealed only on an expansion shard (RaritySealed).
	sealedSetRarity = 6
)

// EnvMaxLevel, EnvLevelCap and the level bounds mirror progression's
// (levelcap.go); progression imports this package, so they cannot be
// imported here. progression's tests keep the two resolutions in step.
const (
	EnvMaxLevel = "SRO_MAX_LEVEL"
	EnvLevelCap = "SRO_LEVEL_CAP"
	// nativeMaxLevel is progression.LevelCap, what either spelling's off
	// words name.
	nativeMaxLevel = 90
	// highestMaxLevel is progression.MaxLevelMax, the installed curve's
	// last row.
	highestMaxLevel = 140
	// expansionLevel is progression.ExpansionLevelCap: the expansion runs
	// at this max and at every max above it (#5013).
	expansionLevel = 110
)

/*
================
maxLevelOpinion

One spelling's opinion of the shard max level, mirroring
progression's without its refusal: a word the boot would refuse has
no opinion here, so a process that never booted (the catalogue)
falls back to the other spelling or the native cap.
================
*/
func maxLevelOpinion(word string) (int64, bool) {
	word = strings.TrimSpace(word)
	switch strings.ToLower(word) {
	case "":
		return 0, false
	case "0", "off", "false":
		return nativeMaxLevel, true
	}
	level, err := strconv.ParseInt(word, 10, 64)
	if err != nil || level < nativeMaxLevel || level > highestMaxLevel {
		return 0, false
	}
	return level, true
}

/*
================
ExpansionRuntime

Whether this shard runs the cap-110 expansion, read as the resolved
max level (progression.MaxLevelFromEnv), the runtime flag every
later-client rule rides next to its build flag: the tier's rules ride
every max from the expansion level up (#5013), so a shard at 120
runs them exactly as one at 110 does.
================
*/
func ExpansionRuntime() bool {
	if level, ok := maxLevelOpinion(os.Getenv(EnvMaxLevel)); ok {
		return level >= expansionLevel
	}
	level, ok := maxLevelOpinion(os.Getenv(EnvLevelCap))
	return ok && level >= expansionLevel
}

/*
================
RaritySealed

Whether an itemdata rarity marks a sealed item. Rarity 2 is native. Rarity 6, the
later client's sealed set piece, counts only on an expansion shard; on a native shard
no item has it, so the answer there is unchanged.
================
*/
func RaritySealed(rarity int) bool {
	return rarity == sealedRarity || rarity == sealedSetRarity && ExpansionRuntime()
}

/*
================
itemClass
================
*/
func itemClass(ref *ItemRef) int {
	if ref == nil {
		return 0
	}
	value, ok := ref.NativeFields.Lookup("itemClass")
	if !ok {
		return 0
	}
	return int(value)
}

/*
================
IsEquipment
================
*/
func IsEquipment(ref *ItemRef) bool {
	return ref != nil && ref.TypeIDs[0] == equipmentTypeID1 && ref.TypeIDs[1] == equipmentTypeID2
}

/*
================
EquipmentDegree

An equipment piece's degree, or 0 for anything else.
================
*/
func EquipmentDegree(ref *ItemRef) int {
	class := itemClass(ref)
	if !IsEquipment(ref) || class <= 0 {
		return 0
	}
	return (class-1)/SealTiers + 1
}

/*
================
ItemDegree

Any item's degree, the server's degree rule: 0
without a class, the equipment rule for equipment, and the class itself
for anything else (an elixir or alchemy stone's class is its degree).
================
*/
func ItemDegree(ref *ItemRef) int {
	class := itemClass(ref)
	if class <= 0 {
		return 0
	}
	if IsEquipment(ref) {
		return EquipmentDegree(ref)
	}
	return class
}

/*
================
EquipmentSeal

A sealed equipment piece's tier (SealStar, SealMoon, SealSun) and true;
false for an unsealed piece or anything else.
================
*/
func EquipmentSeal(ref *ItemRef) (tier int, sealed bool) {
	class := itemClass(ref)
	if !IsEquipment(ref) || class <= 0 {
		return 0, false
	}
	if rarity, ok := ref.NativeFields.Lookup("rarity"); !ok || !RaritySealed(int(rarity)) {
		return 0, false
	}
	return (class - 1) % SealTiers, true
}
