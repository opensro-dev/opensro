/*
===========================================================================

startergifts_test.go - the gifts of a new character

===========================================================================
*/

package enterworld

import (
	"testing"

	"opensro.online/server/internal/testsupport/gamedatatest"
)

// giftFirstSlot is the bag slot after the three native creation items.
const giftFirstSlot = 16

/*
================
giftFixture

The creation fixture with both gifts' itemdata rows.
================
*/
func giftFixture() (*Character, fakeItems) {
	character, items := creationExternFixture()
	for i, gift := range starterGifts {
		items[gift.codename] = &ItemRef{RefObjID: uint32(9000 + i), Codename: gift.codename, TypeIDs: [4]int64{3, 3, 10, 1}}
	}
	return character, items
}

/*
================
TestStarterGifts

On, each gift lies bound in its own slot; off, the default, none does.
================
*/
func TestStarterGifts(t *testing.T) {
	for _, value := range []string{"", "on"} {
		t.Setenv(EnvStarterGifts, value)
		character, items := giftFixture()
		StarterInventorySeeder(testRoster(), items, true)(character)
		for i, gift := range starterGifts {
			row := findRowBySlot(character.MissionInventory, int64(giftFirstSlot+i))
			if value == "" && row != nil {
				t.Errorf("off, yet %s was given", row.Codename)
			}
			if value == "on" && (row == nil || row.Codename != gift.codename || row.StackCount != gift.count || !row.CharacterBound) {
				t.Errorf("gift %s: %+v", gift.codename, row)
			}
		}
	}
}

/*
================
TestStarterGiftsFitTheGameData

Both exist in the shipped item data, and a pack fits one bag slot.
================
*/
func TestStarterGiftsFitTheGameData(t *testing.T) {
	items := NewTextdataItems(gamedatatest.TextdataDir(t))
	for _, gift := range starterGifts {
		ref, ok := items.ItemRefByCodename(gift.codename)
		if !ok || ref == nil {
			t.Fatalf("%s is not in the item data", gift.codename)
		}
		if limit := ref.NativeStackCap(); gift.count > 1 && gift.count > limit {
			t.Errorf("%s stacks to %d, not %d", gift.codename, limit, gift.count)
		}
	}
}
