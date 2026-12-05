/*
===========================================================================

gathering_pickup_test.go - picking up a quest item past its
gathering's count

The pickup-side twin of the drop roll's held admission: once every
gathering goal for an item holds its count the pickup refuses,
while a drop the kill side may still leave stays pickable.

===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/testsupport/clientdata"
)

func TestGatheringPickupRefusesOnceTheGoalIsHeld(t *testing.T) {
	clientdata.RequireGameData(t)
	rt := testRuntime(t)
	c := questCharacter()
	if _, err := rt.StartQuest(c, "QNO_CH_CHEF_1"); err != nil {
		t.Fatal(err)
	}
	def, _ := rt.Defs.ByCodename("QNO_CH_CHEF_1")
	if rt.GatheringPickupRefused(c, def.CollectItemCodename) {
		t.Fatal("an empty bag refused the gathering item")
	}
	c.MissionInventory = []enterworld.InventoryRow{{Slot: 13, RefObjID: def.CollectItemRefID, Codename: def.CollectItemCodename, StackCount: 1}}
	if !rt.GatheringPickupRefused(c, def.CollectItemCodename) {
		t.Fatal("the held goal count still picked the item up")
	}
	if rt.GatheringPickupRefused(c, "ITEM_UNRELATED") {
		t.Fatal("an item no goal asks for was refused")
	}
}

func TestGatheringPickupStopsAtTheDropCapNotTheExchangeCount(t *testing.T) {
	clientdata.RequireGameData(t)
	rt := testRuntime(t)
	c := questCharacter()
	if _, err := rt.StartQuest(c, "QSP_ALL_POTION_1"); err != nil {
		t.Fatal(err)
	}
	def, _ := rt.Defs.ByCodename("QSP_ALL_POTION_1")
	for _, held := range []int64{10, 299} {
		c.MissionInventory = potionInventory(held)
		if rt.GatheringPickupRefused(c, def.CollectItemCodename) {
			t.Fatalf("held %d hearts refused below the drop cap", held)
		}
	}
	c.MissionInventory = potionInventory(300)
	if !rt.GatheringPickupRefused(c, def.CollectItemCodename) {
		t.Fatal("300 hearts still picked one more up")
	}
}

func TestGatheringPickupNeedsEveryGoalAndSkipsPastCountMissions(t *testing.T) {
	clientdata.RequireGameData(t)
	rt := testRuntime(t)
	c := questCharacter()
	first := gatherPickupTestDef(991001, "QTEST_GATHER_ONE", 1, false)
	second := gatherPickupTestDef(991002, "QTEST_GATHER_THREE", 3, false)
	pastCount := gatherPickupTestDef(991003, "QTEST_GATHER_PAST", 1, true)
	for _, def := range []*Definition{first, second, pastCount} {
		rt.Defs.byRefID[def.RefID] = def
		rt.Defs.byCodename[def.Codename] = def
	}
	c.ActiveQuests = []enterworld.ActiveQuestRecord{
		BuildActiveQuestRecord(first, 0),
		BuildActiveQuestRecord(second, 0),
	}
	c.MissionInventory = []enterworld.InventoryRow{{Slot: 13, Codename: "ITEM_QTEST_GATHER", StackCount: 1}}
	if rt.GatheringPickupRefused(c, "ITEM_QTEST_GATHER") {
		t.Fatal("one goal still short of its count refused the pickup")
	}
	c.MissionInventory[0].StackCount = 3
	if !rt.GatheringPickupRefused(c, "ITEM_QTEST_GATHER") {
		t.Fatal("every goal holding its count still picked the item up")
	}
	c.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(pastCount, 0)}
	c.MissionInventory[0].StackCount = 9
	if rt.GatheringPickupRefused(c, "ITEM_QTEST_GATHER") {
		t.Fatal("a past-the-count mission refused the pickup")
	}
	c.ActiveQuests = nil
	if rt.GatheringPickupRefused(c, "ITEM_QTEST_GATHER") {
		t.Fatal("no gathering goal refused the pickup")
	}
}

// gatherPickupTestDef is a one-mission gathering definition over
// ITEM_QTEST_GATHER at the given goal count.
func gatherPickupTestDef(refID uint32, codename string, count uint32, pastCount bool) *Definition {
	return &Definition{
		RefID: refID, Codename: codename, Objective: ObjectiveCollect,
		CollectItemCodename: "ITEM_QTEST_GATHER", CollectCount: count,
		MonsterDrop: &MonsterDropRule{
			ItemCodename: "ITEM_QTEST_GATHER", AnyMonster: true,
			ChancePercent: 10, CountsPastGoal: pastCount,
		},
	}
}
