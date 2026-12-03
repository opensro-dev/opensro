/*
===========================================================================

itemcooldown_test.go - item COOLTIME key spaces

A non-zero COOLTIME group word is one clock every item of the group
shares; group 0 gives each item type its own clock (#5326). These tests
hold both key spaces, a shock bomb past a running manual clock, and the
shipped fortress items' groups and lengths.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

const (
	testFlagCooltimeGroup   = 0xf1    // the three flags' COOLTIME group
	testFlagCooltimeMs      = 300000  // their shared length
	testRepairCooltimeGroup = 0xf2    // the three repair kits' group
	testRepairCooltimeMs    = 600000  // their shared length
	testFarFutureMs         = 1 << 62 // a clock that never ends inside a test
)

/*
================
TestGroupZeroCooldownIsPerItemType

A clock armed for one group-0 item holds that item type only; two stacks
of it share it. A non-zero group holds every item of the group.
================
*/
func TestGroupZeroCooldownIsPerItemType(t *testing.T) {
	c := testCharacter()
	camp := &enterworld.ItemRef{RefObjID: testCampManual}
	armItemCooldown(c, camp, 0, testFarFutureMs)
	for _, other := range []uint32{testBarricadeManual, testShockBombRef} {
		if until := itemCooldownUntil(c, &enterworld.ItemRef{RefObjID: other}, 0); until != 0 {
			t.Fatalf("the camp manual's clock holds item %d until %d", other, until)
		}
	}
	if until := itemCooldownUntil(c, &enterworld.ItemRef{RefObjID: testCampManual}, 0); until != testFarFutureMs {
		t.Fatalf("a second camp manual stack reads %d, want the first's clock", until)
	}
	armItemCooldown(c, &enterworld.ItemRef{RefObjID: testFlagItem}, testFlagCooltimeGroup, testFarFutureMs)
	if until := itemCooldownUntil(c, &enterworld.ItemRef{RefObjID: testFlagItem + 1}, testFlagCooltimeGroup); until != testFarFutureMs {
		t.Fatalf("another flag of group %#x reads %d, want the shared clock", testFlagCooltimeGroup, until)
	}
	armItemCooldown(c, &enterworld.ItemRef{RefObjID: testTabletItem}, testTabletGroupID, testFarFutureMs)
	if until := itemCooldownUntil(c, &enterworld.ItemRef{RefObjID: testTabletItem + 1}, testTabletGroupID); until != testFarFutureMs {
		t.Fatalf("another tablet of group %#x reads %d, want the shared clock", testTabletGroupID, until)
	}
	if until := itemCooldownUntil(c, &enterworld.ItemRef{RefObjID: testTabletGroupID}, 0); until != 0 {
		t.Fatalf("a group-0 item whose ref id equals a group word reads that group's clock (%d)", until)
	}
}

/*
================
TestShockBombKeepsItsOwnClock

Running camp and barricade manual clocks leave the shock bomb usable.
================
*/
func TestShockBombKeepsItsOwnClock(t *testing.T) {
	rt, c, enemy, _ := shockBombFixture(t)
	for _, manual := range []uint32{testCampManual, testBarricadeManual} {
		armItemCooldown(c, &enterworld.ItemRef{RefObjID: manual}, 0, testFarFutureMs)
	}
	if out := throwBomb(rt, c, enterworld.ObjectIDForCharacter(enemy)); !repairItemAccepted(out) {
		t.Fatalf("a manual's clock refused the bomb %x: %+v (%s)", itemUseFailureCode(out), out.Frames, out.DiagnosticRefusal)
	}
}

/*
================
TestShippedFortressItemCooltimes

The shipped rows declare the groups and lengths the clocks above key on:
the manuals and the bomb group 0 with their own lengths, the tablets,
flags and repair kits their shared groups.
================
*/
func TestShippedFortressItemCooltimes(t *testing.T) {
	items := shippedItems(t)
	want := map[string][2]int64{
		"ITEM_FORT_MANUAL_BATTLECAMP":         {0, testCampCooltimeMs},
		"ITEM_FORT_MANUAL_BARRICADE":          {0, testBarricadeCooltimeMs},
		"ITEM_FORT_SHOCK_BOMB":                {0, testShockCooltimeMs},
		"ITEM_FORT_AGGRESSIVE_FLAG":           {testFlagCooltimeGroup, testFlagCooltimeMs},
		"ITEM_FORT_DEFENSIVE_FLAG":            {testFlagCooltimeGroup, testFlagCooltimeMs},
		"ITEM_FORT_HEALING_FLAG":              {testFlagCooltimeGroup, testFlagCooltimeMs},
		"ITEM_FORT_REPAIR_KIT_01":             {testRepairCooltimeGroup, testRepairCooltimeMs},
		"ITEM_FORT_REPAIR_KIT_02":             {testRepairCooltimeGroup, testRepairCooltimeMs},
		"ITEM_FORT_REPAIR_KIT_03":             {testRepairCooltimeGroup, testRepairCooltimeMs},
		"ITEM_FORT_TABLET_BATTLEGOLEM_SILVER": {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_BIGSPIDER_GOLD":     {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_DARKEAGLE_GOLD":     {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_HAGIAZO_GOLD":       {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_HANGA_GOLD":         {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_HYEONGCHEON_SILVER": {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_KYKLOPES_SILVER":    {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_MUJIGI_SILVER":      {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_TAESE_GOLD":         {testTabletGroupID, testTabletCooltimeMs},
		"ITEM_FORT_TABLET_WHITETIGER_SILVER":  {testTabletGroupID, testTabletCooltimeMs},
	}
	for codename, cooltime := range want {
		ref, ok := items.ItemRefByCodename(codename)
		if !ok {
			t.Fatalf("%s is not shipped", codename)
		}
		group, ms, has := nativeItemCooltime(ref)
		if !has || int64(group) != cooltime[0] || ms != cooltime[1] {
			t.Errorf("%s COOLTIME = group %#x, %d ms (declared %v), want group %#x, %d ms", codename, group, ms, has, cooltime[0], cooltime[1])
		}
	}
}
