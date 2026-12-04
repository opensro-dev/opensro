/*
===========================================================================

starter_inventory_test.go - creation grants the starter inventory (BUG-045)

A character created with a bow stood empty-handed at the dock until its
first world entry, because the starter items were granted only by the
enter-world bootstrap. The creation seed now grants them, and the character
list loadout shows them at once.

===========================================================================
*/
package enterworld

import (
	"reflect"
	"testing"
)

const chinaBowWeaponIndex = 5

/*
================
starterBowFixture

A China archer and the itemdata rows its creation grants: the bow, its
starter arrows and the light armour set.
================
*/
func starterBowFixture() (*Character, fakeItems) {
	character := chinaSpearman()
	character.WeaponIndex = i64(chinaBowWeaponIndex)
	items := testItems()
	items["ITEM_CH_BOW_01_A_DEF"] = &ItemRef{RefObjID: 3655, Codename: "ITEM_CH_BOW_01_A_DEF", TypeIDs: [4]int64{3, 1, 6, 6}, Name: "bow", Country: 3, RequiredSex: 2}
	items["ITEM_ETC_AMMO_ARROW_01_DEF"] = &ItemRef{RefObjID: 62, Codename: "ITEM_ETC_AMMO_ARROW_01_DEF", TypeIDs: [4]int64{3, 3, 4, 1}, Name: "arrow", Country: 3, RequiredSex: 2}
	return character, items
}

/*
================
TestCreationSeedDressesTheCharacterListLoadout
================
*/
func TestCreationSeedDressesTheCharacterListLoadout(t *testing.T) {
	character, items := starterBowFixture()
	roster := testRoster()
	if before := ResolveVisualLoadout(character, roster, 0); len(before.Items) != 0 {
		t.Fatalf("unseeded character already wears %v", before.Items)
	}
	StarterInventorySeeder(roster, items, true)(character)
	loadout := ResolveVisualLoadout(character, roster, 0)
	wearsBow := false
	for _, item := range loadout.Items {
		wearsBow = wearsBow || item.RefObjID == 3655
	}
	if !wearsBow {
		t.Fatalf("character list loadout %v lacks the creation bow", loadout.Items)
	}
	arrows := findRowBySlot(character.MissionInventory, slotShield)
	if arrows == nil || arrows.RefObjID != 62 || arrows.StackCount != 250 {
		t.Fatalf("starter arrows = %+v, want 250 in the secondary socket", arrows)
	}
}

/*
================
creationExternFixture

The bow fixture plus the creation procedure's three extern bag grants
in itemdata: the 60% and 100% experience help items and the beginner's
return scroll.
================
*/
func creationExternFixture() (*Character, fakeItems) {
	character, items := starterBowFixture()
	expendable := func(refObjID uint32, codename string) *ItemRef {
		return &ItemRef{RefObjID: refObjID, Codename: codename, TypeIDs: [4]int64{3, 3, 10, 1}, Name: codename, Country: 3, RequiredSex: 2}
	}
	items["ITEM_ETC_E060118_60EXP_HELP"] = expendable(7101, "ITEM_ETC_E060118_60EXP_HELP")
	items["ITEM_ETC_E060118_100EXP_HELP"] = expendable(7102, "ITEM_ETC_E060118_100EXP_HELP")
	items["ITEM_ETC_SCROLL_RETURN_NEWBIE_01"] = expendable(7103, "ITEM_ETC_SCROLL_RETURN_NEWBIE_01")
	return character, items
}

/*
================
TestCreationSeedGrantsTheCreationExterns

The creation grant includes the procedure's three extern items, each
in the first free bag slot in grant order: the two experience help
items, then the beginner's return scrolls as one stack of twenty.
================
*/
func TestCreationSeedGrantsTheCreationExterns(t *testing.T) {
	character, items := creationExternFixture()
	StarterInventorySeeder(testRoster(), items, true)(character)
	for _, want := range []struct {
		slot  int64
		id    uint32
		count int64
	}{
		{13, 7101, 1},
		{14, 7102, 1},
		{15, 7103, 20},
	} {
		row := findRowBySlot(character.MissionInventory, want.slot)
		if row == nil || row.RefObjID != want.id || row.StackCount != want.count {
			t.Fatalf("bag slot %d = %+v, want item %d x%d", want.slot, row, want.id, want.count)
		}
	}
}

/*
================
TestCreationSeedSkipsAnExternMissingFromItemdata

A creation extern missing from itemdata is left out and the rest of
the grant still lands: the native extern grant refuses only its own
item, never the creation.
================
*/
func TestCreationSeedSkipsAnExternMissingFromItemdata(t *testing.T) {
	character, items := creationExternFixture()
	delete(items, "ITEM_ETC_E060118_100EXP_HELP")
	StarterInventorySeeder(testRoster(), items, true)(character)
	if row := findRowBySlot(character.MissionInventory, 13); row == nil || row.RefObjID != 7101 {
		t.Fatalf("bag slot 13 = %+v, want the 60%% help item", row)
	}
	if row := findRowBySlot(character.MissionInventory, 14); row == nil || row.RefObjID != 7103 || row.StackCount != 20 {
		t.Fatalf("bag slot 14 = %+v, want the return scrolls x20 in the next free slot", row)
	}
}

/*
================
TestStarterGrantAppliesOnce

The bootstrap grant for records created before the creation seed must not
replace an inventory the creation seed (or play) already installed.
================
*/
func TestStarterGrantAppliesOnce(t *testing.T) {
	character, items := starterBowFixture()
	roster := testRoster()
	StarterInventorySeeder(roster, items, true)(character)
	character.MissionInventory = character.MissionInventory[:1]
	kept := character.MissionInventory[0]
	GrantStarterInventory(character, StarterEquipRoster(character, roster, items, true), CreationExternItems(items))
	if len(character.MissionInventory) != 1 || !reflect.DeepEqual(character.MissionInventory[0], kept) {
		t.Fatalf("second grant changed the inventory: %+v", character.MissionInventory)
	}
}
