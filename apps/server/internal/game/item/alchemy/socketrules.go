/*
===========================================================================

socketrules.go - which items take sockets and what each socket stone lends

Port-only, not native to v1.150 (#3911), on with SRO_SOCKET_ALCHEMY. The
later client's item rows hold both: an item's most sockets in its twentieth
parameter, and in a stone's row the gear it goes on (second parameter) and
one skill per level (the text cells from the third parameter on).

A v1.150 row has no socket count (-1). The v1.696 table gives three to every
weapon and every chest piece but the starter gear and the fortress weapons,
so a row without a count follows that rule: it agrees with the v1.696 count of
every v1.150 weapon and chest piece but two (ITEM_CH_M_HEAVY_07_BA_C_SUPER and
its female twin have 0 there, alone among their sets, which looks a slip).

===========================================================================
*/
package alchemy

import (
	"fmt"
	"os"
	"strconv"
	"strings"

	"opensro.online/server/internal/domain"
)

// EnvSocketAlchemy names the setting, "on" or "off"; the variant build reads
// it too and stages the stones, their skills and the socket counts.
const EnvSocketAlchemy = "SRO_SOCKET_ALCHEMY"

const (
	// A stone's second parameter: the gear it goes on.
	stoneOnWeapon = 1
	stoneOnArmour = 2

	// Columns of an itemdata row.
	socketCountColumn = 156
	stoneSkillColumn  = 123
	stoneSkillStep    = 2
	stoneLevelsMost   = 5
	emptyCell         = "xxx"

	fortressWeaponTypeID4 = 16
	starterGearSuffix     = "_DEF"
)

/*
================
SocketStone

Skills holds the lent skill's id by level, level 1 first.
================
*/
type SocketStone struct {
	Gear   uint32
	Skills []uint32
}

/*
================
SocketRules

Counts is the most sockets an item can hold by its id, Stones each stone by
its id.
================
*/
type SocketRules struct {
	Counts map[uint32]int
	Stones map[uint32]SocketStone
}

/*
================
SocketAlchemyFromEnv
================
*/
func SocketAlchemyFromEnv() (bool, error) {
	value := os.Getenv(EnvSocketAlchemy)
	on, err := ParseAlchemyBox(value)
	if err != nil {
		return false, fmt.Errorf("%s: %q is not on or off", EnvSocketAlchemy, value)
	}
	return on, nil
}

/*
================
StoneSkillID

The skill a codename names; false when the skill data has none.
================
*/
type StoneSkillID func(codename string) (uint32, bool)

/*
================
stoneSkills
================
*/
func stoneSkills(ref Reference, skill StoneSkillID) ([]uint32, error) {
	ids := make([]uint32, 0, len(ref.StoneSkills))
	for _, codename := range ref.StoneSkills {
		id, known := skill(codename)
		if !known || id == 0 {
			return nil, fmt.Errorf("alchemy: socket stone %s: no skill %s", ref.Name, codename)
		}
		ids = append(ids, id)
	}
	return ids, nil
}

/*
================
Catalog.LoadSocketRules

Refuses tables without a stone or without an item that takes one, and a stone
whose skill is missing: the setting is on, so a build that staged neither
would sell useless stones.
================
*/
func (c *Catalog) LoadSocketRules(skill StoneSkillID) (*SocketRules, error) {
	rules := &SocketRules{Counts: map[uint32]int{}, Stones: map[uint32]SocketStone{}}
	for name, ref := range c.Items {
		if count := socketCount(ref); count > 0 {
			rules.Counts[ref.ID] = count
		}
		if ref.Flags&^cashFlag != socketStoneFlags {
			continue
		}
		gear := ref.Params[1]
		if (gear != stoneOnWeapon && gear != stoneOnArmour) || len(ref.StoneSkills) == 0 || stoneDegrees[ref.Class] == 0 {
			return nil, fmt.Errorf("alchemy: socket stone %s: gear %d, class %d, %d skills", name, gear, ref.Class, len(ref.StoneSkills))
		}
		skills, err := stoneSkills(ref, skill)
		if err != nil {
			return nil, err
		}
		rules.Stones[ref.ID] = SocketStone{Gear: gear, Skills: skills}
	}
	if len(rules.Counts) == 0 || len(rules.Stones) == 0 {
		return nil, fmt.Errorf("alchemy: %s is on but the item tables have %d items with sockets and %d socket stones",
			EnvSocketAlchemy, len(rules.Counts), len(rules.Stones))
	}
	return rules, nil
}

/*
================
socketCount
================
*/
func socketCount(ref Reference) int {
	category := EquipmentCategory(ref.Flags)
	if category == "" {
		return 0
	}
	if ref.SocketCount >= 0 {
		return min(ref.SocketCount, domain.MaxItemSockets)
	}
	weapon := category == "weapon" && ref.Flags>>11 != fortressWeaponTypeID4
	if !weapon && !isChestPiece(ref.Flags) || strings.HasSuffix(ref.Name, starterGearSuffix) {
		return 0
	}
	return domain.MaxItemSockets
}

/*
================
isChestPiece
================
*/
func isChestPiece(flags uint16) bool {
	return EquipmentCategory(flags) == "armor" && flags>>11 == chestTypeID4
}

/*
================
readSocketColumns
================
*/
func readSocketColumns(ref *Reference, row []string) {
	ref.SocketCount, _ = strconv.Atoi(row[socketCountColumn])
	if ref.Flags&^cashFlag != socketStoneFlags {
		return
	}
	for level := range stoneLevelsMost {
		skill := row[stoneSkillColumn+stoneSkillStep*level]
		if skill == emptyCell || skill == "" {
			return
		}
		ref.StoneSkills = append(ref.StoneSkills, skill)
	}
}
