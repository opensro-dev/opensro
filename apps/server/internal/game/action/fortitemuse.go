/*
===========================================================================

fortitemuse.go - the items a fortress world will not let a player use

The reference server's item-use door, after the item's own checks and
the timed-map entry test and before the quest dispatch and the level
requirement, refuses two item classes while the user stands in a siege
world (the world manager's slot 31): the quest items 3/3/9 and the
3/3/15 class. The answer is 0x18F3, which the v1.150 client shows as
UIIT_MSG_FORT_NOT_USE_ITEM (notice 499). The test is the world alone:
no war or guild state is read, so it holds in and out of a war.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
)

const (
	// errCodeFortItemUse is the low byte of the reference server's 0x18F3.
	errCodeFortItemUse uint8 = 0xf3

	// The type ids the two refused classes share (expendable, etc).
	fortItemTid1 int64 = 3
	fortItemTid2 int64 = 3
	// fortItemQuestTid3 is the quest item class (the type test's 0x480).
	fortItemQuestTid3 int64 = 9
	// fortItemOtherTid3 is the second refused class (the type test's 0x780).
	fortItemOtherTid3 int64 = 15
)

/*
================
fortressRefusesItem

Whether the reference item is one of the two classes a siege world
refuses, for a character standing in one.
================
*/
func fortressRefusesItem(c *enterworld.Character, ref *enterworld.ItemRef) bool {
	ids := ref.TypeIDs
	if ids[0] != fortItemTid1 || ids[1] != fortItemTid2 {
		return false
	}
	if ids[2] != fortItemQuestTid3 && ids[2] != fortItemOtherTid3 {
		return false
	}
	return inSiegeWorld(c)
}
