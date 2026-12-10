/*
===========================================================================

starterskinscroll_test.go - the starter skin scroll in the creation grant

===========================================================================
*/

package enterworld

import "testing"

const (
	starterScrollTestID   = 3829
	starterScrollTestSlot = 16
)

/*
================
starterScrollFixture

The creation extern fixture with the skin change scroll's itemdata row.
================
*/
func starterScrollFixture() (*Character, fakeItems) {
	character, items := creationExternFixture()
	items[SkinChangeScrollCodename] = &ItemRef{RefObjID: starterScrollTestID, Codename: SkinChangeScrollCodename,
		TypeIDs: [4]int64{3, 3, 13, 9}}
	return character, items
}

/*
================
TestCreationGrantsABoundStarterSkinScroll

With SRO_SKIN_CHANGE_RULES on, the scroll lands bound after the three
externs and the record counts it as the starter copy.
================
*/
func TestCreationGrantsABoundStarterSkinScroll(t *testing.T) {
	t.Setenv(EnvSkinChangeRules, "on")
	character, items := starterScrollFixture()
	StarterInventorySeeder(testRoster(), items, true)(character)
	row := findRowBySlot(character.MissionInventory, starterScrollTestSlot)
	if row == nil || row.RefObjID != starterScrollTestID || row.StackCount != 1 || !row.CharacterBound {
		t.Fatalf("bag slot %d = %+v, want the bound skin scroll", starterScrollTestSlot, row)
	}
	if character.StarterSkinScrolls != 1 {
		t.Fatalf("starter copies %d, want 1", character.StarterSkinScrolls)
	}
}

/*
================
TestCreationGrantsNoSkinScrollWithTheRulesOff

Off, the default, is the native creation grant.
================
*/
func TestCreationGrantsNoSkinScrollWithTheRulesOff(t *testing.T) {
	t.Setenv(EnvSkinChangeRules, "off")
	character, items := starterScrollFixture()
	StarterInventorySeeder(testRoster(), items, true)(character)
	if row := findRowBySlot(character.MissionInventory, starterScrollTestSlot); row != nil {
		t.Fatalf("bag slot %d = %+v, want empty", starterScrollTestSlot, row)
	}
	if character.StarterSkinScrolls != 0 {
		t.Fatalf("starter copies %d, want 0", character.StarterSkinScrolls)
	}
}
