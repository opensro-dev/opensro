/*
===========================================================================

item_sockets.go - an item's sockets and the stones in them (#3911)

Port-only, not native to v1.150, behind SRO_SOCKET_ALCHEMY. The later client
keeps three sockets on an item: not made, made and empty, or filled with one
socket stone at a level. The stone and the level name the skill the item
lends while it is worn: the skill is not learned, and it is gone the moment
the item comes off or breaks.

A fixed array: it copies with its row and compares with ==, so no path that
moves an item can share or drop its stones by accident.

===========================================================================
*/
package domain

import "slices"

// MaxItemSockets is the later client's limit, whatever an item's row says.
const MaxItemSockets = 3

/*
================
ItemSocket

Stone is the socket stone's item id, 0 while the socket is empty; Level is
its rank from 1. Skill is the skill the two name, kept by id as a learned
skill is, so whoever reads a character needs no stone table.
================
*/
type ItemSocket struct {
	Made  bool   `json:"made,omitzero"`
	Stone uint32 `json:"stone,omitzero"`
	Level uint8  `json:"level,omitzero"`
	Skill uint32 `json:"skill,omitzero"`
}

/*
================
ItemSockets
================
*/
type ItemSockets [MaxItemSockets]ItemSocket

/*
================
ItemSockets.Made
================
*/
func (s ItemSockets) Made() int {
	made := 0
	for _, socket := range s {
		if socket.Made {
			made++
		}
	}
	return made
}

/*
================
InventoryRow.lends

A worn, unbroken item lends what its stones hold, as it alone gives stats.
================
*/
func (row *InventoryRow) lends() bool {
	return row.Slot >= 0 && row.Slot < EquipmentSlotEnd && row.Durability != 0
}

/*
================
SocketSkillLent
================
*/
func SocketSkillLent(character *Character, skillID uint32) bool {
	for i := range character.MissionInventory {
		row := &character.MissionInventory[i]
		if !row.lends() {
			continue
		}
		for _, socket := range row.Sockets {
			if socket.Skill == skillID && skillID != 0 {
				return true
			}
		}
	}
	return false
}

/*
================
SkillsWithSockets

The learned skills, then those the worn stones lend. The character's own list,
shared and read-only, while nothing is lent.
================
*/
func SkillsWithSockets(character *Character) []uint32 {
	skills := slices.Clip(character.Skills)
	for i := range character.MissionInventory {
		row := &character.MissionInventory[i]
		if !row.lends() {
			continue
		}
		for _, socket := range row.Sockets {
			if socket.Skill != 0 {
				skills = append(skills, socket.Skill)
			}
		}
	}
	return skills
}
