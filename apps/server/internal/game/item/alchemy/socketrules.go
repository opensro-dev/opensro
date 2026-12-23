/*
===========================================================================

socketrules.go - which items take sockets and what each socket stone lends

Port-only, not native to v1.150 (#3911), on with SRO_SOCKET_ALCHEMY. The
later client's item rows hold both: an item's most sockets in its twentieth
parameter, and in a stone's row the gear it goes on (second parameter) and
one skill per level (the text cells from the third parameter on).

===========================================================================
*/
package alchemy

import (
	"fmt"
	"os"
	"strconv"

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
)

/*
================
SocketStone

Skills holds the lent skill's codename by level, level 1 first.
================
*/
type SocketStone struct {
	Gear   int
	Skills []string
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
SocketRules.Skill

The skill a filled socket lends, or "" for an empty one and for a stone or
level no row names.
================
*/
func (r *SocketRules) Skill(socket domain.ItemSocket) string {
	if r == nil || !socket.Made || socket.Level == 0 {
		return ""
	}
	skills := r.Stones[socket.Stone].Skills
	if int(socket.Level) > len(skills) {
		return ""
	}
	return skills[socket.Level-1]
}

/*
================
Catalog.LoadSocketRules

Refuses tables without a stone or without an item that takes one: the
setting is on, so a build that staged neither would sell useless stones.
================
*/
func (c *Catalog) LoadSocketRules() (*SocketRules, error) {
	rules := &SocketRules{Counts: map[uint32]int{}, Stones: map[uint32]SocketStone{}}
	for name, ref := range c.Items {
		if EquipmentCategory(ref.Flags) != "" && ref.SocketCount > 0 {
			rules.Counts[ref.ID] = min(ref.SocketCount, domain.MaxItemSockets)
		}
		if ref.Flags&^cashFlag != socketStoneFlags {
			continue
		}
		gear := int(ref.Params[1])
		if (gear != stoneOnWeapon && gear != stoneOnArmour) || len(ref.StoneSkills) == 0 || stoneDegrees[ref.Class] == 0 {
			return nil, fmt.Errorf("alchemy: socket stone %s: gear %d, class %d, %d skills", name, gear, ref.Class, len(ref.StoneSkills))
		}
		rules.Stones[ref.ID] = SocketStone{Gear: gear, Skills: ref.StoneSkills}
	}
	if len(rules.Counts) == 0 || len(rules.Stones) == 0 {
		return nil, fmt.Errorf("alchemy: %s is on but the item tables have %d items with sockets and %d socket stones",
			EnvSocketAlchemy, len(rules.Counts), len(rules.Stones))
	}
	return rules, nil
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
