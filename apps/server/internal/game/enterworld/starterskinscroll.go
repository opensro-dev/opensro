/*
===========================================================================

starterskinscroll.go - the starter skin change scroll (wave 1 slice 5)

Port-only, custom (wave 1 "Earn, Don't Buy", slice 5, the day-one
misclick fix). With SRO_SKIN_CHANGE_RULES on, every new character's
creation grant carries one Character skin change scroll bound to it,
and the record counts it (Character.StarterSkinScrolls). The scroll's
rules - usable up to level 40, no cooldown, gone at level 41 - are the
action lane's (action/skinchange_rules.go); this file only grants it.

A bound scroll can never leave its character (the bound mark refuses
every door) and the scroll does not stack, so the bound scrolls a
character holds are interchangeable: the count says how many of them
are the starter copy, with no mark on the row itself and no nested
schema field (an inference recorded on the slice: the spec names a
row marker; the count gives the same rules).

Off, the default, grants nothing and counts nothing.

===========================================================================
*/

package enterworld

import (
	"os"
	"strings"

	log "github.com/sirupsen/logrus"
)

// EnvSkinChangeRules names the switch: "on" runs the starter copy, the
// cooldown and the guild line (action/skinchange_rules.go).
const EnvSkinChangeRules = "SRO_SKIN_CHANGE_RULES"

// SkinChangeScrollCodename is the Character skin change scroll
// (3/3/13/9, stack 1).
const SkinChangeScrollCodename = "ITEM_MALL_CHAR_SKIN_CHANGE_SCROLL"

// starterSkinScrollCount is the copies a new character receives.
const starterSkinScrollCount = 1

/*
================
SkinChangeRulesEnabled
================
*/
func SkinChangeRulesEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvSkinChangeRules))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
appendStarterSkinScroll

The creation externs with the bound starter scroll last, while the
switch is on. A tree without the scroll's row logs and grants none.
================
*/
func appendStarterSkinScroll(externs []WireItem, items ItemRefSource) []WireItem {
	if !SkinChangeRulesEnabled() {
		return externs
	}
	row, ok := items.ItemRefByCodename(SkinChangeScrollCodename)
	if !ok || row == nil {
		log.Warnf("bootstrap: starter item %s missing from itemdata", SkinChangeScrollCodename)
		return externs
	}
	return append(externs, WireItem{RefObjID: row.RefObjID, TypeFlags: row.TypeFlags(), Codename: row.Codename,
		Name: row.Name, NativeFields: ItemWireFields(row.NativeFields), Icon: row.Icon, Kind: "item",
		StackCount: starterSkinScrollCount, CharacterBound: true})
}

/*
================
countStarterSkinScrolls

Called once, right after the creation grant: every bound skin scroll a
new character holds is its starter copy.
================
*/
func countStarterSkinScrolls(character *Character) {
	for _, row := range character.MissionInventory {
		if row.CharacterBound && row.Codename == SkinChangeScrollCodename {
			character.StarterSkinScrolls += uint8(row.StackCount)
		}
	}
}
