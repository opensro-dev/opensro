/*
===========================================================================

jobgear.go - the hunters' and thieves' gear, and where it is worn

Port-only, later-native (v1.696), behind SRO_JOB_EQUIPMENT (#4575). The build
stages the later client's gear as type 3/1/8 (job_equipment_import.py): the
fourth number is the place on the body, 1-10 for a hunter and 11-20 for a
thief. This package reads that type and nothing else. The character keeps the
worn pieces in a bag of their own (domain/character_jobgear.go).

===========================================================================
*/
package jobgear

import (
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// Slots is the size of the worn bag: ten places, and a second ring.
	Slots uint8 = 11

	equipmentTID1 = 3
	equipmentTID2 = 1
	family        = 8
	places        = 10

	weaponPlace  = 7
	earringPlace = 8
	ringPlace    = 10

	// A row's requirement of these types is a job level of the later client,
	// which goes to laterLevels; a job of this game goes to levels.
	thiefLevelType  = 3
	hunterLevelType = 4
	laterLevels     = 120
	levels          = 7

	stoneName = "ITEM_TRADE_MATERIAL_LIGHTSTONE_"
)

// gradeLevels are the later client's job levels of the five grades, A to E.
var gradeLevels = [...]int64{20, 50, 80, 100, 120}

// names begin the codenames of the gear, the Shining Stones it is made of and
// the Stone of Dismantling: every item the build's import adds.
var names = [...]string{
	"ITEM_TRADE_HUNTER_", "ITEM_TRADE_THIEF_",
	stoneName, "ITEM_ETC_TRADE_MATERIAL_DESTROYSTONE",
}

// placeSlots is each place's slot of the worn bag, in the order of the
// ordinary equipment: head, chest, shoulders, hands, legs, feet, weapon,
// earring, necklace, ring. A second ring goes in the last slot.
var placeSlots = [places]uint8{0, 2, 1, 4, 3, 5, 6, 7, 8, 9}

// The ordinary equipment whose stats a piece has: a weapon, a hat, an earring.
var (
	weaponStats    = wire.PackTypeFlags(equipmentTID1, equipmentTID2, 6, 1)
	armourStats    = wire.PackTypeFlags(equipmentTID1, equipmentTID2, 1, 1)
	jewelleryStats = wire.PackTypeFlags(equipmentTID1, equipmentTID2, 5, 1)
)

/*
================
Piece

What an item's type says about it as job gear.
================
*/
type Piece struct {
	// Job is domain.JobHunter or domain.JobThief.
	Job   uint8
	place uint8
}

/*
================
Of

The piece these type flags name, or false for any other item.
================
*/
func Of(typeFlags uint16) (Piece, bool) {
	number := typeFlags >> 11
	if typeFlags != wire.PackTypeFlags(equipmentTID1, equipmentTID2, family, uint8(number)) || number < 1 || number > 2*places {
		return Piece{}, false
	}
	if number > places {
		return Piece{Job: domain.JobThief, place: uint8(number - places)}, true
	}
	return Piece{Job: domain.JobHunter, place: uint8(number)}, true
}

/*
================
Named

Whether codename is an item of the job equipment. It answers for an item this
build has no row for, whose type is not known.
================
*/
func Named(codename string) bool {
	for _, name := range names {
		if strings.HasPrefix(codename, name) {
			return true
		}
	}
	return false
}

/*
================
Piece.Fits

Whether the piece is worn in slot. A ring has two.
================
*/
func (p Piece) Fits(slot uint8) bool {
	own := placeSlots[p.place-1]
	return slot == own || p.place == ringPlace && slot == own+1
}

/*
================
StatFlags

The type whose stats an item has: a piece of job gear carries the columns of
an ordinary weapon, armour or jewel. Any other item has its own.
================
*/
func StatFlags(typeFlags uint16) uint16 {
	piece, ok := Of(typeFlags)
	switch {
	case !ok:
		return typeFlags
	case piece.place == weaponPlace:
		return weaponStats
	case piece.place >= earringPlace:
		return jewelleryStats
	}
	return armourStats
}

/*
================
RequiredLevel

The job level a piece asks for. The later client's levels are scaled to this
game's and rounded up: 20, 50, 80, 100 and 120 become 2, 3, 5, 6 and 7.
================
*/
func RequiredLevel(ref *enterworld.ItemRef) int64 {
	need := int64(0)
	for i, kind := range ref.ReqQuadTypes {
		if kind == thiefLevelType || kind == hunterLevelType {
			need = max(need, ownLevel(ref.ReqQuadValues[i]))
		}
	}
	return need
}

/*
================
ownLevel
================
*/
func ownLevel(later int64) int64 {
	return (later*levels + laterLevels - 1) / laterLevels
}

/*
================
Stone

The Shining Stone of the best grade a job level can wear. The first level,
which can wear none yet, gets the lowest.
================
*/
func Stone(jobLevel int64) string {
	grade := 0
	for grade+1 < len(gradeLevels) && ownLevel(gradeLevels[grade+1]) <= jobLevel {
		grade++
	}
	return stoneName + string(rune('A'+grade))
}
