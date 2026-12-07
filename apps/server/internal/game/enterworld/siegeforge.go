/*
===========================================================================

siegeforge.go - the fortress forge groups, one per fortress

siegefortressitemforge.txt lists what each fortress's smith and trainer
make: Service, fortress id, item reference, gold, guild points, minutes.
The client loads it into a map keyed by the row's fortress id (client
7F22D0, case 0x3a), and its NPC-talk builder (client 5D7AD0) looks up
the player's current fortress there; the reference server keys its own
copy the same way. So every fortress has its own list, and a fortress
the file does not name has none.

===========================================================================
*/
package enterworld

import (
	"fmt"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

const (
	// siegeItemForgeFile is the forge table in the server's textdata.
	siegeItemForgeFile = "siegefortressitemforge.txt"
	// siegeItemForgeColumns is the row's width; the fortress id is column
	// 1 and the item reference, gold, guild points and minutes follow.
	siegeItemForgeColumns  = 6
	siegeItemForgeFortress = 1
	siegeItemForgeRef      = 2
)

// siegeTrainerTypeIDs is the trainer's item class: client 5502C0 puts
// RefItem TypeIDs 3/3/3/2 in a group's +0x10 vector, every other row in
// +0x00.
var siegeTrainerTypeIDs = [4]int64{3, 3, 3, 2}

/*
================
ReadSiegeItemForgeGroups

The enabled rows of siegefortressitemforge.txt in dir, one group per
fortress id (GroupID) in id order, items in file order. items sorts each
row into the smith's or the trainer's vector; nil, or an item it does not
know, is the smith's. A missing or malformed table is an error.
================
*/
func ReadSiegeItemForgeGroups(dir string, items ItemRefSource) ([]SiegeItemForgeGroupRow, error) {
	rows := ReadTextdataFile(filepath.Join(dir, siegeItemForgeFile))
	if len(rows) == 0 {
		return nil, fmt.Errorf("%s is absent or empty", siegeItemForgeFile)
	}
	byFortress := map[uint32]*SiegeItemForgeGroupRow{}
	for i, r := range rows {
		if strings.TrimSpace(r[0]) != "1" {
			continue
		}
		fortress, item, err := parseSiegeItemForgeRow(r)
		if err != nil {
			return nil, fmt.Errorf("%s row %d: %w", siegeItemForgeFile, i+1, err)
		}
		group := byFortress[fortress]
		if group == nil {
			group = &SiegeItemForgeGroupRow{GroupID: fortress, SmithItemRefs: []uint32{}, TrainerItemRefs: []uint32{}}
			byFortress[fortress] = group
		}
		group.Items = append(group.Items, item)
		if siegeTrainerItem(items, item.RefObjID) {
			group.TrainerItemRefs = append(group.TrainerItemRefs, item.RefObjID)
		} else {
			group.SmithItemRefs = append(group.SmithItemRefs, item.RefObjID)
		}
	}
	groups := make([]SiegeItemForgeGroupRow, 0, len(byFortress))
	for _, group := range byFortress {
		groups = append(groups, *group)
	}
	sort.Slice(groups, func(i, j int) bool { return groups[i].GroupID < groups[j].GroupID })
	return groups, nil
}

/*
================
parseSiegeItemForgeRow

One enabled row's fortress id and its item's price and time.
================
*/
func parseSiegeItemForgeRow(r []string) (uint32, SiegeItemForgeItem, error) {
	if len(r) < siegeItemForgeColumns {
		return 0, SiegeItemForgeItem{}, fmt.Errorf("truncated")
	}
	var cells [siegeItemForgeColumns - siegeItemForgeFortress]uint32
	for j := range cells {
		v, err := strconv.ParseUint(strings.TrimSpace(r[siegeItemForgeFortress+j]), 10, 32)
		if err != nil {
			return 0, SiegeItemForgeItem{}, fmt.Errorf("not numeric")
		}
		cells[j] = uint32(v)
	}
	ref := siegeItemForgeRef - siegeItemForgeFortress
	return cells[0], SiegeItemForgeItem{RefObjID: cells[ref], Gold: cells[ref+1], GP: cells[ref+2], Minutes: cells[ref+3]}, nil
}

/*
================
siegeTrainerItem
================
*/
func siegeTrainerItem(items ItemRefSource, id uint32) bool {
	if items == nil {
		return false
	}
	row, ok := items.ItemRefByID(id)
	return ok && row != nil && row.TypeIDs == siegeTrainerTypeIDs
}
